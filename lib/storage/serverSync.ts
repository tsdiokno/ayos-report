import { FixProofRecord, ReportRecord } from '../types';
import { isDummyImagePath, isDummyProofId, isDummyReportId } from '../demoConfig';
import { normalizeFixProofRecord, normalizeReportRecord } from '../db/migrations';
import { getStaticReportsFeedUrl } from '../assetUrl';
import {
  ensureProductionStorageClean,
  getNormalizedDatabase,
  isProdStorageRuntime,
  saveNormalizedDatabase,
} from './localCache';

export { toggleUpvote, voteReportFixed, addReport } from './reportMutations';

/**
 * Syncs local normalized cache with the CDN-cached static feed (`/cdn/reports.json`),
 * falling back transparently to `/api/reports` when unavailable, and purges entries
 * that have been archived/taken down on the server.
 */
export async function syncReportsFromServer(): Promise<void> {
  if (typeof window === 'undefined') return;
  try {
    ensureProductionStorageClean();
    const isProd = isProdStorageRuntime();

    let res: Response | null = null;
    let feedSource: 'cdn' | 'api' = 'cdn';
    const staticFeedUrl = getStaticReportsFeedUrl();
    if (staticFeedUrl) {
      res = await fetch(staticFeedUrl, { cache: 'default' }).catch(() => null);
    }
    if (!res || !res.ok) {
      feedSource = 'api';
      res = await fetch('/api/reports', { cache: 'no-store' });
    }
    if (!res.ok) return;

    const payload = (await res.json()) as {
      schemaVersion?: number;
      updatedAt?: string;
      reports?: ReportRecord[];
      fixProofs?: FixProofRecord[];
    };

    if (!Array.isArray(payload.reports)) return;

    const localDb = getNormalizedDatabase();
    const mergedReports: Record<string, ReportRecord> = { ...localDb.reports };
    const mergedProofs: Record<string, FixProofRecord> = { ...localDb.fixProofs };

    const serverReportIds = new Set<string>();
    for (const r of payload.reports) {
      if (r && typeof r.id === 'string') serverReportIds.add(r.id);
    }
    const serverProofIds = new Set<string>();
    if (Array.isArray(payload.fixProofs)) {
      for (const p of payload.fixProofs) {
        if (p && typeof p.id === 'string') serverProofIds.add(p.id);
      }
    }

    const feedUpdatedMs = payload.updatedAt ? new Date(payload.updatedAt).getTime() : Date.now();
    const pruneCutoffMs = Number.isFinite(feedUpdatedMs) ? feedUpdatedMs - 60_000 : Date.now() - 360_000;

    // Reconcile deletions / archived takedowns from authoritative server snapshot
    for (const [id, rep] of Object.entries(mergedReports)) {
      if (isProd && (isDummyReportId(id) || rep.isDemo || isDummyImagePath(rep.imageUrl))) {
        delete mergedReports[id];
        continue;
      }
      if (!serverReportIds.has(id)) {
        const createdMs = new Date(rep.createdAt).getTime();
        if (feedSource === 'api' || (Number.isFinite(createdMs) && createdMs <= pruneCutoffMs)) {
          delete mergedReports[id];
        }
      }
    }

    for (const [id, proof] of Object.entries(mergedProofs)) {
      if (
        !mergedReports[proof.reportId] ||
        (isProd && (isDummyProofId(id) || proof.isDemo))
      ) {
        delete mergedProofs[id];
        continue;
      }
      if (Array.isArray(payload.fixProofs) && !serverProofIds.has(id)) {
        const submittedMs = new Date(proof.submittedAt).getTime();
        if (feedSource === 'api' || (Number.isFinite(submittedMs) && submittedMs <= pruneCutoffMs)) {
          delete mergedProofs[id];
        }
      }
    }

    for (const serverRep of payload.reports) {
      const normalized = normalizeReportRecord(serverRep);
      if (!normalized) continue;
      if (
        isProd &&
        (isDummyReportId(normalized.id) ||
          normalized.isDemo ||
          isDummyImagePath(normalized.imageUrl))
      ) {
        continue;
      }

      const existingLocal = mergedReports[normalized.id];
      if (!existingLocal) {
        mergedReports[normalized.id] = normalized;
      } else {
        const serverUpdated = new Date(normalized.updatedAt).getTime();
        const localUpdated = new Date(existingLocal.updatedAt).getTime();
        mergedReports[normalized.id] =
          serverUpdated >= localUpdated
            ? normalized
            : {
                ...existingLocal,
                verificationsCount: Math.max(
                  existingLocal.verificationsCount,
                  normalized.verificationsCount
                ),
                fixVotesCount: Math.max(existingLocal.fixVotesCount, normalized.fixVotesCount),
                fixPhotosCount: Math.max(existingLocal.fixPhotosCount, normalized.fixPhotosCount),
              };
      }
    }

    if (Array.isArray(payload.fixProofs)) {
      for (const serverProof of payload.fixProofs) {
        const normalizedProof = normalizeFixProofRecord(serverProof);
        if (
          normalizedProof &&
          mergedReports[normalizedProof.reportId] &&
          !mergedProofs[normalizedProof.id] &&
          (!isProd || (!isDummyProofId(normalizedProof.id) && !normalizedProof.isDemo))
        ) {
          mergedProofs[normalizedProof.id] = normalizedProof;
        }
      }
    }

    saveNormalizedDatabase({
      ...localDb,
      reports: mergedReports,
      fixProofs: mergedProofs,
    });
  } catch (err) {
    console.warn('Background server DB sync skipped (using local cache):', err);
  }
}
