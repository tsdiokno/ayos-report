import crypto from 'node:crypto';
import { constantTimeEqualString } from '../api/hmacTokens';

/**
 * Resend (Svix) webhook signature verification, server-only.
 *
 * The signed content is `${svix-id}.${svix-timestamp}.${rawBody}` — the raw request body, never
 * a re-serialized JSON copy — HMAC-SHA256'd with the base64-decoded part of the `whsec_` signing
 * secret and compared against every `v1,` entry in the space-delimited `svix-signature` header.
 * The timestamp is checked against the clock so a captured delivery cannot be replayed later.
 *
 * The signature is the whole gate for the bounce route: nothing it protects is reachable without
 * the secret, and a failed check answers 401 before the body is parsed.
 */
const SECRET_PREFIX = 'whsec_';

export function verifySvixSignature(params: {
  rawBody: string;
  id: string | null;
  timestamp: string | null;
  signature: string | null;
  secret: string;
  maxSkewSeconds?: number;
}): boolean {
  const { rawBody, secret } = params;
  const id = (params.id || '').trim();
  const timestamp = (params.timestamp || '').trim();
  const signatureHeader = (params.signature || '').trim();
  if (!rawBody || !id || !timestamp || !signatureHeader || !secret) return false;
  if (!secret.startsWith(SECRET_PREFIX)) return false;

  const key = Buffer.from(secret.slice(SECRET_PREFIX.length), 'base64');
  if (key.length === 0) return false;

  const ts = Number(timestamp);
  if (!Number.isFinite(ts)) return false;
  const maxSkew = params.maxSkewSeconds ?? 300;
  if (Math.abs(Math.floor(Date.now() / 1000) - ts) > maxSkew) return false;

  const expected = crypto
    .createHmac('sha256', key)
    .update(`${id}.${timestamp}.${rawBody}`)
    .digest('base64');

  for (const entry of signatureHeader.split(/\s+/)) {
    const separator = entry.indexOf(',');
    if (separator < 0) continue;
    if (entry.slice(0, separator).trim() !== 'v1') continue;
    const candidate = entry.slice(separator + 1).trim();
    if (candidate && constantTimeEqualString(candidate, expected)) return true;
  }
  return false;
}
