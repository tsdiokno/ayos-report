import { NextRequest } from 'next/server';
import { stripForbiddenObjectKeys } from './security';
import { isProductionModeRuntime } from './demoConfig';
import {
  DISPATCH_FOLLOWUP_PREFIX_V4_BITS,
  DISPATCH_FOLLOWUP_PREFIX_V6_BITS,
} from './constants';

/**
 * Extracts best-effort client IP from reverse-proxy headers for rate limiting.
 */
export function getClientIp(req: NextRequest): string {
  const cfConnectingIp = req.headers.get('cf-connecting-ip');
  if (cfConnectingIp) {
    const first = cfConnectingIp.split(',')[0]?.trim();
    if (first) return first;
  }
  const vercelForwarded = req.headers.get('x-vercel-forwarded-for');
  if (vercelForwarded) {
    const first = vercelForwarded.split(',')[0]?.trim();
    if (first) return first;
  }
  const realIp = req.headers.get('x-real-ip');
  if (realIp) return realIp.trim();
  const forwarded = req.headers.get('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first;
  }
  return 'unknown-ip';
}

/**
 * Derives a non-reversible salted SHA-256 hash of a client IP for 24h quota tracking
 * without persisting raw IP addresses as PII.
 */
export async function hashClientIp(ip: string): Promise<string> {
  const salt = (
    process.env.DEVICE_AUTH_SECRET ||
    process.env.TURNSTILE_SECRET_KEY ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    'civicreporter-dev-ip-salt'
  ).trim();
  const data = new TextEncoder().encode(`${salt}:${ip.trim()}`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Coarse network prefix of a client IP (`/24` for IPv4, `/48` for IPv6) used only to cap how
 * much of a report's effective confirmation score one network can carry. Never persisted raw.
 */
export function ipPrefixOf(ip: string): string {
  const trimmed = (ip || '').trim();
  if (!trimmed || trimmed === 'unknown-ip') return 'unknown';

  const normalized = trimmed.startsWith('::ffff:') ? trimmed.slice('::ffff:'.length) : trimmed;
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(normalized)) {
    const parts = normalized.split('.').map(Number);
    if (parts.some((part) => !Number.isFinite(part) || part < 0 || part > 255)) return 'unknown';
    const keep = Math.max(1, Math.round(DISPATCH_FOLLOWUP_PREFIX_V4_BITS / 8));
    return `${parts.slice(0, keep).join('.')}.0/${DISPATCH_FOLLOWUP_PREFIX_V4_BITS}`;
  }

  if (normalized.includes(':')) {
    const head = normalized.split(':').slice(0, 3).join(':').toLowerCase();
    return `${head}::/${DISPATCH_FOLLOWUP_PREFIX_V6_BITS}`;
  }

  return 'unknown';
}

/**
 * Salted hash of the client's network prefix for follow-up scoring. Unknown addresses share one
 * fixed bucket so they still count against the per-prefix cap.
 */
export async function hashClientIpPrefix(ip: string): Promise<string> {
  const prefix = ipPrefixOf(ip);
  if (prefix === 'unknown') return 'unknown';
  return hashClientIp(`prefix:${prefix}`);
}

/**
 * Verifies `Authorization: Bearer <CRON_SECRET>` using constant-time byte comparison.
 */
export function verifyCronBearerToken(req: NextRequest): boolean {
  const expected = (process.env.CRON_SECRET || '').trim();
  if (!expected) return false;
  const authHeader = req.headers.get('authorization') || '';
  if (!authHeader.startsWith('Bearer ')) return false;
  const provided = authHeader.slice('Bearer '.length).trim();
  const enc = new TextEncoder();
  const a = enc.encode(expected);
  const b = enc.encode(provided);
  if (a.byteLength !== b.byteLength) return false;
  let diff = 0;
  for (let i = 0; i < a.byteLength; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

interface RateLimitBucket {
  timestamps: number[];
}

const globalForRateLimit = globalThis as unknown as {
  __civicReporterRateLimits?: Map<string, RateLimitBucket>;
};

/**
 * In-memory sliding-window rate limiter to protect public beta endpoints from spam and API quota abuse.
 */
export function checkRateLimit(
  bucketKey: string,
  maxRequests: number,
  windowMs: number
): { allowed: boolean; retryAfterSeconds: number } {
  if (!globalForRateLimit.__civicReporterRateLimits) {
    globalForRateLimit.__civicReporterRateLimits = new Map();
  }
  const store = globalForRateLimit.__civicReporterRateLimits;
  const now = Date.now();
  const windowStart = now - windowMs;

  const bucket = store.get(bucketKey) || { timestamps: [] };
  bucket.timestamps = bucket.timestamps.filter((ts) => ts > windowStart);

  if (bucket.timestamps.length >= maxRequests) {
    const oldest = bucket.timestamps[0] || now;
    const retryAfterSeconds = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    store.set(bucketKey, bucket);
    return { allowed: false, retryAfterSeconds };
  }

  bucket.timestamps.push(now);
  store.set(bucketKey, bucket);

  // Periodically prune stale buckets to prevent unbounded memory growth
  if (store.size > 2000) {
    for (const [k, b] of store.entries()) {
      if (b.timestamps.every((ts) => ts <= windowStart)) {
        store.delete(k);
      }
    }
  }

  return { allowed: true, retryAfterSeconds: 0 };
}

/**
 * Reads and parses JSON body while enforcing a hard byte limit before parsing.
 */
export async function readJsonBodyWithLimit<T = Record<string, unknown>>(
  req: NextRequest,
  maxBytes: number
): Promise<{ ok: true; data: T } | { ok: false; status: number; error: string }> {
  const contentLengthHeader = req.headers.get('content-length');
  if (contentLengthHeader) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      return { ok: false, status: 413, error: 'Request payload too large.' };
    }
  }

  try {
    const rawText = await req.text();
    const byteLength = new TextEncoder().encode(rawText).byteLength;
    if (byteLength > maxBytes) {
      return { ok: false, status: 413, error: 'Request payload too large.' };
    }
    if (!rawText.trim()) {
      return { ok: false, status: 400, error: 'Empty request body.' };
    }
    const parsed = JSON.parse(rawText);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, status: 400, error: 'Expected JSON object payload.' };
    }
    return { ok: true, data: stripForbiddenObjectKeys(parsed as Record<string, unknown>) as T };
  } catch {
    return { ok: false, status: 400, error: 'Malformed JSON body.' };
  }
}

