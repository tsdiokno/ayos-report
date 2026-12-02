import { NextRequest, NextResponse } from 'next/server';
import { resolveOrRegisterServerDeviceIdentity } from '@/lib/db/serverStore';
import {
  attachDeviceSessionCookie,
  checkNewDeviceRegistrationLimit,
  verifyDeviceRequest,
} from '@/lib/serverDeviceAuth';
import {
  checkRateLimit,
  readJsonBodyWithLimit,
  verifyTurnstileToken,
} from '@/lib/serverSecurity';
import { isValidSafeId } from '@/lib/security';
import { normalizeReportIdInput } from '@/lib/reportId';
import { getEffectiveRateLimitMax, recordAbuseRejectionSignal } from '@/lib/spikeProtection';
import { getCachedThrottleStage } from '@/lib/systemConfig';

interface ResolvedIdentityShape {
  deviceId: string;
  username: string | null;
  lockedAt?: string | null;
}

export function enforceWriteRateLimit(
  key: string,
  max: number,
  windowMs: number,
  errorMessage = 'Too many requests. Please slow down.'
): NextResponse | null {
  const effectiveMax = getEffectiveRateLimitMax(max, getCachedThrottleStage());
  const limit = checkRateLimit(key, effectiveMax, windowMs);
  if (!limit.allowed) {
    recordAbuseRejectionSignal();
    return NextResponse.json(
      { error: errorMessage },
      {
        status: 429,
        headers: { 'Retry-After': String(limit.retryAfterSeconds) },
      }
    );
  }
  return null;
}

export function resolveCanonicalReportIdParam(
  rawId: string
): { ok: true; id: string } | { ok: false; response: NextResponse } {
  if (!isValidSafeId(rawId)) {
    return {
      ok: false,
      response: NextResponse.json({ error: 'Invalid report id.' }, { status: 400 }),
    };
  }
  const id = normalizeReportIdInput(rawId);
  if (!id) {
    return {
      ok: false,
      response: NextResponse.json({ error: 'Report not found.' }, { status: 404 }),
    };
  }
  return { ok: true, id };
}

export async function parseWriteBody(params: {
  req: NextRequest;
  maxBytes: number;
  ip: string;
  /**
   * `true` requires and verifies a Turnstile token.
   * `'optional'` verifies a supplied token but defers the requirement to
   * `enforceVerifiedSubmission`, which also accepts a verify session.
   */
  verifyTurnstile?: boolean | 'optional';
}): Promise<
  | { ok: true; data: Record<string, unknown>; turnstileVerified: boolean }
  | { ok: false; response: NextResponse }
> {
  const { req, maxBytes, ip, verifyTurnstile = false } = params;
  const parsed = await readJsonBodyWithLimit(req, maxBytes);
  if (!parsed.ok) {
    return {
      ok: false,
      response: NextResponse.json({ error: parsed.error }, { status: parsed.status }),
    };
  }

  const token =
    typeof parsed.data.turnstileToken === 'string' ? parsed.data.turnstileToken : undefined;
  const shouldVerifyTurnstile =
    verifyTurnstile === true || (verifyTurnstile === 'optional' && Boolean(token?.trim()));

  if (shouldVerifyTurnstile) {
    const turnstileCheck = await verifyTurnstileToken(token, ip);
    if (!turnstileCheck.ok) {
      if (turnstileCheck.status === 403) {
        recordAbuseRejectionSignal();
      }
      return {
        ok: false,
        response: NextResponse.json(
          { error: turnstileCheck.error, turnstileRequired: true },
          { status: turnstileCheck.status }
        ),
      };
    }
  }

  return { ok: true, data: parsed.data, turnstileVerified: shouldVerifyTurnstile };
}

export async function resolveIdentityForRequest(params: {
  req: NextRequest;
  ip: string;
  clientId?: unknown;
  candidateUsername?: string | null;
}): Promise<
  | {
      ok: true;
      identity: ResolvedIdentityShape;
      invalidatedDevSession?: boolean;
    }
  | { ok: false; response: NextResponse }
> {
  const { req, ip, clientId, candidateUsername = null } = params;
  const auth = await verifyDeviceRequest(
    req,
    typeof clientId === 'string' ? clientId : undefined
  );
  if (!auth.ok) {
    if (auth.status === 401 || auth.status === 429) {
      recordAbuseRejectionSignal();
    }
    return {
      ok: false,
      response: NextResponse.json({ error: auth.error }, { status: auth.status }),
    };
  }

  const resolved = await resolveOrRegisterServerDeviceIdentity({
    deviceId: auth.deviceId,
    publicKeyJwk: auth.publicKeyJwk,
    cryptographicallyVerified: auth.cryptographicallyVerified,
    candidateUsername,
    cookieIdentity: auth.cookieIdentity,
    rejectedDevCookie: auth.rejectedDevCookie,
    checkNewDeviceRateLimit: () => checkNewDeviceRegistrationLimit(ip),
  });

  if (!resolved.ok) {
    if (resolved.status === 401 || resolved.status === 429) {
      recordAbuseRejectionSignal();
    }
    return {
      ok: false,
      response: NextResponse.json(
        { error: resolved.error },
        {
          status: resolved.status,
          headers: resolved.retryAfterSeconds
            ? { 'Retry-After': String(resolved.retryAfterSeconds) }
            : undefined,
        }
      ),
    };
  }

  return {
    ok: true,
    identity: resolved.identity,
    invalidatedDevSession: resolved.invalidatedDevSession,
  };
}

export function serializePublicDeviceIdentity(identity: ResolvedIdentityShape) {
  return {
    deviceId: identity.deviceId,
    username: identity.username,
    lockedAt: identity.lockedAt || null,
    isLocked: Boolean(identity.username),
  };
}

export function attachResolvedDeviceCookie(
  res: NextResponse,
  identity: ResolvedIdentityShape
): void {
  res.headers.set('Cache-Control', 'no-store, max-age=0');
  attachDeviceSessionCookie(res, {
    deviceId: identity.deviceId,
    username: identity.username,
    lockedAt: identity.lockedAt || null,
  });
}
