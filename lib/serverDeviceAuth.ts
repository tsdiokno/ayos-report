import crypto, { webcrypto } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { isValidSafeId, sanitizeUsername } from './security';
import { checkRateLimit } from './serverSecurity';
import { isProductionModeRuntime } from './demoConfig';
import { bytesToBase64Url } from './utils';

export const DEVICE_COOKIE_NAME = 'civicreporter_dev_token';
export const LEGACY_DEVICE_COOKIE_NAME = 'ayusin_dev_token';
const REPLAY_WINDOW_MS = 5 * 60_000;
const COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 365 * 2; // 2 years

export interface DeviceSessionCookiePayload {
  deviceId: string;
  username: string | null;
  lockedAt: string | null;
  env?: 'demo' | 'production';
  iat: number;
}

const globalForDeviceAuth = globalThis as unknown as {
  __civicReporterCookieSecret?: string;
  __civicReporterNonceCache?: Map<string, number>;
  __civicReporterIpReportDevices?: Map<string, Map<string, number>>;
};

function getCookieSigningSecret(namespace: 'civicreporter' | 'ayusin' = 'civicreporter'): string {
  const envSecret = (
    process.env.DEVICE_AUTH_SECRET ||
    process.env.TURNSTILE_SECRET_KEY ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    ''
  ).trim();
  if (envSecret) {
    return crypto.createHash('sha256').update(`${namespace}-cookie-key:${envSecret}`).digest('hex');
  }
  if (!globalForDeviceAuth.__civicReporterCookieSecret) {
    globalForDeviceAuth.__civicReporterCookieSecret = crypto.randomBytes(32).toString('hex');
  }
  return globalForDeviceAuth.__civicReporterCookieSecret;
}

function fromBase64Url(input: string): Buffer {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + '='.repeat(padLen), 'base64');
}

export function signDeviceCookieToken(payload: DeviceSessionCookiePayload): string {
  const stamped: DeviceSessionCookiePayload = {
    ...payload,
    env: payload.env || (isProductionModeRuntime() ? 'production' : 'demo'),
  };
  const encodedPayload = bytesToBase64Url(Buffer.from(JSON.stringify(stamped), 'utf-8'));
  const sig = crypto
    .createHmac('sha256', getCookieSigningSecret('civicreporter'))
    .update(encodedPayload)
    .digest();
  return `${encodedPayload}.${bytesToBase64Url(sig)}`;
}

export function verifyDeviceCookieToken(
  rawToken?: string,
  namespace: 'civicreporter' | 'ayusin' = 'civicreporter'
): DeviceSessionCookiePayload | null {
  if (!rawToken || typeof rawToken !== 'string') return null;
  const parts = rawToken.split('.');
  if (parts.length !== 2) return null;

  const [encodedPayload, providedSig] = parts;
  if (!encodedPayload || !providedSig) return null;

  const expectedSig = crypto
    .createHmac('sha256', getCookieSigningSecret(namespace))
    .update(encodedPayload)
    .digest();
  const providedBuf = fromBase64Url(providedSig);

  if (
    providedBuf.length !== expectedSig.length ||
    !crypto.timingSafeEqual(providedBuf, expectedSig)
  ) {
    return null;
  }

  try {
    const parsed = JSON.parse(fromBase64Url(encodedPayload).toString('utf-8')) as Partial<DeviceSessionCookiePayload>;
    if (!isValidSafeId(parsed.deviceId)) return null;
    if (isProductionModeRuntime() && parsed.env !== 'production') {
      return null;
    }
    const cleanUser = parsed.username ? sanitizeUsername(parsed.username) || null : null;
    return {
      deviceId: parsed.deviceId.trim(),
      username: cleanUser,
      lockedAt: typeof parsed.lockedAt === 'string' ? parsed.lockedAt : null,
      env: parsed.env === 'production' || parsed.env === 'demo' ? parsed.env : undefined,
      iat: typeof parsed.iat === 'number' ? parsed.iat : Date.now(),
    };
  } catch {
    return null;
  }
}

function isNonProdSignedCookie(
  rawToken?: string,
  namespace: 'civicreporter' | 'ayusin' = 'civicreporter'
): boolean {
  if (!rawToken || typeof rawToken !== 'string') return false;
  const parts = rawToken.split('.');
  if (parts.length !== 2) return false;
  const [encodedPayload, providedSig] = parts;
  if (!encodedPayload || !providedSig) return false;

  const expectedSig = crypto
    .createHmac('sha256', getCookieSigningSecret(namespace))
    .update(encodedPayload)
    .digest();
  const providedBuf = fromBase64Url(providedSig);
  if (
    providedBuf.length !== expectedSig.length ||
    !crypto.timingSafeEqual(providedBuf, expectedSig)
  ) {
    return false;
  }

  try {
    const parsed = JSON.parse(fromBase64Url(encodedPayload).toString('utf-8')) as Partial<DeviceSessionCookiePayload>;
    return Boolean(isValidSafeId(parsed.deviceId) && parsed.env !== 'production');
  } catch {
    return false;
  }
}

