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
  isActiveReportRecord,
  isNormalizedReportInvalidForProd,
  normalizeMutationReportAndClient,
  prepareFixProofFromRequest,
  rejectIfRawDemoReportInProd,
  resolveInitialVerifierId,
  type RecordServerFixParams,
} from './storeLogic';
import {
  assessFixEvidence,
  computeFixResolution,
  isFixEvidenceUpgrade,
} from '../fixEvidence';
import {
  backfillLocalEvidenceRows,
  buildNextFixEvidenceRecord,
} from '../serverFixLedger';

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
  /** Salted network-prefix hash for follow-up scoring; never a raw IP. */
  ipPrefixHash?: string;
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

    if (report.status === 'resolved') {
      return report;
    }

    const voters = state.verificationsByReport[parsed.canonicalId] || [];
    const currentlyVerified = voters.includes(parsed.clientId);
    const nextVerified =
      typeof params.verified === 'boolean' ? params.verified : !currentlyVerified;

    if (nextVerified !== currentlyVerified) {
      const now = new Date().toISOString();
      const nextVoters = nextVerified
        ? [...voters, parsed.clientId]
        : voters.filter((v) => v !== parsed.clientId);
      state.verificationsByReport[parsed.canonicalId] = nextVoters;

      const priorEvents = state.verificationEventsByReport?.[parsed.canonicalId] || [];
      const withoutVoter = priorEvents.filter((entry) => entry.clientId !== parsed.clientId);
      if (!state.verificationEventsByReport) state.verificationEventsByReport = {};
      state.verificationEventsByReport[parsed.canonicalId] = nextVerified
        ? [
            ...withoutVoter,
            {
              clientId: parsed.clientId,
              createdAt: now,
              ...(params.ipPrefixHash ? { ipPrefixHash: params.ipPrefixHash } : {}),
            },
          ]
        : withoutVoter;

      report.verificationsCount = computeDerivedVerificationCount(nextVoters.length);
      report.updatedAt = now;
      state.updatedAt = now;
      await persistStateToDisk(state);
    }

    return report;
  });
}

export async function recordServerFix(
  params: RecordServerFixParams
): Promise<{ report: ReportRecord; proof: FixProofRecord | null } | null> {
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

    const assessment = assessFixEvidence({
      report,
      kind: params.hasPhoto ? 'photo' : 'vote',
      photoMeta: params.photoMeta,
      fixLocation: params.fixLocation,
    });

    const evidenceRows = backfillLocalEvidenceRows(state, parsed.canonicalId);
    if (!state.fixEvidenceByReport) state.fixEvidenceByReport = {};
    state.fixEvidenceByReport[parsed.canonicalId] = evidenceRows;
    const existingRow = evidenceRows[parsed.clientId] || null;

    // Equal or lower evidence is a silent no-op (upgrades only).
    if (
      existingRow &&
      !isFixEvidenceUpgrade(existingRow.weightPoints, assessment.weightPoints)
    ) {
      return { report, proof: null };
    }

    if (params.hasPhoto) {
      const candidate = prepareFixProofFromRequest(params, {
        reportId: parsed.canonicalId,
        isProd: parsed.isProd,
        now,
      });
      if (!candidate.valid) return null;

      if (candidate.proof) {
        if (state.fixProofs[candidate.proof.id]) {
          return { report, proof: null };
        }
        state.fixProofs[candidate.proof.id] = candidate.proof;
        createdProof = candidate.proof;
      }
    }

    if (existingRow?.proofId && createdProof && existingRow.proofId !== createdProof.id) {
      const priorProof = state.fixProofs[existingRow.proofId];
      if (priorProof && !priorProof.archivedAt) {
        priorProof.archivedAt = now;
      }
    }

    const nextRow = buildNextFixEvidenceRecord({
      clientId: parsed.clientId,
      assessment,
      existingRow,
      proofId: createdProof?.id ?? null,
      now,
      isDemo: !parsed.isProd,
    });
    evidenceRows[parsed.clientId] = nextRow;

    const resolution = computeFixResolution({
      verificationsCount: report.verificationsCount || 1,
      rows: Object.values(evidenceRows),
    });
    report.fixVotesCount = resolution.fixVotesCount;
    report.fixPhotosCount = resolution.fixPhotosCount;
    if (resolution.isLikelyFixed && report.status !== 'resolved') {
      report.status = 'resolved';
      report.resolvedAt = report.resolvedAt || now;
    }

    report.updatedAt = now;
    state.updatedAt = now;
    await persistStateToDisk(state);

    return { report, proof: createdProof };
  });
}
