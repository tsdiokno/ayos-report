import { NextRequest, NextResponse } from 'next/server';
import { getClientIp } from '@/lib/serverSecurity';
import { PersistenceConfigError } from '@/lib/db/serverStore';
import { isValidAccountPublicJwk } from '@/lib/accountKeyCanonical';
import { isLegacyMigrationOpen, pepperLegacyAliasHash } from '@/lib/legacyMigration';
import {
  completeLegacyMigration,
  findLegacyAliasOwners,
} from '@/lib/db/legacyMigrationStore';
import { zodErrorTo422Response } from '@/lib/moderation/serverResponse';
import { LegacyIdentityMigrationPostSchema } from '@/lib/moderation/schemas';
import { enforceVerifySession } from '@/lib/api/verifySessionGate';
import {
  enforceWriteRateLimit,
  parseWriteBody,
  resolveIdentityForRequest,
  serializePublicDeviceIdentity,
} from '@/lib/api/writeGuard';

export const dynamic = 'force-dynamic';

const NO_STORE_HEADERS = { 'Cache-Control': 'no-store, max-age=0' };
const CLIENT_HASH_RE = /^[A-Za-z0-9_-]{40,128}$/;

/**
 * Temporary legacy-handle migration bridge (removed after `LEGACY_MIGRATION_SUNSET_AT`).
 *
 * Accepts the client-computed SHA-256 of the old handle and the new recovery public key,
 * matches the peppered `legacy_alias_hash`, attaches the recovery key to the owning account,
 * links the calling device, and nulls the hash so the handle can only be migrated once.
 * Same-device migration (silent upgrade) needs no human verification; a cross-device claim
 * requires the durable verify session, which also throttles handle enumeration.
 */
export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    if (!isLegacyMigrationOpen()) {
      return NextResponse.json(
        { ok: false, error: 'migration_closed' },
        { status: 403, headers: NO_STORE_HEADERS }
      );
    }

    const limited = enforceWriteRateLimit(
      `device-migrate-identity:${ip}`,
      15,
      60_000,
      'Too many migration attempts. Please wait a moment.'
    );
    if (limited) return limited;

    const parsed = await parseWriteBody({ req, maxBytes: 4096, ip, verifyTurnstile: false });
    if (!parsed.ok) return parsed.response;

    const schemaCheck = LegacyIdentityMigrationPostSchema.safeParse(parsed.data);
    if (!schemaCheck.success) return zodErrorTo422Response(schemaCheck.error);

    if (!isValidAccountPublicJwk(schemaCheck.data.recoveryPublicKeyJwk)) {
      return NextResponse.json(
        { ok: false, error: 'Invalid recovery public key.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }
    if (!CLIENT_HASH_RE.test(schemaCheck.data.legacyAliasHash)) {
      return NextResponse.json(
        { ok: false, error: 'Invalid legacy alias proof.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const identityRes = await resolveIdentityForRequest({ req, ip });
    if (!identityRes.ok) return identityRes.response;

    const storedHash = pepperLegacyAliasHash(schemaCheck.data.legacyAliasHash);
    const owners = await findLegacyAliasOwners(storedHash);
    if (owners.length === 0) {
      return NextResponse.json(
        { ok: false, error: 'legacy_handle_not_found' },
        { status: 422, headers: NO_STORE_HEADERS }
      );
    }
    if (owners.length > 1) {
      return NextResponse.json(
        { ok: false, error: 'ambiguous_handle' },
        { status: 422, headers: NO_STORE_HEADERS }
      );
    }

    const owningDeviceId = owners[0];
    const sameDevice = owningDeviceId === identityRes.identity.deviceId;

    if (!sameDevice) {
      const verifyBlock = enforceVerifySession({
        req,
        body: parsed.data,
        deviceId: identityRes.identity.deviceId,
      });
      if (verifyBlock) return verifyBlock;
    }

    const result = await completeLegacyMigration({
      deviceId: identityRes.identity.deviceId,
      owningDeviceId,
      recoveryPublicKeyJwk: schemaCheck.data.recoveryPublicKeyJwk,
      storedHash,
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
    console.error('POST /api/device/migrate-identity error:', error);
    const status = error instanceof PersistenceConfigError ? error.status : 500;
    return NextResponse.json(
      {
        error:
          error instanceof PersistenceConfigError
            ? error.message
            : 'Failed to migrate legacy identity.',
      },
      { status }
    );
  }
}
