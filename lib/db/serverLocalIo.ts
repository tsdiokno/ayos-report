import { promises as fs } from 'fs';
import path from 'path';
import { DB_SCHEMA_VERSION } from '../types';
import type { ServerDatabaseState } from '../serverFixLedger';
import {
  APPLIED_MIGRATIONS,
  createSeedDatabaseState,
  upgradeDatabaseSnapshot,
} from './migrations';
import {
  isDummyImagePath,
  isDummyProofId,
  isDummyReportId,
  isProductionModeRuntime,
} from '../demoConfig';

const DB_DIR = path.join(process.cwd(), '.civicreporter-db');
const DB_FILE = path.join(DB_DIR, 'database.json');
const LEGACY_DB_FILE = path.join(process.cwd(), '.ayusin-db', 'database.json');

const globalForDb = globalThis as unknown as {
  __civicReporterDbState?: ServerDatabaseState;
  __civicReporterDbLock?: Promise<void>;
  __civicReporterFsReadOnly?: boolean;
};

export function resetServerStoreMemoryCache(): void {
  globalForDb.__civicReporterDbState = undefined;
}

function scrubDemoArtifactsIfProd(
  state: ServerDatabaseState,
  skipDeviceId?: string
): boolean {
  if (!isProductionModeRuntime()) return false;
  let stripped = false;

  for (const [reportId, report] of Object.entries(state.reports)) {
    if (isDummyReportId(reportId) || report.isDemo || isDummyImagePath(report.imageUrl)) {
      delete state.reports[reportId];
      delete state.verificationsByReport[reportId];
      delete state.fixVotesByReport[reportId];
      if (state.fixEvidenceByReport) delete state.fixEvidenceByReport[reportId];
      stripped = true;
    }
  }

  for (const [proofId, proof] of Object.entries(state.fixProofs)) {
    if (
      isDummyProofId(proofId) ||
      proof.isDemo ||
      isDummyReportId(proof.reportId) ||
      !state.reports[proof.reportId]
    ) {
      delete state.fixProofs[proofId];
      stripped = true;
    }
  }

  if (state.deviceIdentities) {
    for (const [deviceId, identity] of Object.entries(state.deviceIdentities)) {
      if (identity.isDemo && deviceId !== skipDeviceId) {
        delete state.deviceIdentities[deviceId];
        stripped = true;
      }
    }
  }

  return stripped;
}

export async function withDbLock<T>(fn: () => Promise<T>): Promise<T> {
  const previous = globalForDb.__civicReporterDbLock || Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  globalForDb.__civicReporterDbLock = previous.then(() => current);
  await previous;
  try {
    return await fn();
  } finally {
    release();
  }
}

export async function persistStateToDisk(state: ServerDatabaseState): Promise<void> {
  globalForDb.__civicReporterDbState = state;
  if (globalForDb.__civicReporterFsReadOnly) return;

  try {
    await fs.mkdir(DB_DIR, { recursive: true });
    const tmpFile = `${DB_FILE}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(tmpFile, JSON.stringify(state, null, 2), 'utf-8');
    await fs.rename(tmpFile, DB_FILE);
  } catch (err) {
    globalForDb.__civicReporterFsReadOnly = true;
    console.warn('CivicReporter local server DB fell back to in-memory persistence:', err);
  }
}

export async function loadStateFromDisk(skipDeviceId?: string): Promise<ServerDatabaseState> {
  if (globalForDb.__civicReporterDbState) {
    const cached = globalForDb.__civicReporterDbState;
    if (scrubDemoArtifactsIfProd(cached, skipDeviceId)) {
      await persistStateToDisk(cached);
    }
    return cached;
  }

  let raw: string | null = null;
  let loadedFromLegacy = false;

  try {
    raw = await fs.readFile(DB_FILE, 'utf-8');
  } catch {
    try {
      raw = await fs.readFile(LEGACY_DB_FILE, 'utf-8');
      loadedFromLegacy = true;
    } catch {
      raw = null;
    }
  }

  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      const upgradedBase = upgradeDatabaseSnapshot(parsed);
      const upgraded: ServerDatabaseState = {
        ...upgradedBase,
        ...(parsed && typeof parsed === 'object' && parsed.fixEvidenceByReport
          ? { fixEvidenceByReport: parsed.fixEvidenceByReport }
          : {}),
      };

      const strippedDummy = scrubDemoArtifactsIfProd(upgraded, skipDeviceId);
      globalForDb.__civicReporterDbState = upgraded;

      const needsRewrite =
        loadedFromLegacy ||
        strippedDummy ||
        parsed?.schemaVersion !== DB_SCHEMA_VERSION ||
        !Array.isArray(parsed?.appliedMigrations) ||
        parsed.appliedMigrations.length < APPLIED_MIGRATIONS.length;

      if (needsRewrite) {
        await persistStateToDisk(upgraded);
      }
      return upgraded;
    } catch {
      // Corrupt JSON falls through to clean seed state
    }
  }

  const seeded = createSeedDatabaseState();
  globalForDb.__civicReporterDbState = seeded;
  await persistStateToDisk(seeded);
  return seeded;
}
