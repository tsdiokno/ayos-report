// Shared pure validation, normalization, resolution, and device-identity rules across server stores.
import crypto from 'node:crypto';
import {
  DB_SCHEMA_VERSION,
  DeviceIdentityRecord,
  FixProofRecord,
  ReportRecord,
} from '../types';
import {
  isDummyImagePath,
  isDummyProofId,
  isDummyReportId,
  isProductionModeRuntime,
} from '../demoConfig';
import { buildHandleProbeSequence, deriveHandleCandidate } from '../pseudonymHandle';
import { normalizeReportIdInput } from '../reportId';
import { computeResolutionStatus } from '../resolutionLogic';
import {
  isValidSafeId,
  normalizeUsernameKey,
  sanitizeUsername,
  validateSafeUploadedImage,
} from '../security';
import { normalizeFixProofRecord } from './migrations';

export interface ResolveDeviceIdentityParams {
  deviceId: string;
  publicKeyJwk?: JsonWebKey | null;
  cryptographicallyVerified: boolean;
  candidateUsername?: string | null;
  cookieIdentity?: {
    deviceId: string;
    username: string | null;
    lockedAt: string | null;
  } | null;
  rejectedDevCookie?: boolean;
  checkNewDeviceRateLimit?: () => { allowed: boolean; retryAfterSeconds: number };
}

export type ResolveDeviceIdentityResult =
  | {
      ok: true;
      identity: DeviceIdentityRecord;
      isNewDevice: boolean;
      justLockedUsername: boolean;
      invalidatedDevSession?: boolean;
    }
  | {
      ok: false;
      status: number;
      error: string;
      retryAfterSeconds?: number;
    };

export interface DeviceResolutionContext {
  deviceId: string;
  isProd: boolean;
  now: string;
  candidate: string;
  cookieUser: string;
  invalidatedDevSession: boolean;
}

export function isActiveReportRecord(
  report: ReportRecord | null | undefined,
  isProd: boolean
): report is ReportRecord {
  return Boolean(
    report &&
      !report.archivedAt &&
      (!isProd ||
        (!report.isDemo &&
          !isDummyReportId(report.id) &&
          !isDummyImagePath(report.imageUrl)))
  );
}

export function isActiveFixProofRecord(
  proof: FixProofRecord | null | undefined,
  isProd: boolean,
  activeReportIds?: Set<string>
): proof is FixProofRecord {
  return Boolean(
    proof &&
      !proof.archivedAt &&
      (!activeReportIds || activeReportIds.has(proof.reportId)) &&
      (!isProd || (!proof.isDemo && !isDummyProofId(proof.id)))
  );
}

export function rejectIfRawDemoReportInProd(
  rawInput: unknown,
  isProd: boolean
):
  | { ok: true; rawObj: Record<string, unknown>; incomingId: string }
  | { ok: false; status: 400; error: string } {
  const rawObj =
    rawInput && typeof rawInput === 'object' && !Array.isArray(rawInput)
      ? (rawInput as Record<string, unknown>)
      : {};
  const incomingId = typeof rawObj.id === 'string' ? rawObj.id.trim() : '';

  if (
    isProd &&
    (isDummyReportId(incomingId) ||
      Boolean(rawObj.isDemo) ||
      isDummyImagePath(rawObj.imageUrl))
  ) {
    return {
      ok: false,
      status: 400,
      error: 'Demo report payloads are not accepted in production.',
    };
  }

  return { ok: true, rawObj, incomingId };
}

export function isNormalizedReportInvalidForProd(
  normalized: ReportRecord,
  isProd: boolean
): boolean {
  return Boolean(
    isProd &&
      (isDummyReportId(normalized.id) ||
        normalized.isDemo ||
        isDummyImagePath(normalized.imageUrl) ||
        !normalized.imageUrl)
  );
}

export function buildAuthoritativeReportRecord(
  normalized: ReportRecord,
  params: {
    id: string;
    now: string;
    isProd: boolean;
    verifiedAuth?: { deviceId?: string; lockedUsername?: string | null };
  }
): ReportRecord {
  const authoritativeAlias = params.verifiedAuth?.lockedUsername
    ? sanitizeUsername(params.verifiedAuth.lockedUsername) || normalized.anonymousAlias
    : normalized.anonymousAlias;

  return {
    ...normalized,
    id: params.id,
    anonymousAlias: authoritativeAlias,
    schemaVersion: DB_SCHEMA_VERSION,
    verificationsCount: 1,
    fixVotesCount: 0,
    fixPhotosCount: 0,
    status: 'reported',
    isDemo: !params.isProd,
    createdAt: params.now,
    updatedAt: params.now,
    archivedAt: null,
  };
}

export function resolveInitialVerifierId(
  rawObj: Record<string, unknown>,
  verifiedAuth?: { deviceId?: string; lockedUsername?: string | null }
): string {
  return (
    (verifiedAuth?.deviceId &&
      isValidSafeId(verifiedAuth.deviceId) &&
      verifiedAuth.deviceId) ||
    (isValidSafeId(rawObj.clientId) && rawObj.clientId.trim()) ||
    ''
  );
}

