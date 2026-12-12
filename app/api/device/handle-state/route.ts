import { NextRequest, NextResponse } from 'next/server';
import { getClientIp } from '@/lib/serverSecurity';
import { normalizeHandle } from '@/lib/pseudonymHandle';
import {
  coerceHandleStateSnapshot,
  emptyHandleStateSnapshot,
  HandleStatePushSchema,
} from '@/lib/handleState';
import {
  PersistenceConfigError,
  readServerHandleState,
  writeServerHandleState,
} from '@/lib/db/serverStore';
import {
  enforceWriteRateLimit,
  parseWriteBody,
  resolveIdentityForRequest,
} from '@/lib/api/writeGuard';
import { enforceVerifySession } from '@/lib/api/verifySessionGate';

export const dynamic = 'force-dynamic';

/** Upper bound on a pushed snapshot body (presets + activity are a few KB in practice). */
const HANDLE_STATE_MAX_BODY_BYTES = 64 * 1024;

const NO_STORE_HEADERS = { 'Cache-Control': 'no-store, max-age=0' };

function persistenceErrorResponse(error: unknown, fallback: string): NextResponse {
  const status = error instanceof PersistenceConfigError ? error.status : 500;
  return NextResponse.json(
    {
      error: error instanceof PersistenceConfigError ? error.message : fallback,
    },
    { status }
  );
}

function handleStateFromRecord(record: NonNullable<Awaited<ReturnType<typeof readServerHandleState>>>) {
  return coerceHandleStateSnapshot({
    filterPresets: record.filterPresets,
    activityEvents: record.activityEvents,
    verifiedReportIds: record.verifiedReportIds,
    fixedVoteReportIds: record.fixedVoteReportIds,
    savedReportIds: record.savedReportIds,
    authoredReportIds: record.authoredReportIds,
    authoredProofIds: record.authoredProofIds,
    updatedAt: record.updatedAt,
  });
}

/**
 * Pulls the session snapshot (presets, activity, interaction ids) for this device's handle.
 * A restored device calls this after claiming its handle.
 */
export async function GET(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    const limited = enforceWriteRateLimit(
      `handle-state-get:${ip}`,
      60,
      60_000,
      'Too many session restores. Please wait a moment.'
    );
    if (limited) return limited;

    const identityRes = await resolveIdentityForRequest({ req, ip });
    if (!identityRes.ok) return identityRes.response;

    const verifyBlock = enforceVerifySession({ req, deviceId: identityRes.identity.deviceId });
    if (verifyBlock) return verifyBlock;

    const handle = normalizeHandle(identityRes.identity.username);
    if (!handle) {
      return NextResponse.json(
        { ok: false, error: 'This device has no handle yet.' },
        { status: 409, headers: NO_STORE_HEADERS }
      );
    }

    const record = await readServerHandleState(handle);
    return NextResponse.json(
      { ok: true, handle, state: record ? handleStateFromRecord(record) : emptyHandleStateSnapshot() },
      { headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    console.error('GET /api/device/handle-state error:', error);
    return persistenceErrorResponse(error, 'Failed to load session state.');
  }
}

/**
 * Replaces the server copy with this device's current state, so local deletions stick.
 * Merging happens on pull only, which keeps a restore additive and non-destructive.
 */
export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    const limited = enforceWriteRateLimit(
      `handle-state-post:${ip}`,
      120,
      60_000,
      'Too many session updates. Please wait a moment.'
    );
    if (limited) return limited;

    const parsed = await parseWriteBody({
      req,
      maxBytes: HANDLE_STATE_MAX_BODY_BYTES,
      ip,
      verifyTurnstile: false,
    });
    if (!parsed.ok) return parsed.response;

    const identityRes = await resolveIdentityForRequest({ req, ip });
    if (!identityRes.ok) return identityRes.response;

    const verifyBlock = enforceVerifySession({
      req,
      body: parsed.data,
      deviceId: identityRes.identity.deviceId,
    });
    if (verifyBlock) return verifyBlock;

    const handle = normalizeHandle(identityRes.identity.username);
    if (!handle) {
      return NextResponse.json(
        { ok: false, error: 'This device has no handle yet.' },
        { status: 409, headers: NO_STORE_HEADERS }
      );
    }

    const bodyCheck = HandleStatePushSchema.safeParse(parsed.data);
    if (!bodyCheck.success) {
      return NextResponse.json(
        { ok: false, error: 'Session state is malformed or too large.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const existing = await readServerHandleState(handle);
    const snapshot = coerceHandleStateSnapshot({
      filterPresets: bodyCheck.data.filterPresets ?? existing?.filterPresets ?? [],
      activityEvents: bodyCheck.data.activityEvents ?? existing?.activityEvents ?? [],
      verifiedReportIds: bodyCheck.data.verifiedReportIds ?? existing?.verifiedReportIds ?? [],
      fixedVoteReportIds: bodyCheck.data.fixedVoteReportIds ?? existing?.fixedVoteReportIds ?? [],
      savedReportIds: bodyCheck.data.savedReportIds ?? existing?.savedReportIds ?? [],
      authoredReportIds: bodyCheck.data.authoredReportIds ?? existing?.authoredReportIds ?? [],
      authoredProofIds: bodyCheck.data.authoredProofIds ?? existing?.authoredProofIds ?? [],
      updatedAt: new Date().toISOString(),
    });

    const saved = await writeServerHandleState({
      handle,
      handleNormalized: handle,
      deviceId: identityRes.identity.deviceId,
      restoreCount: existing?.restoreCount || 0,
      ...snapshot,
    });

    return NextResponse.json(
      { ok: true, handle, restoreCount: saved.restoreCount, updatedAt: saved.updatedAt },
      { headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    console.error('POST /api/device/handle-state error:', error);
    return persistenceErrorResponse(error, 'Failed to save session state.');
  }
}
