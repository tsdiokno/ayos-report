import { NextRequest, NextResponse } from 'next/server';
import { getClientIp } from '@/lib/serverSecurity';
import { PersistenceConfigError, registerAccountForDevice } from '@/lib/db/serverStore';
import { isValidAccountPublicJwk } from '@/lib/accountKeyCanonical';
import { zodErrorTo422Response } from '@/lib/moderation/serverResponse';
import { AccountRegisterPostSchema } from '@/lib/moderation/schemas';
import {
  enforceWriteRateLimit,
  parseWriteBody,
  resolveIdentityForRequest,
  serializePublicDeviceIdentity,
} from '@/lib/api/writeGuard';

export const dynamic = 'force-dynamic';

const NO_STORE_HEADERS = { 'Cache-Control': 'no-store, max-age=0' };

/**
 * Registers this device's recovery-phrase-derived account public key and links the device
 * to the resulting account. Idempotent: the same key always resolves to the same account.
 * No readable alias is sent or stored.
 */
export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    const limited = enforceWriteRateLimit(
      `device-account-post:${ip}`,
      30,
      60_000,
      'Too many account requests. Please wait a moment.'
    );
    if (limited) return limited;

    const parsed = await parseWriteBody({ req, maxBytes: 4096, ip, verifyTurnstile: false });
    if (!parsed.ok) return parsed.response;

    const schemaCheck = AccountRegisterPostSchema.safeParse(parsed.data);
    if (!schemaCheck.success) return zodErrorTo422Response(schemaCheck.error);
    if (!isValidAccountPublicJwk(schemaCheck.data.publicKeyJwk)) {
      return NextResponse.json(
        { ok: false, error: 'Invalid account public key.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const identityRes = await resolveIdentityForRequest({ req, ip });
    if (!identityRes.ok) return identityRes.response;

    const result = await registerAccountForDevice({
      deviceId: identityRes.identity.deviceId,
      publicKeyJwk: schemaCheck.data.publicKeyJwk,
    });
    if (!result.ok) {
      return NextResponse.json(
        { ok: false, error: result.error },
        { status: result.status, headers: NO_STORE_HEADERS }
      );
    }

    return NextResponse.json(
      {
        ok: true,
        accountId: result.accountId,
        deviceIdentity: serializePublicDeviceIdentity({
          deviceId: identityRes.identity.deviceId,
          accountId: result.accountId,
        }),
      },
      { headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    console.error('POST /api/device/account error:', error);
    const status = error instanceof PersistenceConfigError ? error.status : 500;
    return NextResponse.json(
      {
        error:
          error instanceof PersistenceConfigError
            ? error.message
            : 'Failed to register device account.',
      },
      { status }
    );
  }
}
