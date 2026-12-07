import { FixProofRecord, NormalizedDatabaseState, ReportRecord } from '../types';
import { isDummyImagePath, isDummyProofId, isDummyReportId } from '../demoConfig';
import { normalizeFixProofRecord, normalizeReportRecord } from '../db/migrations';
import { getStaticReportsFeedUrl } from '../assetUrl';
import {
  ensureProductionStorageClean,
  getClientInteractionState,
  getNormalizedDatabase,
  isProdStorageRuntime,
  saveNormalizedDatabase,
} from './localCache';

export { toggleUpvote, voteReportFixed, addReport } from './reportMutations';

interface ReportsFeedPayload {
  schemaVersion?: number;
  updatedAt?: string;
  reports?: ReportRecord[];
  fixProofs?: FixProofRecord[];
}

/**
 * True when the document already contains every report this device authored and still holds
 * locally. Ids that are no longer in the local database (taken down, archived, pruned) are
 * ignored so a removal can never make the sync escalate forever.
 */
function feedIncludesAllAuthoredReports(
  payload: ReportsFeedPayload,
  localDb: NormalizedDatabaseState
): boolean {
  const authoredIds = getClientInteractionState().authoredReportIds || [];
  if (authoredIds.length === 0) return true;
  const presentIds = new Set(
    (payload.reports || []).map((r) => (r && typeof r.id === 'string' ? r.id : ''))
  );
  return authoredIds.every((id) => !localDb.reports[id] || presentIds.has(id));
}

/**
 * Syncs the local normalized cache with the server.
 *
 * The CDN feed (`/cdn/reports.json`) is the cheap cold-start path, but it is edge-cached and
 * therefore older than the database by design, so it is never trusted blindly. The sync
 * escalates to the authoritative `/api/reports` snapshot when the document cannot prove it
 * already contains a report this device authored, and callers that must be current (first
 * load, focus, after a write) pass `authoritative: true`. Merging a stale document is what
 * made a server-confirmed report invisible in the UI while `/api/reports` clearly had it.
 */
export async function syncReportsFromServer(options?: {
  authoritative?: boolean;
}): Promise<void> {
  if (typeof window === 'undefined') return;
  try {
    ensureProductionStorageClean();
    const isProd = isProdStorageRuntime();
    const localDb = getNormalizedDatabase();

    let payload: ReportsFeedPayload | null = null;
    let feedSource: 'cdn' | 'api' = 'cdn';

    if (!options?.authoritative) {
      const staticFeedUrl = getStaticReportsFeedUrl();
      if (staticFeedUrl) {
        const feedRes = await fetch(staticFeedUrl, { cache: 'default' }).catch(() => null);
        if (feedRes?.ok) {
          payload = (await feedRes.json().catch(() => null)) as ReportsFeedPayload | null;
          if (!payload) {
            console.warn('Reports feed document was unreadable; using the live API instead.');
          }
        } else if (feedRes) {
          console.warn(
            `Reports feed unavailable (HTTP ${feedRes.status}); using the live API instead.`
          );
        }
      }
    }

    // An edge-cached document can predate a report this device just authored, so escalate to
    // the authoritative snapshot rather than merging a version we know is behind.
    if (payload && !feedIncludesAllAuthoredReports(payload, localDb)) {
      payload = null;
    }

    if (!payload) {
      feedSource = 'api';
      const apiRes = await fetch('/api/reports', { cache: 'no-store' });
      if (!apiRes.ok) {
        console.warn(`Reports sync skipped (HTTP ${apiRes.status}); keeping the local cache.`);
        return;
      }
      payload = (await apiRes.json().catch(() => null)) as ReportsFeedPayload | null;
    }

    if (!payload || !Array.isArray(payload.reports)) {
      console.warn('Reports sync skipped: the payload carried no report list.');
      return;
    }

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
