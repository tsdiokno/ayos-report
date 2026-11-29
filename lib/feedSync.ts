import { getServerDatabaseSnapshot } from './db/serverStore';
import { isR2Configured, putR2Object } from './r2Storage';
import { FixProofRecord, ReportRecord } from './types';

export const STATIC_FEED_CACHE_CONTROL = 'public, s-maxage=300, stale-while-revalidate=600';

export interface CompactReportsFeed {
  schemaVersion: number;
  updatedAt: string;
  count: number;
  reports: ReportRecord[];
  fixProofs: FixProofRecord[];
}

/**
 * Serializes active reports and fix proofs into a compact JSON feed document
 * served from Cloudflare R2 + edge CDN (`/cdn/reports.json`).
 */
export async function buildCompactReportsFeed(): Promise<CompactReportsFeed> {
  const snapshot = await getServerDatabaseSnapshot();
  return {
    schemaVersion: snapshot.schemaVersion,
    updatedAt: snapshot.updatedAt,
    count: snapshot.reports.length,
    reports: snapshot.reports,
    fixProofs: snapshot.fixProofs,
  };
}

/**
 * Re-generates and uploads `reports.json` to Cloudflare R2.
 * Non-throwing by default so primary Postgres writes are never rolled back on CDN sync hiccups.
 */
export async function syncReportsFeedToR2(): Promise<{
  ok: boolean;
  skipped?: boolean;
  count?: number;
  error?: string;
}> {
  if (!isR2Configured()) {
    return { ok: true, skipped: true };
  }

  try {
    const feed = await buildCompactReportsFeed();
    await putR2Object({
      key: 'reports.json',
      body: JSON.stringify(feed),
      contentType: 'application/json; charset=utf-8',
      cacheControl: STATIC_FEED_CACHE_CONTROL,
    });
    return { ok: true, count: feed.count };
  } catch (err) {
    console.warn('syncReportsFeedToR2 skipped after error:', err);
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Feed sync failed',
    };
  }
}