export function attachDeviceSessionCookie(
  res: NextResponse,
  payload: { deviceId: string; username: string | null; lockedAt: string | null }
): void {
  const token = signDeviceCookieToken({
    deviceId: payload.deviceId,
    username: payload.username,
    lockedAt: payload.lockedAt,
    env: isProductionModeRuntime() ? 'production' : 'demo',
    iat: Date.now(),
  });

  res.cookies.set(DEVICE_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: COOKIE_MAX_AGE_SECONDS,
  });
}

function checkAndConsumeNonce(deviceId: string, nonce: string, now: number): boolean {
  if (!globalForDeviceAuth.__civicReporterNonceCache) {
    globalForDeviceAuth.__civicReporterNonceCache = new Map();
  }
  const cache = globalForDeviceAuth.__civicReporterNonceCache;

  if (cache.size > 5000) {
    for (const [k, exp] of cache.entries()) {
      if (exp <= now) cache.delete(k);
    }
  }

  const key = `${deviceId}:${nonce}`;
  const existingExp = cache.get(key);
  if (existingExp && existingExp > now) {
    return false;
  }
  cache.set(key, now + REPLAY_WINDOW_MS);
  return true;
}

async function deriveExpectedDeviceIdFromJwk(jwk: JsonWebKey): Promise<string> {
  const canonical = JSON.stringify({
    crv: jwk.crv || 'P-256',
    kty: jwk.kty || 'EC',
    x: jwk.x || '',
    y: jwk.y || '',
  });
  const digest = crypto.createHash('sha256').update(canonical, 'utf-8').digest();
  return `dev-${bytesToBase64Url(digest).slice(0, 26)}`;
}

export interface VerifiedDeviceRequestResult {
  ok: true;
  deviceId: string;
  publicKeyJwk: JsonWebKey | null;
  cryptographicallyVerified: boolean;
  cookieIdentity: DeviceSessionCookiePayload | null;
  rejectedDevCookie?: boolean;
}

