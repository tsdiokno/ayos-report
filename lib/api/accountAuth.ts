/**
 * Verifies a signature made by the phrase-derived account (recovery) key.
 *
 * Mirrors the per-device request-verification pattern (`serverDeviceAuth.ts`) with its own
 * payload prefix, its own replay key, and no coupling to the device cookie — the account
 * proof is the only thing that authenticates a restore.
 */
import { webcrypto } from 'node:crypto';
import {
  buildAccountAuthPayload,
  isValidAccountPublicJwk,
  type AccountPublicJwk,
} from '@/lib/accountKeyCanonical';
import { checkAndConsumeNonce } from '@/lib/serverDeviceAuth';
import { fromBase64Url } from './hmacTokens';

const REPLAY_WINDOW_MS = 5 * 60_000;
const SIGNATURE_RE = /^[A-Za-z0-9_-]{64,128}$/;
const NONCE_RE = /^[a-zA-Z0-9_-]{8,64}$/;

export async function verifyAccountAuth(params: {
  method: string;
  path: string;
  publicKeyJwk: unknown;
  timestamp: unknown;
  nonce: unknown;
  signature: unknown;
}): Promise<
  { ok: true; publicKeyJwk: AccountPublicJwk } | { ok: false; status: number; error: string }
> {
  if (!isValidAccountPublicJwk(params.publicKeyJwk)) {
    return { ok: false, status: 400, error: 'Invalid account public key.' };
  }
  const publicKeyJwk = params.publicKeyJwk;
  const timestamp = typeof params.timestamp === 'string' ? params.timestamp.trim() : '';
  const nonce = typeof params.nonce === 'string' ? params.nonce.trim() : '';
  const signature = typeof params.signature === 'string' ? params.signature.trim() : '';
  if (!timestamp || !nonce || !signature) {
    return { ok: false, status: 401, error: 'Incomplete account authentication.' };
  }

  const tsNum = Number(timestamp);
  const now = Date.now();
  if (!Number.isFinite(tsNum) || Math.abs(now - tsNum) > REPLAY_WINDOW_MS) {
    return { ok: false, status: 401, error: 'Account authentication timestamp expired.' };
  }
  if (!NONCE_RE.test(nonce)) {
    return { ok: false, status: 401, error: 'Invalid authentication nonce.' };
  }
  if (!SIGNATURE_RE.test(signature)) {
    return { ok: false, status: 401, error: 'Malformed account signature.' };
  }

  let valid = false;
  try {
    const key = await webcrypto.subtle.importKey(
      'jwk',
      { kty: 'EC', crv: 'P-256', x: publicKeyJwk.x, y: publicKeyJwk.y, ext: true },
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify']
    );
    const payload = buildAccountAuthPayload({
      method: params.method,
      path: params.path,
      publicKeyJwk,
      timestamp,
      nonce,
    });
    valid = await webcrypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      key,
      new Uint8Array(fromBase64Url(signature)),
      Buffer.from(payload, 'utf-8')
    );
  } catch {
    return { ok: false, status: 401, error: 'Malformed account signature.' };
  }
  if (!valid) {
    return { ok: false, status: 403, error: 'Invalid account signature.' };
  }
  if (!checkAndConsumeNonce(`acct:${publicKeyJwk.x}`, nonce, now)) {
    return { ok: false, status: 409, error: 'Duplicate authentication nonce detected.' };
  }
  return { ok: true, publicKeyJwk };
}
