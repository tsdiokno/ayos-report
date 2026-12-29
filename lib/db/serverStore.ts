import { FixProofRecord, ReportRecord } from '../types';
import { isDummyReportId, isProductionModeRuntime } from '../demoConfig';
import {
  getSupabaseDatabaseSnapshot,
  getSupabaseReportById,
  isSupabaseConfigured,
} from './supabaseStore';
import {
  assertHostedPersistenceReady,
  PersistenceConfigError,
} from './supabaseMappers';
import { normalizeReportIdInput } from '../reportId';
import { loadStateFromDisk, resetServerStoreMemoryCache, withDbLock } from './serverLocalIo';
import {
  InsertReportResult,
  insertServerReport,
  recordServerFix,
  resolveOrRegisterServerDeviceIdentity,
  toggleServerVerification,
} from './serverStoreMutations';
import { isActiveFixProofRecord, isActiveReportRecord } from './storeLogic';
import { redactProofAuthor, redactReportAuthor } from '../reportAuthorPrivacy';

/**
 * Public reads never expose an author handle (`lib/reportAuthorPrivacy.ts`). Applied to
 * both persistence branches so the local store and Supabase publish the same redacted
 * shape; the stored records keep their aliases for audit.
 */
function redactPublicSnapshot<T extends { reports: ReportRecord[]; fixProofs: FixProofRecord[] }>(
  snapshot: T
): T {
  return {
    ...snapshot,
    reports: snapshot.reports.map(redactReportAuthor),
    fixProofs: snapshot.fixProofs.map(redactProofAuthor),
  };
}

export type { InsertReportResult };
export {
  PersistenceConfigError,
  resetServerStoreMemoryCache,
  resolveOrRegisterServerDeviceIdentity,
  insertServerReport,
  toggleServerVerification,
  recordServerFix,
};
export {
  readServerHandleState,
  writeServerHandleState,
} from './serverHandleState';
export {
  registerAccountForDevice,
  restoreAccountForDevice,
} from './serverAccounts';
export { listServerVerificationEvents } from './serverVerificationEvents';

export async function getServerDatabaseSnapshot(): Promise<{
  schemaVersion: number;
  updatedAt: string;
  reports: ReportRecord[];
  fixProofs: FixProofRecord[];
}> {
  if (isSupabaseConfigured()) {
    return redactPublicSnapshot(await getSupabaseDatabaseSnapshot());
  }
  assertHostedPersistenceReady();

  return withDbLock(async () => {
    const state = await loadStateFromDisk();
    const isProd = isProductionModeRuntime();
    const reports = Object.values(state.reports)
      .filter((r) => isActiveReportRecord(r, isProd))
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    const activeReportIds = new Set(reports.map((r) => r.id));
    const fixProofs = Object.values(state.fixProofs).filter((p) =>
      isActiveFixProofRecord(p, isProd, activeReportIds)
    );

    return redactPublicSnapshot({
      schemaVersion: state.schemaVersion,
      updatedAt: state.updatedAt,
      reports,
      fixProofs,
    });
  });
}

/**
 * Fetches a single active report + its proofs by canonical 6-char ID.
 * Strictly rejects legacy PH-2026-* or rep-* IDs without alias lookup.
 */
export async function getServerReportById(rawId: string): Promise<{
  report: ReportRecord;
  fixProofs: FixProofRecord[];
} | null> {
  const canonicalId = normalizeReportIdInput(rawId);
  if (!canonicalId) return null;

  if (isSupabaseConfigured()) {
    const found = await getSupabaseReportById(canonicalId);
    return found
      ? { report: redactReportAuthor(found.report), fixProofs: found.fixProofs.map(redactProofAuthor) }
      : null;
  }
  assertHostedPersistenceReady();

  return withDbLock(async () => {
    const state = await loadStateFromDisk();
    const isProd = isProductionModeRuntime();
    if (isProd && isDummyReportId(canonicalId)) {
      return null;
    }

    const report = state.reports[canonicalId];
    if (!isActiveReportRecord(report, isProd)) {
      return null;
    }

    const fixProofs = Object.values(state.fixProofs).filter(
      (p) => p.reportId === report.id && isActiveFixProofRecord(p, isProd)
    );

    return { report: redactReportAuthor(report), fixProofs: fixProofs.map(redactProofAuthor) };
  });
}
