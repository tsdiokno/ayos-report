import { NextRequest, NextResponse } from 'next/server';
import { getClientIp, isHandleRestoreEnabled } from '@/lib/serverSecurity';
import { PersistenceConfigError, restoreAccountForDevice } from '@/lib/db/serverStore';
import { verifyAccountAuth } from '@/lib/api/accountAuth';
import { zodErrorTo422Response } from '@/lib/moderation/serverResponse';
import { AccountRestorePostSchema } from '@/lib/moderation/schemas';
import {
  enforceWriteRateLimit,
  parseWriteBody,
  resolveIdentityForRequest,
} from '@/lib/api/writeGuard';

export const dynamic = 'force-dynamic';

const NO_STORE_HEADERS = { 'Cache-Control': 'no-store, max-age=0' };

/**
 * Restores an account onto this device: the client proves possession of the account private
 * key by signing the request, and the device is linked to the matching account. The account
 * is looked up by its public key, so no readable handle ever crosses the wire.
 */
export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    if (!isHandleRestoreEnabled()) {
      return NextResponse.json(
        { ok: false, error: 'restore_disabled' },
        { status: 403, headers: NO_STORE_HEADERS }
      );
    }
    const limited = enforceWriteRateLimit(
      `device-account-restore:${ip}`,
      20,
      60_000,
      'Too many restore attempts. Please wait a moment.'
    );
    if (limited) return limited;

    const parsed = await parseWriteBody({ req, maxBytes: 4096, ip, verifyTurnstile: false });
    if (!parsed.ok) return parsed.response;

    const schemaCheck = AccountRestorePostSchema.safeParse(parsed.data);
    if (!schemaCheck.success) return zodErrorTo422Response(schemaCheck.error);

    const verified = await verifyAccountAuth({
      method: req.method,
      path: req.nextUrl.pathname,
      publicKeyJwk: schemaCheck.data.publicKeyJwk,
      timestamp: schemaCheck.data.timestamp,
      nonce: schemaCheck.data.nonce,
      signature: schemaCheck.data.signature,
    });
    if (!verified.ok) {
      return NextResponse.json(
        { ok: false, error: verified.error },
        { status: verified.status, headers: NO_STORE_HEADERS }
      );
    }

    const identityRes = await resolveIdentityForRequest({ req, ip });
    if (!identityRes.ok) return identityRes.response;

    const restored = await restoreAccountForDevice({
      deviceId: identityRes.identity.deviceId,
      publicKeyJwk: verified.publicKeyJwk,
    });
    if (!restored) {
      return NextResponse.json(
        { ok: false, error: 'account_not_found' },
        { status: 422, headers: NO_STORE_HEADERS }
      );
    }

    return NextResponse.json(
      { ok: true, accountId: restored.accountId },
      { headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    console.error('POST /api/device/account/restore error:', error);
    const status = error instanceof PersistenceConfigError ? error.status : 500;
    return NextResponse.json(
      {
        error:
          error instanceof PersistenceConfigError
            ? error.message
            : 'Failed to restore device account.',
      },
      { status }
    );
  }
}
