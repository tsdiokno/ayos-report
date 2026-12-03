import { NextRequest, NextResponse } from 'next/server';
import {
  getClientIp,
  hashClientIp,
  isHandleRestoreEnabled,
  isTurnstileEnabled,
  verifyTurnstileToken,
} from '@/lib/serverSecurity';
import { PersistenceConfigError, findHandleOwnerDeviceIds } from '@/lib/db/serverStore';
import { evaluateHandleRestore, normalizeHandle } from '@/lib/pseudonymHandle';
import {
  createVerifySessionToken,
  isVerifySessionNearExpiry,
  readVerifySessionToken,
  verifyVerifySessionToken,
} from '@/lib/api/verifySession';
import { DeviceSessionPostSchema } from '@/lib/moderation/schemas';
import { moderateText } from '@/lib/moderation/text';
import {
  buildModeration422Response,
  zodErrorTo422Response,
} from '@/lib/moderation/serverResponse';
import {
  attachResolvedDeviceCookie,
  enforceWriteRateLimit,
  parseWriteBody,
  resolveIdentityForRequest,
  serializePublicDeviceIdentity,
} from '@/lib/api/writeGuard';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    const rateLimited = enforceWriteRateLimit(
      `device-session-get:${ip}`,
      45,
      60_000,
      'Too many device session checks. Please wait a moment.'
    );
    if (rateLimited) return rateLimited;

    const identityRes = await resolveIdentityForRequest({ req, ip });
    if (!identityRes.ok) return identityRes.response;

    // Sliding renewal: re-issue a half-spent credential so a returning device never
    // falls back to the Turnstile widget. Rides the reconcile call the client already makes.
    const presented = verifyVerifySessionToken(readVerifySessionToken(req), {
      deviceId: identityRes.identity.deviceId,
    });
    const renewed =
      presented && isVerifySessionNearExpiry(presented)
        ? createVerifySessionToken({
            deviceId: identityRes.identity.deviceId,
            ipHash: await hashClientIp(ip),
          })
        : null;

    const res = NextResponse.json(
      {
        ...serializePublicDeviceIdentity(identityRes.identity),
        invalidatedDevSession: Boolean(identityRes.invalidatedDevSession),
        verifySessionToken: renewed?.token,
        verifySessionExpiresAt: renewed?.expiresAt,
      },
      { headers: { 'Cache-Control': 'no-store, max-age=0' } }
    );

    attachResolvedDeviceCookie(res, identityRes.identity);
    return res;
  } catch (error) {
    console.error('GET /api/device/session error:', error);
    const status = error instanceof PersistenceConfigError ? error.status : 500;
    return NextResponse.json(
      {
        error:
          error instanceof PersistenceConfigError
            ? error.message
            : 'Failed to resolve device session.',
      },
      { status }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    const rateLimited = enforceWriteRateLimit(`device-session-post:${ip}`, 20, 60_000);
    if (rateLimited) return rateLimited;

    const parsed = await parseWriteBody({ req, maxBytes: 4096, ip });
    if (!parsed.ok) return parsed.response;

    const schemaCheck = DeviceSessionPostSchema.safeParse(parsed.data);
    if (!schemaCheck.success) {
      return zodErrorTo422Response(schemaCheck.error, 'username');
    }

    if (schemaCheck.data.username) {
      const usernameGate = moderateText({
        field: 'username',
        value: schemaCheck.data.username,
      });
      if (!usernameGate.ok) {
        return buildModeration422Response(usernameGate);
      }
    }

    // Optional Turnstile exchange: a verified token unlocks the durable, device-bound
    // credential that every posting endpoint accepts instead of a fresh challenge.
    const turnstileToken =
      typeof schemaCheck.data.turnstileToken === 'string'
        ? schemaCheck.data.turnstileToken.trim()
        : '';
    if (turnstileToken) {
      const turnstileCheck = await verifyTurnstileToken(turnstileToken, ip);
      if (!turnstileCheck.ok) {
        return NextResponse.json(
          { error: turnstileCheck.error, turnstileRequired: true },
          { status: turnstileCheck.status }
        );
      }
    }

    let candidateUsername =
      typeof schemaCheck.data.username === 'string' ? schemaCheck.data.username : null;

    // Handle restore (opt-in, behind HANDLE_RESTORE_ENABLED): typing the public handle
    // carries that identity here. The handle is printed on reports, so it is a bearer
    // code — a fresh human verification is still required before it is claimed.
    const restoreHandle =
      typeof schemaCheck.data.restoreHandle === 'string'
        ? normalizeHandle(schemaCheck.data.restoreHandle)
        : '';
    if (restoreHandle) {
      if (isTurnstileEnabled() && !turnstileToken) {
        return NextResponse.json(
          {
            error: 'Human verification is required before restoring a handle.',
            turnstileRequired: true,
          },
          { status: 403 }
        );
      }
      const decision = evaluateHandleRestore({
        rawHandle: restoreHandle,
        isRestoreEnabled: isHandleRestoreEnabled(),
        ownerDeviceIds: await findHandleOwnerDeviceIds(restoreHandle),
      });
      if (!decision.ok) {
        const status = decision.reason === 'restore_disabled' ? 403 : 422;
        return NextResponse.json(
          { error: decision.reason, handleRestore: decision.reason },
          { status }
        );
      }
      candidateUsername = decision.handle;
    }

    const identityRes = await resolveIdentityForRequest({
      req,
      ip,
      clientId: parsed.data.deviceId || parsed.data.clientId,
      candidateUsername,
    });
    if (!identityRes.ok) return identityRes.response;

    const verifySession =
      turnstileToken || !isTurnstileEnabled()
        ? createVerifySessionToken({
            deviceId: identityRes.identity.deviceId,
            ipHash: await hashClientIp(ip),
          })
        : null;

    const res = NextResponse.json({
      ...serializePublicDeviceIdentity(identityRes.identity),
      invalidatedDevSession: Boolean(identityRes.invalidatedDevSession),
      verifySessionToken: verifySession?.token,
      verifySessionExpiresAt: verifySession?.expiresAt,
    });

    attachResolvedDeviceCookie(res, identityRes.identity);
    return res;
  } catch (error) {
    console.error('POST /api/device/session error:', error);
    const status = error instanceof PersistenceConfigError ? error.status : 500;
    return NextResponse.json(
      {
        error:
          error instanceof PersistenceConfigError
            ? error.message
            : 'Failed to update device session.',
      },
      { status }
    );
  }
}