export function normalizeMutationReportAndClient(
  reportId: string,
  clientId: string
): { canonicalId: string; clientId: string; isProd: boolean } | null {
  const canonicalId = normalizeReportIdInput(reportId);
  if (!canonicalId || !isValidSafeId(clientId)) return null;
  const isProd = isProductionModeRuntime();
  if (isProd && isDummyReportId(canonicalId)) return null;
  return { canonicalId, clientId: clientId.trim(), isProd };
}

export function isVerificationLockedByQuorum(
  report: Pick<ReportRecord, 'verificationsCount' | 'fixVotesCount' | 'fixPhotosCount'>,
  actualProofsCount: number
): boolean {
  const { isLikelyFixed } = computeResolutionStatus({
    verificationsCount: report.verificationsCount || 0,
    fixVotesCount: report.fixVotesCount || 0,
    fixPhotosCount: Math.max(report.fixPhotosCount || 0, actualProofsCount),
  });
  return isLikelyFixed;
}

export function computeDerivedVerificationCount(
  verifierSetCount: number | null | undefined,
  fallbackCount = 1
): number {
  return Math.max(1, verifierSetCount ?? fallbackCount);
}

export function prepareFixProofCandidate(params: {
  reportId: string;
  photoDataUrl?: string;
  imageBytes?: number;
  notes?: string;
  contributorAlias?: string;
  lockedUsername?: string | null;
  proofId?: string;
  now: string;
  isProd: boolean;
}): { valid: false } | { valid: true; proof: FixProofRecord | null } {
  const safeImage = validateSafeUploadedImage(params.photoDataUrl);
  if (!safeImage || (params.isProd && isDummyImagePath(safeImage))) {
    return { valid: false };
  }

  const proofId = isValidSafeId(params.proofId)
    ? params.proofId.trim()
    : `proof-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

  if (params.isProd && isDummyProofId(proofId)) {
    return { valid: false };
  }

  const effectiveAlias =
    (params.lockedUsername && sanitizeUsername(params.lockedUsername)) ||
    params.contributorAlias;

  const proof = normalizeFixProofRecord(
    {
      id: proofId,
      reportId: params.reportId,
      imageUrl: safeImage,
      imageBytes: params.imageBytes,
      submittedAt: params.now,
      contributorAlias: effectiveAlias,
      notes: params.notes,
      isDemo: !params.isProd,
    },
    params.reportId
  );

  return { valid: true, proof };
}

export function computeFixResolutionPatch(params: {
  verificationsCount: number;
  fixVotesCount: number;
  fixPhotosCount: number;
  existingResolvedAt?: string | null;
  now: string;
}): { isLikelyFixed: boolean; resolvedAt?: string } {
  const { isLikelyFixed } = computeResolutionStatus({
    verificationsCount: params.verificationsCount || 1,
    fixVotesCount: params.fixVotesCount,
    fixPhotosCount: params.fixPhotosCount,
  });
  return {
    isLikelyFixed,
    resolvedAt: isLikelyFixed ? params.existingResolvedAt || params.now : undefined,
  };
}

export function prepareDeviceIdentityContext(
  params: ResolveDeviceIdentityParams
): { ok: false; status: 400; error: string } | { ok: true; ctx: DeviceResolutionContext } {
  if (!isValidSafeId(params.deviceId)) {
    return { ok: false, status: 400, error: 'Invalid device identifier.' };
  }
  const isProd = isProductionModeRuntime();
  return {
    ok: true,
    ctx: {
      deviceId: params.deviceId.trim(),
      isProd,
      now: new Date().toISOString(),
      candidate: params.candidateUsername ? sanitizeUsername(params.candidateUsername) : '',
      cookieUser: params.cookieIdentity?.username
        ? sanitizeUsername(params.cookieIdentity.username)
        : '',
      invalidatedDevSession: Boolean(isProd && params.rejectedDevCookie),
    },
  };
}

/**
 * First `word-nnnnnn` candidate for a device. Deterministic from the device key hash,
 * so the handle never depends on randomness or on when the device registered.
 */
export function deriveDeviceHandleCandidate(deviceId: string): string {
  const seed = crypto.createHash('sha256').update(`civicreporter.handle.v1|${deviceId}`).digest();
  return deriveHandleCandidate(new Uint8Array(seed));
}

/**
 * Resolves a collision-free handle using the deterministic carry sequence: the word and
 * the shape never change, only the numeric block steps forward. Never random, never a
 * suffix, so a handle stays dictatable and restorable.
 */
export async function resolveUniqueDeviceHandle(params: {
  deviceId: string;
  isHandleTaken: (handle: string) => boolean | Promise<boolean>;
}): Promise<string> {
  const probes = buildHandleProbeSequence(deriveDeviceHandleCandidate(params.deviceId));
  for (const probe of probes) {
    if (!(await params.isHandleTaken(probe))) return probe;
  }
  // 640k space per word with a 24-deep carry: unreachable in practice. Keeping the last
  // probe preserves the documented format instead of inventing a random suffix.
  return probes[probes.length - 1] || deriveDeviceHandleCandidate(params.deviceId);
}

export function resolveExistingDeviceIdentity(
  existing: DeviceIdentityRecord,
  params: ResolveDeviceIdentityParams,
  ctx: DeviceResolutionContext,
  fallbackHandle: string
):
  | { ok: false; status: 401 | 403; error: string }
  | {
      ok: true;
      needsUpdate: boolean;
      result: Extract<ResolveDeviceIdentityResult, { ok: true }>;
    } {
  if (existing.publicKeyJwk?.x && existing.publicKeyJwk?.y) {
    if (
      params.publicKeyJwk &&
      (params.publicKeyJwk.x !== existing.publicKeyJwk.x ||
        params.publicKeyJwk.y !== existing.publicKeyJwk.y)
    ) {
      return { ok: false, status: 403, error: 'Device public key mismatch.' };
    }
    if (!params.cryptographicallyVerified && params.cookieIdentity?.deviceId !== ctx.deviceId) {
      return {
        ok: false,
        status: 401,
        error: 'Device cryptographic verification required.',
      };
    }
  } else if (
    ctx.isProd &&
    !params.cryptographicallyVerified &&
    params.cookieIdentity?.deviceId !== ctx.deviceId
  ) {
    return {
      ok: false,
      status: 401,
      error: 'Device cryptographic verification required.',
    };
  }

  let nextUser = existing.username ? sanitizeUsername(existing.username) || null : null;
  let nextLockedAt = existing.lockedAt || null;
  let justLockedUsername = false;

  if (!nextUser) {
    // A device registered before handles existed adopts its derived handle now, so the
    // identity is never nameless and every write route can stop rejecting on null.
    const incomingUser = ctx.cookieUser || ctx.candidate || fallbackHandle;
    if (incomingUser) {
      nextUser = incomingUser;
      nextLockedAt = (ctx.cookieUser && params.cookieIdentity?.lockedAt) || ctx.now;
      justLockedUsername = true;
    }
  }

  const nextPubKey = existing.publicKeyJwk || params.publicKeyJwk || null;
  const needsUpdate =
    justLockedUsername || (!existing.publicKeyJwk && Boolean(params.publicKeyJwk));

  const identity: DeviceIdentityRecord = {
    deviceId: ctx.deviceId,
    publicKeyJwk: nextPubKey,
    username: nextUser,
    usernameNormalized: nextUser ? normalizeUsernameKey(nextUser) : null,
    lockedAt: nextLockedAt,
    isDemo: existing.isDemo ?? !ctx.isProd,
    createdAt: existing.createdAt || ctx.now,
    updatedAt: needsUpdate ? ctx.now : existing.updatedAt || ctx.now,
  };

  return {
    ok: true,
    needsUpdate,
    result: {
      ok: true,
      isNewDevice: false,
      justLockedUsername,
      invalidatedDevSession: ctx.invalidatedDevSession,
      identity,
    },
  };
}

export function prepareNewDeviceIdentity(
  params: ResolveDeviceIdentityParams,
  ctx: DeviceResolutionContext,
  fallbackHandle: string
):
  | { ok: false; status: 429; error: string; retryAfterSeconds: number }
  | { ok: true; result: Extract<ResolveDeviceIdentityResult, { ok: true }> } {
  if (params.checkNewDeviceRateLimit && !ctx.invalidatedDevSession) {
    const limit = params.checkNewDeviceRateLimit();
    if (!limit.allowed) {
      return {
        ok: false,
        status: 429,
        error:
          'Too many new device sessions from this network. Please wait before trying again.',
        retryAfterSeconds: limit.retryAfterSeconds,
      };
    }
  }

  const effectiveUser =
    (ctx.invalidatedDevSession ? ctx.candidate : ctx.cookieUser || ctx.candidate) ||
    fallbackHandle ||
    null;
  const effectiveLockedAt = effectiveUser
    ? (!ctx.invalidatedDevSession && ctx.cookieUser && params.cookieIdentity?.lockedAt) || ctx.now
    : null;

  return {
    ok: true,
    result: {
      ok: true,
      isNewDevice: true,
      justLockedUsername: Boolean(effectiveUser),
      invalidatedDevSession: ctx.invalidatedDevSession,
      identity: {
        deviceId: ctx.deviceId,
        publicKeyJwk: params.publicKeyJwk || null,
        username: effectiveUser,
        usernameNormalized: effectiveUser ? normalizeUsernameKey(effectiveUser) : null,
        lockedAt: effectiveLockedAt,
        isDemo: !ctx.isProd,
        createdAt: ctx.now,
        updatedAt: ctx.now,
      },
    },
  };
}
