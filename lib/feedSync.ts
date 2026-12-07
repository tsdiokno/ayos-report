import { getServerDatabaseSnapshot } from './db/serverStore';
import { isR2Configured, putR2Object } from './r2Storage';
import { FixProofRecord, ReportRecord } from './types';

/**
 * `max-age` bounds a browser's own copy, `s-maxage` lets the Worker edge cache hold the
 * document. Both are only a safety net: the feed is purged on every rebuild
 * (`purgeReportsFeedEdgeCache`), because a pre-write document left in the edge cache is
 * what made a successfully stored report invisible to every other device.
 */
export const STATIC_FEED_CACHE_CONTROL =
  'public, max-age=60, s-maxage=300, stale-while-revalidate=600';

/** Same-origin proxy path of the compact feed document. */
export const REPORTS_FEED_PATH = '/cdn/reports.json';

/**
 * Workers' per-zone cache. Returns `null` off Workers so callers can stay runtime-agnostic.
 */
export function getWorkersDefaultCache(): Cache | null {
  const cachesApi = (globalThis as unknown as { caches?: { default?: Cache } }).caches;
  return cachesApi?.default ?? null;
}

/**
 * Drops the edge-cached feed document so the next `/cdn/reports.json` read reflects the
 * rows just written. Never throws: a failed purge must not fail the write behind it.
 */
export async function purgeReportsFeedEdgeCache(origin?: string): Promise<void> {
  const base = (origin || process.env.APP_URL || '').trim();
  if (!base) return;
  const cache = getWorkersDefaultCache();
  if (!cache) return;
  try {
    const url = new URL(REPORTS_FEED_PATH, base).toString();
    await cache.delete(new Request(url, { method: 'GET' }));
  } catch {
    // Ignore: the TTL still bounds staleness when an explicit purge is not possible.
  }
}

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
export async function syncReportsFeedToR2(params?: { origin?: string }): Promise<{
  ok: boolean;
  skipped?: boolean;
  count?: number;
  error?: string;
}> {
  if (!isR2Configured()) {
    // The `/cdn` proxy rebuilds the document from the database when R2 is absent, so the
    // cached copy still has to be dropped for that rebuild to be visible.
    await purgeReportsFeedEdgeCache(params?.origin);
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
    await purgeReportsFeedEdgeCache(params?.origin);
    return { ok: true, count: feed.count };
  } catch (err) {
    console.warn('syncReportsFeedToR2 skipped after error:', err);
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Feed sync failed',
    };
  }
}
