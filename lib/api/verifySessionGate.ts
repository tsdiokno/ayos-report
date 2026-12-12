import { NextRequest, NextResponse } from 'next/server';
import { isTurnstileEnabled } from '@/lib/serverSecurity';
import { recordAbuseRejectionSignal } from '@/lib/spikeProtection';
import { parseWriteBody } from './writeGuard';
import {
  DEVICE_ID_HEADER,
  readVerifySessionToken,
  verifyVerifySessionToken,
} from './verifySession';

export const VERIFY_SESSION_REQUIRED_MESSAGE =
  'Human verification is required before using submission features. Please complete the check again.';

export interface VerifyGateResult {
  response: NextResponse | null;
  deviceId: string;
  passed: boolean;
}

function buildVerifyRejection(turnstileRequired: boolean): NextResponse {
  recordAbuseRejectionSignal();
  return NextResponse.json(
    { error: VERIFY_SESSION_REQUIRED_MESSAGE, turnstileRequired },
    { status: 403, headers: { 'Cache-Control': 'no-store, max-age=0' } }
  );
}

function resolveDeviceId(req: NextRequest, explicit?: string): string {
  if (explicit && explicit.trim()) return explicit.trim();
  return (req.headers.get(DEVICE_ID_HEADER) || '').trim();
}

/**
 * Requires a valid verify session for a posting resource (uploads, photo analysis).
 * The session is HMAC-signed and bound to the device id sent with the request, so no
 * device-key signature verification or database read is needed here.
 */
export function enforceVerifySession(params: {
  req: NextRequest;
  body?: Record<string, unknown> | null;
  deviceId?: string;
}): NextResponse | null {
  if (!isTurnstileEnabled()) return null;

  const deviceId = resolveDeviceId(params.req, params.deviceId);
  if (!deviceId) return buildVerifyRejection(true);

  const token = readVerifySessionToken(params.req, params.body);
  return verifyVerifySessionToken(token, { deviceId }) ? null : buildVerifyRejection(true);
}

/**
 * Resolves the device a posting request belongs to, preferring the HMAC-verified session payload
 * (which binds the device id) over the plain header. Callers use it **after** `enforceVerifySession`
 * passed, for work that needs the identity rather than the gate — today the photo-check budget.
 * The header is the fallback only while Turnstile is unconfigured, where the gate self-bypasses.
 */
export function resolveVerifySessionDeviceId(
  req: NextRequest,
  body?: Record<string, unknown> | null
): string | null {
  const headerDeviceId = resolveDeviceId(req);
  const token = readVerifySessionToken(req, body);
  if (token && headerDeviceId) {
    const parsed = verifyVerifySessionToken(token, { deviceId: headerDeviceId });
    if (parsed?.deviceId) return parsed.deviceId;
  }
  return headerDeviceId || null;
}

/**
 * Requires proof of human verification for a user submission write.
 * Accepts either a verify session or a Turnstile token already verified in this request.
 */
export function enforceVerifiedSubmission(params: {
  req: NextRequest;
  body?: Record<string, unknown> | null;
  deviceId?: string;
  turnstileVerified?: boolean;
}): NextResponse | null {
  if (!isTurnstileEnabled()) return null;
  if (params.turnstileVerified) return null;

  const deviceId = resolveDeviceId(params.req, params.deviceId);
  if (!deviceId) return buildVerifyRejection(true);

  const token = readVerifySessionToken(params.req, params.body);
  return verifyVerifySessionToken(token, { deviceId }) ? null : buildVerifyRejection(true);
}

/**
 * Reads and size-limits a posting payload, then requires a verify session.
 * Shared by the media/analysis routes that never resolve a device identity.
 */
export async function parseVerifiedPostingBody(params: {
  req: NextRequest;
  ip: string;
  maxBytes: number;
}): Promise<
  | { ok: true; data: Record<string, unknown> }
  | { ok: false; response: NextResponse }
> {
  const parsed = await parseWriteBody({
    req: params.req,
    maxBytes: params.maxBytes,
    ip: params.ip,
    verifyTurnstile: false,
  });
  if (!parsed.ok) return { ok: false, response: parsed.response };

  const verifyBlock = enforceVerifySession({ req: params.req, body: parsed.data });
  if (verifyBlock) return { ok: false, response: verifyBlock };

  return { ok: true, data: parsed.data };
}
