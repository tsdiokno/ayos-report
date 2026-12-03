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
  findHandleOwnerDeviceIds,
  readServerHandleState,
  writeServerHandleState,
} from './serverHandleState';

export async function getServerDatabaseSnapshot(): Promise<{
  schemaVersion: number;
  updatedAt: string;
  reports: ReportRecord[];
  fixProofs: FixProofRecord[];
}> {
  if (isSupabaseConfigured()) {
    return getSupabaseDatabaseSnapshot();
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

    return {
      schemaVersion: state.schemaVersion,
      updatedAt: state.updatedAt,
      reports,
      fixProofs,
    };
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
    return getSupabaseReportById(canonicalId);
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

    return { report, fixProofs };
  });
}