/**
 * Cloudflare's server-side validation endpoint. The `/v0/` segment is mandatory: the
 * path without it answers HTTP 404 for every request, which the caller below can only
 * report as a generic verification outage. Never "simplify" this URL.
 */
const TURNSTILE_VERIFY_ENDPOINT = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const TURNSTILE_TIMEOUT_MS = 5000;

/**
 * Turnstile is enabled when both client site key and server secret key are configured.
 * Leaves local dev unobstructed when unset while enforcing bot protection in production.
 */
export function isTurnstileEnabled(): boolean {
  const siteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim();
  const secretKey = process.env.TURNSTILE_SECRET_KEY?.trim();
  return Boolean(siteKey && secretKey);
}

/**
 * Restoring an existing handle onto this device is an opt-in capability. It stays off
 * until the recovery UX ships, so the architecture is in place without exposing it.
 */
export function isHandleRestoreEnabled(): boolean {
  const raw = (process.env.HANDLE_RESTORE_ENABLED || '').trim().toLowerCase();
  return raw === '1' || raw === 'true' || raw === 'yes' || raw === 'on';
}

interface TurnstileVerifyApiResponse {
  success?: boolean;
  'error-codes'?: string[];
}

export async function verifyTurnstileToken(
  token: unknown,
  remoteIp?: string
): Promise<{ ok: true; bypassed?: boolean } | { ok: false; status: number; error: string }> {
  if (!isTurnstileEnabled()) {
    if (isProductionModeRuntime()) {
      return {
        ok: false,
        status: 503,
        error: 'Human verification is not configured on this server. Submissions are currently unavailable.',
      };
    }
    return { ok: true, bypassed: true };
  }

  const secret = process.env.TURNSTILE_SECRET_KEY?.trim();
  if (!secret) {
    if (isProductionModeRuntime()) {
      return {
        ok: false,
        status: 503,
        error: 'Human verification is not configured on this server. Submissions are currently unavailable.',
      };
    }
    return { ok: true, bypassed: true };
  }

  if (typeof token !== 'string' || !token.trim() || token.length > 4096) {
    return {
      ok: false,
      status: 403,
      error: 'Please complete the human verification check before submitting.',
    };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), TURNSTILE_TIMEOUT_MS);

  try {
    const body = new URLSearchParams();
    body.set('secret', secret);
    body.set('response', token.trim());
    if (remoteIp && remoteIp !== 'unknown-ip') {
      body.set('remoteip', remoteIp);
    }

    const res = await fetch(TURNSTILE_VERIFY_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: body.toString(),
      signal: controller.signal,
      cache: 'no-store',
    });

    if (!res.ok) {
      // Keep the upstream reason in the server log. A mis-set secret answers HTTP 400
      // `invalid-input-secret`, which is otherwise indistinguishable from an outage once
      // the citizen only sees the generic 503 message.
      const detail = await res.text().catch(() => '');
      console.warn(
        `Turnstile siteverify HTTP ${res.status}: ${detail.slice(0, 200) || 'empty body'}`
      );
      return {
        ok: false,
        status: 503,
        error: 'Unable to verify human check right now. Please try again.',
      };
    }

    const data = (await res.json()) as TurnstileVerifyApiResponse;
    if (!data.success) {
      return {
        ok: false,
        status: 403,
        error: 'Human verification failed or expired. Please complete the check again.',
      };
    }

    return { ok: true };
  } catch (err) {
    console.warn('Turnstile verification error:', err);
    return {
      ok: false,
      status: 503,
      error: 'Human verification service timed out. Please try again.',
    };
  } finally {
    clearTimeout(timeout);
  }
}
