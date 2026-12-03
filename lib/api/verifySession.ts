/**
 * Short-lived submission verify sessions.
 *
 * A Turnstile token can only be verified once, so the gate exchanges it for this
 * device-bound HMAC session at `/api/device/session`. Every posting endpoint then
 * accepts this session instead of burning a fresh challenge per request.
 *
 * The credential is durable (see `DEVICE_VERIFY_TTL_MS`) and slides forward on the
 * session reconcile, so a verified device keeps submitting without a new challenge.
 */
import type { NextRequest } from 'next/server';
import { DEVICE_VERIFY_RENEW_WINDOW_MS, DEVICE_VERIFY_TTL_MS } from '@/lib/constants';
import { signPayload, verifyPayload } from './hmacTokens';

export const VERIFY_SESSION_HEADER = 'x-civicreporter-verify-session';
export const DEVICE_ID_HEADER = 'x-civicreporter-device-id';

export interface VerifySessionPayload {
  scope: string;
  deviceId: string;
  ipHash: string;
  exp: number;
}

export function createVerifySessionToken(params: {
  deviceId: string;
  ipHash?: string;
}): { token: string; expiresAt: number } {
  const expiresAt = Date.now() + DEVICE_VERIFY_TTL_MS;
  const token = signPayload('verify_session', {
    deviceId: params.deviceId,
    ipHash: params.ipHash || '',
    exp: expiresAt,
  });
  return { token, expiresAt };
}

/** True once more than half of the credential's lifetime is spent. */
export function isVerifySessionNearExpiry(payload: { exp: number }): boolean {
  return payload.exp - Date.now() <= DEVICE_VERIFY_RENEW_WINDOW_MS;
}

export function verifyVerifySessionToken(
  token: unknown,
  expected: { deviceId: string }
): VerifySessionPayload | null {
  const parsed = verifyPayload<VerifySessionPayload>(token, 'verify_session');
  if (!parsed) return null;
  if (!expected.deviceId || parsed.deviceId !== expected.deviceId) return null;
  return parsed;
}

/** Reads the verify session from the request header, falling back to the JSON body field. */
export function readVerifySessionToken(
  req: NextRequest,
  body?: Record<string, unknown> | null
): string | null {
  const header = req.headers.get(VERIFY_SESSION_HEADER);
  if (header && header.trim()) return header.trim();
  const bodyToken = body?.verifySessionToken;
  if (typeof bodyToken === 'string' && bodyToken.trim()) return bodyToken.trim();
  return null;
}
