/**
 * Client-side device verification credential cache.
 *
 * The submission gate exchanges a Turnstile token for this device-bound HMAC
 * credential at `/api/device/session`. Posting endpoints accept the credential
 * instead of a fresh challenge, so it is sent as a header on every
 * upload/analysis/write call.
 *
 * It lives in `localStorage` (not `sessionStorage`) on purpose: verification is a
 * durable property of the device, so it must survive a tab close, a browser
 * restart, and a cleared HttpOnly cookie. The memory copy keeps private-mode
 * storage failures non-fatal, and `lib/deviceAuthStorage.ts` mirrors it into
 * IndexedDB so either storage layer can restore the other.
 */
export const VERIFY_SESSION_STORAGE_KEY = 'civicreporter.verifySession.v1';
const LEGACY_VERIFY_SESSION_STORAGE_KEY = 'civicreporter.verifySession.v1.session';
export const VERIFY_SESSION_HEADER = 'x-civicreporter-verify-session';

interface StoredVerifySession {
  token: string;
  expiresAt: number;
}

/** Treat a session as expired slightly early so it never dies mid-flight. */
const EXPIRY_SKEW_MS = 30_000;

let cached: StoredVerifySession | null = null;
let hydrated = false;

function parseStored(raw: string | null): StoredVerifySession | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<StoredVerifySession>;
    if (typeof parsed?.token !== 'string' || !parsed.token.trim()) return null;
    if (typeof parsed?.expiresAt !== 'number' || !Number.isFinite(parsed.expiresAt)) return null;
    return { token: parsed.token, expiresAt: parsed.expiresAt };
  } catch {
    return null;
  }
}

function isFresh(session: StoredVerifySession | null): session is StoredVerifySession {
  return Boolean(session && session.expiresAt - EXPIRY_SKEW_MS > Date.now());
}

function readStored(): StoredVerifySession | null {
  if (typeof window === 'undefined') return null;
  try {
    const durable = parseStored(window.localStorage.getItem(VERIFY_SESSION_STORAGE_KEY));
    if (durable) return durable;
    // Promote a session minted before durability shipped, then drop the old key.
    const legacy = parseStored(window.sessionStorage.getItem(LEGACY_VERIFY_SESSION_STORAGE_KEY));
    if (legacy) {
      window.localStorage.setItem(VERIFY_SESSION_STORAGE_KEY, JSON.stringify(legacy));
      window.sessionStorage.removeItem(LEGACY_VERIFY_SESSION_STORAGE_KEY);
      return legacy;
    }
    return null;
  } catch {
    return null;
  }
}

function writeStored(session: StoredVerifySession | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (session) {
      window.localStorage.setItem(VERIFY_SESSION_STORAGE_KEY, JSON.stringify(session));
    } else {
      window.localStorage.removeItem(VERIFY_SESSION_STORAGE_KEY);
    }
    window.sessionStorage.removeItem(LEGACY_VERIFY_SESSION_STORAGE_KEY);
  } catch {
    // Storage unavailable: memory cache still covers the current page.
  }
}

export function getVerifySessionToken(): string | null {
  if (!hydrated) {
    cached = readStored();
    hydrated = true;
  }
  if (!isFresh(cached)) {
    if (cached) {
      cached = null;
      writeStored(null);
    }
    return null;
  }
  return cached.token;
}

export function setVerifySessionToken(params: {
  token: string;
  expiresAt?: number;
}): void {
  const token = params.token?.trim();
  if (!token) {
    clearVerifySessionToken();
    return;
  }
  const expiresAt =
    typeof params.expiresAt === 'number' && Number.isFinite(params.expiresAt)
      ? params.expiresAt
      : Date.now() + 30 * 60_000;
  cached = { token, expiresAt };
  hydrated = true;
  writeStored(cached);
}

export function clearVerifySessionToken(): void {
  cached = null;
  hydrated = true;
  writeStored(null);
}

export function getVerifySessionHeaders(): Record<string, string> {
  const token = getVerifySessionToken();
  return token ? { [VERIFY_SESSION_HEADER]: token } : {};
}
