/**
 * Shared HMAC-SHA256 signing & constant-time verification primitives for short-lived,
 * server-issued tokens (draft cleanup, CSAM probe/photo clearance, submission verify sessions).
 *
 * The secret derivation and wire format are intentionally stable: tokens minted before a
 * deploy must keep verifying after it.
 */
import crypto from 'node:crypto';

const globalForHmacTokens = globalThis as unknown as {
  __civicReporterCsamTokenSecret?: string;
};

export function getHmacSigningSecret(): string {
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

  if (!globalForHmacTokens.__civicReporterCsamTokenSecret) {
    globalForHmacTokens.__civicReporterCsamTokenSecret = crypto.randomBytes(32).toString('hex');
  }
  return globalForHmacTokens.__civicReporterCsamTokenSecret;
}

export function toBase64Url(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromBase64Url(input: string): Buffer {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + '='.repeat(padLen), 'base64');
}

export function signPayload<T extends object>(scope: string, payload: T): string {
  const encoded = toBase64Url(Buffer.from(JSON.stringify({ scope, ...payload }), 'utf-8'));
  const sig = crypto
    .createHmac('sha256', getHmacSigningSecret())
    .update(encoded)
    .digest();
  return `${encoded}.${toBase64Url(sig)}`;
}

export function verifyPayload<T extends { scope: string; exp: number }>(
  token: unknown,
  expectedScope: string
): T | null {
  if (typeof token !== 'string' || !token.trim()) return null;
  const parts = token.trim().split('.');
  if (parts.length !== 2) return null;
  const [encoded, providedSig] = parts;
  if (!encoded || !providedSig) return null;

  const expectedSig = crypto
    .createHmac('sha256', getHmacSigningSecret())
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

export function constantTimeEqualString(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf-8');
  const bufB = Buffer.from(b, 'utf-8');
  if (bufA.length !== bufB.length || bufA.length === 0) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}
