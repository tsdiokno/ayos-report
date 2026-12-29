// Shared pure validation, normalization, resolution, and device-identity rules across server stores.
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
import { normalizeReportIdInput } from '../reportId';
import { PRIVATE_AUTHOR_LABEL } from '../reportAuthorPrivacy';
import { isValidSafeId, sanitizeText, validateSafeUploadedImage } from '../security';
import { normalizeFixProofRecord } from './migrations';

export interface ResolveDeviceIdentityParams {
  deviceId: string;
  publicKeyJwk?: JsonWebKey | null;
  cryptographicallyVerified: boolean;
  cookieIdentity?: {
    deviceId: string;
  } | null;
  rejectedDevCookie?: boolean;
  checkNewDeviceRateLimit?: () => { allowed: boolean; retryAfterSeconds: number };
}

export type ResolveDeviceIdentityResult =
  | {
      ok: true;
      identity: DeviceIdentityRecord;
      isNewDevice: boolean;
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
    verifiedAuth?: { deviceId?: string; accountId?: string | null };
  }
): ReportRecord {
  // Stored aliases are opaque: the account id when the submitter has one, otherwise the
  // neutral label. A readable handle is never trusted from the client or stored here.
  const authoritativeAlias = params.verifiedAuth?.accountId
    ? sanitizeText(params.verifiedAuth.accountId, 60) || PRIVATE_AUTHOR_LABEL
    : PRIVATE_AUTHOR_LABEL;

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
  verifiedAuth?: { deviceId?: string }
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

export function computeDerivedVerificationCount(
  verifierSetCount: number | null | undefined,
  fallbackCount = 1
): number {
  return Math.max(1, verifierSetCount ?? fallbackCount);
}

export interface RecordServerFixParams {
  reportId: string;
  clientId: string;
  hasPhoto: boolean;
  photoDataUrl?: string;
  imageBytes?: number;
  photoMeta?: import('../types').FixPhotoMeta | null;
  fixLocation?: import('../types').FixLocationInput | null;
  contributorAlias?: string;
  accountId?: string | null;
  proofId?: string;
}

export function prepareFixProofFromRequest(
  params: RecordServerFixParams,
  ctx: { reportId: string; isProd: boolean; now: string }
) {
  return prepareFixProofCandidate({
    reportId: ctx.reportId,
    photoDataUrl: params.photoDataUrl,
    imageBytes: params.imageBytes,
    accountId: params.accountId,
    proofId: params.proofId,
    now: ctx.now,
    isProd: ctx.isProd,
  });
}

function prepareFixProofCandidate(params: {
  reportId: string;
  photoDataUrl?: string;
  imageBytes?: number;
  accountId?: string | null;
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

  const effectiveAlias = params.accountId
    ? sanitizeText(params.accountId, 60) || PRIVATE_AUTHOR_LABEL
    : PRIVATE_AUTHOR_LABEL;

  const proof = normalizeFixProofRecord(
    {
      id: proofId,
      reportId: params.reportId,
      imageUrl: safeImage,
      imageBytes: params.imageBytes,
      submittedAt: params.now,
      contributorAlias: effectiveAlias,
      isDemo: !params.isProd,
    },
    params.reportId
  );

  return { valid: true, proof };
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
      invalidatedDevSession: Boolean(isProd && params.rejectedDevCookie),
    },
  };
}

export function resolveExistingDeviceIdentity(
  existing: DeviceIdentityRecord,
  params: ResolveDeviceIdentityParams,
  ctx: DeviceResolutionContext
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

  const nextPubKey = existing.publicKeyJwk || params.publicKeyJwk || null;
  const needsUpdate = !existing.publicKeyJwk && Boolean(params.publicKeyJwk);

  const identity: DeviceIdentityRecord = {
    deviceId: ctx.deviceId,
    publicKeyJwk: nextPubKey,
    accountId: existing.accountId ?? null,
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
      invalidatedDevSession: ctx.invalidatedDevSession,
      identity,
    },
  };
}

export function prepareNewDeviceIdentity(
  params: ResolveDeviceIdentityParams,
  ctx: DeviceResolutionContext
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

  return {
    ok: true,
    result: {
      ok: true,
      isNewDevice: true,
      invalidatedDevSession: ctx.invalidatedDevSession,
      identity: {
        deviceId: ctx.deviceId,
        publicKeyJwk: params.publicKeyJwk || null,
        accountId: null,
        isDemo: !ctx.isProd,
        createdAt: ctx.now,
        updatedAt: ctx.now,
      },
    },
  };
}