export async function verifyDeviceRequest(
  req: NextRequest,
  fallbackClientId?: unknown
): Promise<VerifiedDeviceRequestResult | { ok: false; status: number; error: string }> {
  const rawPrimaryCookie = req.cookies.get(DEVICE_COOKIE_NAME)?.value;
  const rawLegacyCookie = req.cookies.get(LEGACY_DEVICE_COOKIE_NAME)?.value;

  const primaryCookieIdentity = verifyDeviceCookieToken(rawPrimaryCookie, 'civicreporter');
  const legacyCookieIdentity = primaryCookieIdentity
    ? null
    : verifyDeviceCookieToken(rawLegacyCookie, 'ayusin');
  const cookieIdentity = primaryCookieIdentity || legacyCookieIdentity;

  const rejectedDevCookie = Boolean(
    isProductionModeRuntime() &&
      !cookieIdentity &&
      (isNonProdSignedCookie(rawPrimaryCookie, 'civicreporter') ||
        isNonProdSignedCookie(rawLegacyCookie, 'ayusin'))
  );

  const hasCivicReporterHeaders = Boolean(
    req.headers.get('x-civicreporter-device-id') ||
      req.headers.get('x-civicreporter-device-pubkey') ||
      req.headers.get('x-civicreporter-signature')
  );
  const headerPrefix = hasCivicReporterHeaders ? 'x-civicreporter' : 'x-ayusin';
  const authSigningPrefix = hasCivicReporterHeaders ? 'CIVICREPORTER_AUTH_V1' : 'AYUSIN_AUTH_V1';

  const headerDeviceId = req.headers.get(`${headerPrefix}-device-id`)?.trim() || '';
  const headerPubKeyB64 = req.headers.get(`${headerPrefix}-device-pubkey`)?.trim() || '';
  const headerSigB64 = req.headers.get(`${headerPrefix}-signature`)?.trim() || '';
  const headerTs = req.headers.get(`${headerPrefix}-timestamp`)?.trim() || '';
  const headerNonce = req.headers.get(`${headerPrefix}-nonce`)?.trim() || '';

  const candidateId =
    (isValidSafeId(headerDeviceId) && headerDeviceId) ||
    (isValidSafeId(fallbackClientId) && fallbackClientId.trim()) ||
    cookieIdentity?.deviceId ||
    '';

  if (!candidateId) {
    return { ok: false, status: 400, error: 'Missing valid device identifier.' };
  }

  // If ECDSA signature headers are supplied, strictly verify Proof-of-Possession
  if (headerPubKeyB64 || headerSigB64) {
    if (!headerPubKeyB64 || !headerSigB64 || !headerTs || !headerNonce) {
      return { ok: false, status: 401, error: 'Incomplete device authentication headers.' };
    }

    const tsNum = Number(headerTs);
    const now = Date.now();
    if (!Number.isFinite(tsNum) || Math.abs(now - tsNum) > REPLAY_WINDOW_MS) {
      return { ok: false, status: 401, error: 'Device authentication timestamp expired.' };
    }

    if (!/^[a-zA-Z0-9_-]{8,64}$/.test(headerNonce)) {
      return { ok: false, status: 401, error: 'Invalid authentication nonce.' };
    }

    if (!checkAndConsumeNonce(candidateId, headerNonce, now)) {
      return { ok: false, status: 409, error: 'Duplicate authentication nonce detected.' };
    }

    try {
      const pubJson = fromBase64Url(headerPubKeyB64).toString('utf-8');
      const parsedJwk = JSON.parse(pubJson) as JsonWebKey;
      if (parsedJwk.kty !== 'EC' || parsedJwk.crv !== 'P-256' || !parsedJwk.x || !parsedJwk.y) {
        return { ok: false, status: 401, error: 'Unsupported device public key.' };
      }

      const expectedId = await deriveExpectedDeviceIdFromJwk(parsedJwk);
      if (expectedId !== candidateId) {
        return { ok: false, status: 403, error: 'Device ID does not match public key.' };
      }

      const key = await webcrypto.subtle.importKey(
        'jwk',
        { kty: 'EC', crv: 'P-256', x: parsedJwk.x, y: parsedJwk.y, ext: true },
        { name: 'ECDSA', namedCurve: 'P-256' },
        false,
        ['verify']
      );

      const urlPath = req.nextUrl.pathname;
      const canonicalPayload = `${authSigningPrefix}\n${req.method.toUpperCase()}\n${urlPath}\n${candidateId}\n${headerTs}\n${headerNonce}`;
      // Copy into a plain Uint8Array: `fromBase64Url` returns a Node `Buffer`, whose buffer is
      // typed `ArrayBufferLike` and therefore not assignable to WebCrypto's `BufferSource`.
      const sigBytes = new Uint8Array(fromBase64Url(headerSigB64));

      const isValid = await webcrypto.subtle.verify(
        { name: 'ECDSA', hash: 'SHA-256' },
        key,
        sigBytes,
        Buffer.from(canonicalPayload, 'utf-8')
      );

      if (!isValid) {
        return { ok: false, status: 403, error: 'Invalid device cryptographic signature.' };
      }

      return {
        ok: true,
        deviceId: candidateId,
        publicKeyJwk: { kty: 'EC', crv: 'P-256', x: parsedJwk.x, y: parsedJwk.y },
        cryptographicallyVerified: true,
        cookieIdentity,
        rejectedDevCookie,
      };
    } catch {
      return { ok: false, status: 401, error: 'Malformed device cryptographic signature.' };
    }
  }

  // Graceful non-WebCrypto fallback: require matching signed cookie or valid legacy client ID
  return {
    ok: true,
    deviceId: cookieIdentity?.deviceId || candidateId,
    publicKeyJwk: null,
    cryptographicallyVerified: Boolean(cookieIdentity),
    cookieIdentity,
    rejectedDevCookie,
  };
}

/**
 * Mitigates mobile "clear site data & vote again" spam by limiting how many distinct
 * devices from the same IP can vote/act on the same report within a rolling 1-hour window.
 */
export function checkReportIpDeviceBurst(
  ip: string,
  reportId: string,
  deviceId: string,
  maxDistinctDevicesPerHour = 3
): { allowed: boolean } {
  if (!ip || ip === 'unknown-ip') {
    return { allowed: true };
  }

  if (!globalForDeviceAuth.__civicReporterIpReportDevices) {
    globalForDeviceAuth.__civicReporterIpReportDevices = new Map();
  }
  const store = globalForDeviceAuth.__civicReporterIpReportDevices;
  const now = Date.now();
  const windowMs = 60 * 60_000;
  const bucketKey = `${ip}:${reportId}`;

  const deviceMap = store.get(bucketKey) || new Map<string, number>();
  for (const [dev, ts] of deviceMap.entries()) {
    if (now - ts > windowMs) {
      deviceMap.delete(dev);
    }
  }

  if (deviceMap.has(deviceId)) {
    deviceMap.set(deviceId, now);
    store.set(bucketKey, deviceMap);
    return { allowed: true };
  }

  if (deviceMap.size >= maxDistinctDevicesPerHour) {
    store.set(bucketKey, deviceMap);
    return { allowed: false };
  }

  deviceMap.set(deviceId, now);
  store.set(bucketKey, deviceMap);

  if (store.size > 4000) {
    for (const [k, m] of store.entries()) {
      if (m.size === 0 || Array.from(m.values()).every((ts) => now - ts > windowMs)) {
        store.delete(k);
      }
    }
  }

  return { allowed: true };
}

/**
 * Limits rapid creation of fresh device identities from the same IP to deter clear-site-data loops.
 */
export function checkNewDeviceRegistrationLimit(ip: string): {
  allowed: boolean;
  retryAfterSeconds: number;
} {
  return checkRateLimit(`device-register:${ip}`, 8, 60 * 60_000);
}
