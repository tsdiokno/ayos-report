/**
 * Server-only HMAC-SHA256 signing & constant-time verification for draft cleanup,
 * Stage 2 Cloudflare 451 probe clearance, Stage 3 AI clearance, and developer/webhook auth.
 * Signing primitives live in `lib/api/hmacTokens.ts`; wire format is unchanged.
 */
import crypto from 'node:crypto';
import type { NextRequest } from 'next/server';
import {
  constantTimeEqualString,
  signPayload,
  verifyPayload,
} from '@/lib/api/hmacTokens';

const DRAFT_TOKEN_TTL_MS = 30 * 60_000;
const PROBE_TOKEN_TTL_MS = 30 * 60_000;
const PHOTO_TOKEN_TTL_MS = 30 * 60_000;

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
  /**
   * Attestation of the on-device blur step (`RedactionRecord.status`). Recorded, not verified:
   * the server never sees the bytes before R2. Storing it keeps a degraded upload visible.
   */
  redaction?: string;
}): string {
  return signPayload('photo_ai', {
    imageSha256: params.imageSha256.toLowerCase(),
    r2Key: params.r2Key || '',
    redaction: params.redaction || '',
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

/**
 * Reads the payload of a photo clearance token on the write path that already gated it with
 * `verifyPhotoClearanceToken`. Used only to settle the device's photo-check row, so a successful
 * submission refunds the check without re-hashing the bytes. Never use it as the gate.
 */
export function readPhotoClearancePayload(
  token: unknown
): { imageSha256: string; r2Key: string } | null {
  const parsed = verifyPayload<{
    scope: string;
    imageSha256: string;
    r2Key: string;
    exp: number;
  }>(token, 'photo_ai');
  if (!parsed || typeof parsed.imageSha256 !== 'string') return null;
  return { imageSha256: parsed.imageSha256, r2Key: parsed.r2Key || '' };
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
