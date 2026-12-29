/**
 * Canonical shapes and payload grammar for the account (recovery) key.
 *
 * The account key is a recovery-phrase-derived ECDSA P-256 keypair whose private half never
 * leaves the device. The server stores only the public JWK and verifies a signature over
 * the canonical payload below — the same signed-request pattern the per-device key uses,
 * with its own prefix so a device signature can never be replayed as an account proof.
 *
 * Pure module (no I/O, no crypto) so the client signer and the server verifier cannot drift.
 */
const ACCOUNT_AUTH_PREFIX = 'CIVICREPORTER_ACCOUNT_V1';

export interface AccountPublicJwk {
  kty: 'EC';
  crv: 'P-256';
  x: string;
  y: string;
}

const COORDINATE_RE = /^[A-Za-z0-9_-]{40,128}$/;

export function isValidAccountPublicJwk(value: unknown): value is AccountPublicJwk {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const jwk = value as Record<string, unknown>;
  return (
    jwk.kty === 'EC' &&
    jwk.crv === 'P-256' &&
    typeof jwk.x === 'string' &&
    typeof jwk.y === 'string' &&
    COORDINATE_RE.test(jwk.x) &&
    COORDINATE_RE.test(jwk.y)
  );
}

/** The stored shape: only the fields that define the key. */
export function canonicalAccountPublicJwk(jwk: AccountPublicJwk): AccountPublicJwk {
  return { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y };
}

export function buildAccountAuthPayload(params: {
  method: string;
  path: string;
  publicKeyJwk: AccountPublicJwk;
  timestamp: string;
  nonce: string;
}): string {
  return [
    ACCOUNT_AUTH_PREFIX,
    params.method.toUpperCase(),
    params.path,
    params.publicKeyJwk.x,
    params.publicKeyJwk.y,
    params.timestamp,
    params.nonce,
  ].join('\n');
}
