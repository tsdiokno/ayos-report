/**
 * Server-only HMAC-SHA256 signing & constant-time verification for draft cleanup,
 * Stage 2 Cloudflare 451 probe clearance, Stage 3 AI clearance, and developer/webhook auth.
 */
import crypto from 'node:crypto';
import type { NextRequest } from 'next/server';

const DRAFT_TOKEN_TTL_MS = 30 * 60_000;
const PROBE_TOKEN_TTL_MS = 30 * 60_000;
const PHOTO_TOKEN_TTL_MS = 30 * 60_000;

const globalForCsamTokens = globalThis as unknown as {
  __civicReporterCsamTokenSecret?: string;
};

function getCsamTokenSigningSecret(): string {
  const envSecret = (
    process.env.DEVICE_AUTH_SECRET ||
    process.env.TURNSTILE_SECRET_KEY ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.CSAM_ADMIN_SECRET ||
    ''
  ).trim();

  if (envSecret) {
    return crypto.createHash('sha256').update(`csam-pipeline:${envSecret}`).digest('hex');
  }

  if (!globalForCsamTokens.__civicReporterCsamTokenSecret) {
    globalForCsamTokens.__civicReporterCsamTokenSecret = crypto.randomBytes(32).toString('hex');
  }
  return globalForCsamTokens.__civicReporterCsamTokenSecret;
}

function toBase64Url(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(input: string): Buffer {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + '='.repeat(padLen), 'base64');
}

function signPayload<T extends object>(scope: string, payload: T): string {
  const encoded = toBase64Url(Buffer.from(JSON.stringify({ scope, ...payload }), 'utf-8'));
  const sig = crypto
    .createHmac('sha256', getCsamTokenSigningSecret())
    .update(encoded)
    .digest();
  return `${encoded}.${toBase64Url(sig)}`;
}

function verifyPayload<T extends { scope: string; exp: number }>(
  token: unknown,
  expectedScope: string
): T | null {
  if (typeof token !== 'string' || !token.trim()) return null;
  const parts = token.trim().split('.');
  if (parts.length !== 2) return null;
  const [encoded, providedSig] = parts;
  if (!encoded || !providedSig) return null;

  const expectedSig = crypto
    .createHmac('sha256', getCsamTokenSigningSecret())
    .update(encoded)
    .digest();
  const providedBuf = fromBase64Url(providedSig);
  if (
    providedBuf.length !== expectedSig.length ||
    !crypto.timingSafeEqual(providedBuf, expectedSig)
  ) {
    return null;
  }

  try {
    const parsed = JSON.parse(fromBase64Url(encoded).toString('utf-8')) as T;
    if (!parsed || parsed.scope !== expectedScope) return null;
    if (typeof parsed.exp !== 'number' || parsed.exp < Date.now()) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function createDraftDeleteToken(params: { key: string; ipHash?: string }): string {
  return signPayload('draft_delete', {
    key: params.key,
    ipHash: params.ipHash || '',
    exp: Date.now() + DRAFT_TOKEN_TTL_MS,
  });
}

export function verifyDraftDeleteToken(
  token: unknown,
  expectedKey: string
): { key: string; ipHash: string } | null {
  const parsed = verifyPayload<{ scope: string; key: string; ipHash: string; exp: number }>(
    token,
    'draft_delete'
  );
  if (!parsed || parsed.key !== expectedKey) return null;
  return { key: parsed.key, ipHash: parsed.ipHash };
}

export function createCsamProbeClearanceToken(params: {
  key: string;
  sha256?: string;
}): string {
  return signPayload('csam_probe', {
    key: params.key,
    sha256: (params.sha256 || '').toLowerCase(),
    exp: Date.now() + PROBE_TOKEN_TTL_MS,
  });
}

export function verifyCsamProbeClearanceToken(
  token: unknown,
  expectedKey?: string
): { key: string; sha256: string } | null {
  const parsed = verifyPayload<{ scope: string; key: string; sha256: string; exp: number }>(
    token,
    'csam_probe'
  );
  if (!parsed) return null;
  if (expectedKey && parsed.key !== expectedKey) return null;
  return { key: parsed.key, sha256: parsed.sha256 };
}

export function createPhotoClearanceToken(params: {
  imageSha256: string;
  r2Key?: string;
}): string {
  return signPayload('photo_ai', {
    imageSha256: params.imageSha256.toLowerCase(),
    r2Key: params.r2Key || '',
    exp: Date.now() + PHOTO_TOKEN_TTL_MS,
  });
}

export function verifyPhotoClearanceToken(
  token: unknown,
  expected: { imageSha256?: string; r2Key?: string }
): boolean {
  const parsed = verifyPayload<{
    scope: string;
    imageSha256: string;
    r2Key: string;
    exp: number;
  }>(token, 'photo_ai');
  if (!parsed) return false;
  if (expected.imageSha256 && parsed.imageSha256 === expected.imageSha256.toLowerCase()) {
    return true;
  }
  if (expected.r2Key && parsed.r2Key && parsed.r2Key === expected.r2Key) {
    return true;
  }
  return false;
}

export function constantTimeEqualString(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf-8');
  const bufB = Buffer.from(b, 'utf-8');
  if (bufA.length !== bufB.length || bufA.length === 0) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function verifyConstantTimeBearer(req: NextRequest, expectedSecret: string): boolean {
  if (!expectedSecret) return false;
  const auth = req.headers.get('authorization') || '';
  if (!auth.startsWith('Bearer ')) return false;
  const provided = auth.slice('Bearer '.length).trim();
  return constantTimeEqualString(provided, expectedSecret);
}

export function verifyWebhookHmacSignature(params: {
  rawBody: string;
  timestampHeader: string | null;
  signatureHeader: string | null;
  secret: string;
  maxSkewSeconds?: number;
}): boolean {
  if (!params.secret || !params.timestampHeader || !params.signatureHeader) return false;
  const ts = Number(params.timestampHeader);
  const nowSec = Math.floor(Date.now() / 1000);
  const maxSkew = params.maxSkewSeconds ?? 300;
  if (!Number.isFinite(ts) || Math.abs(nowSec - ts) > maxSkew) return false;

  const provided = params.signatureHeader.replace(/^sha256=/i, '').trim().toLowerCase();
  const expected = crypto
    .createHmac('sha256', params.secret)
    .update(`${params.timestampHeader}.${params.rawBody}`)
    .digest('hex')
    .toLowerCase();
  return constantTimeEqualString(provided, expected);
}
