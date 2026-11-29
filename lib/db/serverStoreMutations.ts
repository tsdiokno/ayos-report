import { FixProofRecord, ReportRecord } from '../types';
import { normalizeReportRecord } from './migrations';
import { isDummyReportId, isProductionModeRuntime } from '../demoConfig';
import {
  insertSupabaseReport,
  isSupabaseConfigured,
  recordSupabaseFix,
  toggleSupabaseVerification,
} from './supabaseStore';
import { generateUniqueCanonicalId, isCanonicalReportId } from '../reportId';
import { assertHostedPersistenceReady } from './supabaseMappers';
import { loadStateFromDisk, persistStateToDisk, withDbLock } from './serverLocalIo';
import {
  buildAuthoritativeReportRecord,
  computeDerivedVerificationCount,
  computeFixResolutionPatch,
  isActiveReportRecord,
  isNormalizedReportInvalidForProd,
  isVerificationLockedByQuorum,
  normalizeMutationReportAndClient,
  prepareFixProofCandidate,
  rejectIfRawDemoReportInProd,
  resolveInitialVerifierId,
} from './storeLogic';

export { resolveOrRegisterServerDeviceIdentity } from './serverDeviceMutations';

export type InsertReportResult =
  | { ok: true; report: ReportRecord }
  | { ok: false; status: 400 | 409; error: string };

/**
 * Inserts a new report while strictly enforcing server-authoritative fields
 * (prevents CWE-915 Mass Assignment of fake upvote counts, resolved statuses, or overwrites).
 */
export async function insertServerReport(
  rawInput: unknown,
  verifiedAuth?: { deviceId?: string; lockedUsername?: string | null }
): Promise<InsertReportResult> {
  if (isSupabaseConfigured()) {
    return insertSupabaseReport(rawInput, verifiedAuth);
  }
  assertHostedPersistenceReady();

  return withDbLock(async () => {
    const isProd = isProductionModeRuntime();
    const state = await loadStateFromDisk();
    const precheck = rejectIfRawDemoReportInProd(rawInput, isProd);
    if (!precheck.ok) return precheck;

    const existingIds = new Set(Object.keys(state.reports));
    const requestedCanonicalId =
      isCanonicalReportId(precheck.incomingId) &&
      !existingIds.has(precheck.incomingId) &&
      (!isProd || !isDummyReportId(precheck.incomingId))
        ? precheck.incomingId
        : generateUniqueCanonicalId(
            (candidate) =>
              existingIds.has(candidate) || (isProd && isDummyReportId(candidate))
          );

    const normalized = normalizeReportRecord(
      { ...precheck.rawObj, id: requestedCanonicalId },
      { takenIds: existingIds }
    );
    if (!normalized) {
      return { ok: false, status: 400, error: 'Invalid report payload.' };
    }
    if (isNormalizedReportInvalidForProd(normalized, isProd)) {
      return {
        ok: false,
        status: 400,
        error: 'Demo report payloads are not accepted in production.',
      };
    }

    const now = new Date().toISOString();
    const record = buildAuthoritativeReportRecord(normalized, {
      id: normalized.id,
      now,
      isProd,
      verifiedAuth,
    });

    state.reports[record.id] = record;
    state.updatedAt = now;

    const verifierId = resolveInitialVerifierId(precheck.rawObj, verifiedAuth);
    if (verifierId) {
      state.verificationsByReport[record.id] = [verifierId];
    }

    await persistStateToDisk(state);
    return { ok: true, report: record };
  });
}

export async function toggleServerVerification(params: {
  reportId: string;
  clientId: string;
  verified?: boolean;
}): Promise<ReportRecord | null> {
  const parsed = normalizeMutationReportAndClient(params.reportId, params.clientId);
  if (!parsed) return null;

  if (isSupabaseConfigured()) {
    return toggleSupabaseVerification({ ...params, reportId: parsed.canonicalId });
  }
  assertHostedPersistenceReady();

  return withDbLock(async () => {
    const state = await loadStateFromDisk();
    const report = state.reports[parsed.canonicalId];
    if (!isActiveReportRecord(report, parsed.isProd)) return null;

    const actualProofsCount = Object.values(state.fixProofs).filter(
      (p) => !p.archivedAt && p.reportId === parsed.canonicalId
    ).length;
    if (isVerificationLockedByQuorum(report, actualProofsCount)) {
      return report;
    }

    const voters = state.verificationsByReport[parsed.canonicalId] || [];
    const currentlyVerified = voters.includes(parsed.clientId);
    const nextVerified =
      typeof params.verified === 'boolean' ? params.verified : !currentlyVerified;

    if (nextVerified !== currentlyVerified) {
      const nextVoters = nextVerified
        ? [...voters, parsed.clientId]
        : voters.filter((v) => v !== parsed.clientId);
      state.verificationsByReport[parsed.canonicalId] = nextVoters;
      report.verificationsCount = computeDerivedVerificationCount(nextVoters.length);

      const now = new Date().toISOString();
      report.updatedAt = now;
      state.updatedAt = now;
      await persistStateToDisk(state);
    }

    return report;
  });
}

export async function recordServerFix(params: {
  reportId: string;
  clientId: string;
  hasPhoto: boolean;
  photoDataUrl?: string;
  imageBytes?: number;
  notes?: string;
  contributorAlias?: string;
  lockedUsername?: string | null;
  proofId?: string;
}): Promise<{ report: ReportRecord; proof: FixProofRecord | null } | null> {
  const parsed = normalizeMutationReportAndClient(params.reportId, params.clientId);
  if (!parsed) return null;

  if (isSupabaseConfigured()) {
    return recordSupabaseFix({ ...params, reportId: parsed.canonicalId });
  }
  assertHostedPersistenceReady();

  return withDbLock(async () => {
    const state = await loadStateFromDisk();
    const report = state.reports[parsed.canonicalId];
    if (!isActiveReportRecord(report, parsed.isProd)) return null;

    const now = new Date().toISOString();
    let createdProof: FixProofRecord | null = null;

    if (params.hasPhoto) {
      const candidate = prepareFixProofCandidate({
        reportId: parsed.canonicalId,
        photoDataUrl: params.photoDataUrl,
        imageBytes: params.imageBytes,
        notes: params.notes,
        contributorAlias: params.contributorAlias,
        lockedUsername: params.lockedUsername,
        proofId: params.proofId,
        now,
        isProd: parsed.isProd,
      });
      if (!candidate.valid) return null;

      if (candidate.proof) {
        if (state.fixProofs[candidate.proof.id]) {
          return { report, proof: null };
        }
        state.fixProofs[candidate.proof.id] = candidate.proof;
        report.fixPhotosCount = (report.fixPhotosCount || 0) + 1;
        createdProof = candidate.proof;
      }
    } else {
      const voters = state.fixVotesByReport[parsed.canonicalId] || [];
      if (!voters.includes(parsed.clientId)) {
        state.fixVotesByReport[parsed.canonicalId] = [...voters, parsed.clientId];
        report.fixVotesCount = (report.fixVotesCount || 0) + 1;
      }
    }

    const resolution = computeFixResolutionPatch({
      verificationsCount: report.verificationsCount || 1,
      fixVotesCount: report.fixVotesCount || 0,
      fixPhotosCount: report.fixPhotosCount || 0,
      existingResolvedAt: report.resolvedAt,
      now,
    });
    if (resolution.isLikelyFixed) {
      report.status = 'resolved';
      report.resolvedAt = resolution.resolvedAt;
    }

    report.updatedAt = now;
    state.updatedAt = now;
    await persistStateToDisk(state);

    return { report, proof: createdProof };
  });
}
