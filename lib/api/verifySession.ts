/**
 * Short-lived submission verify sessions.
 *
 * A Turnstile token can only be verified once, so the gate exchanges it for this
 * device-bound HMAC session at `/api/device/session`. Every posting endpoint then
 * accepts this session instead of burning a fresh challenge per request.
 */
import type { NextRequest } from 'next/server';
import { signPayload, verifyPayload } from './hmacTokens';

export const VERIFY_SESSION_HEADER = 'x-civicreporter-verify-session';
export const DEVICE_ID_HEADER = 'x-civicreporter-device-id';

const VERIFY_SESSION_TTL_MS = 30 * 60_000;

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
  const expiresAt = Date.now() + VERIFY_SESSION_TTL_MS;
  const token = signPayload('verify_session', {
    deviceId: params.deviceId,
    ipHash: params.ipHash || '',
    exp: expiresAt,
  });
  return { token, expiresAt };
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
