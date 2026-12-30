#!/usr/bin/env node
/**
 * Weekly routing backfill runner (GitHub Actions `backfill-routing.yml`, or a manual run).
 *
 * Fixes pre-v1 reports (`created_at < created_at(ZD2MM7)`) that have no validated PSGC location
 * code / were never routed by the v1 e-mail pipeline:
 *   1. re-resolve the saved coordinates through the PSGC seam (`resolveAdminBoundary`),
 *   2. update the report row (PSGC codes, location fields, corrected title),
 *   3. route + email through the consolidated dispatch pipeline (share card rendered server-side
 *      with sharp) — skipped for `resolved` reports and triage,
 *   4. mark `agency_emailed_at` / `routing_status = 'sent'` once the send succeeded,
 *   5. refresh `/cdn/reports.json` via `POST /api/cron/sync-feed` after an applied batch.
 *
 * Default is a DRY RUN (prints the re-resolved PSGC location, corrected title and matched agency
 * for up to `ROUTING_BACKFILL_BATCH_SIZE` = 10 records; writes/sends/pushes nothing). Pass
 * `--apply` (or `ROUTING_BACKFILL_APPLY=true`) to go live.
 *
 * `--locations-only` (or `ROUTING_BACKFILL_LOCATIONS_ONLY=true`) fixes the PSGC location fields,
 * `barangay_code` and `title` for the WHOLE anchored backlog in one run and never emails: no
 * dispatch, no share card, no photos. `routing_version`, `routing_status` and `agency_emailed_at`
 * are left untouched so the weekly e-mail job still picks the rows up later. An optional
 * `--limit=N` caps the sweep.
 *
 * Usage:
 *   node --import ./scripts/lib/ts-source-loader.mjs scripts/backfill-routing.mjs --dry-run
 *   node --import ./scripts/lib/ts-source-loader.mjs scripts/backfill-routing.mjs --apply
 *   node --import ./scripts/lib/ts-source-loader.mjs scripts/backfill-routing.mjs --locations-only --apply
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC_ROOT = path.join(ROOT, 'public');
const realFetch = globalThis.fetch.bind(globalThis);

// Serve the committed PSGC assets from disk: `lib/geo/adminBoundary.ts` fetches them with a
// browser-relative `/psgc/...` URL, which Node's fetch cannot resolve on its own.
globalThis.fetch = async (input, init) => {
  const url =
    typeof input === 'string' ? input : input instanceof URL ? input.toString() : input?.url || '';
  if (typeof url === 'string' && url.startsWith('/psgc/')) {
    const relative = url.split('?')[0].replace(/^\/+/, '');
    const file = path.normalize(path.join(PUBLIC_ROOT, relative));
    if (!file.startsWith(PUBLIC_ROOT)) {
      return new Response('not found', { status: 404 });
    }
    try {
      const body = readFileSync(file, 'utf8');
      return new Response(body, { status: 200, headers: { 'content-type': 'application/json' } });
    } catch {
      return new Response('not found', { status: 404 });
    }
  }
  return realFetch(input, init);
};

const args = process.argv.slice(2);
const applyFlag = args.includes('--apply');
const envApply = (process.env.ROUTING_BACKFILL_APPLY || '').trim().toLowerCase() === 'true';
const dryRun = !(applyFlag || envApply);
const locationsOnly =
  args.includes('--locations-only') ||
  (process.env.ROUTING_BACKFILL_LOCATIONS_ONLY || '').trim().toLowerCase() === 'true';
const limitArg = args.find((arg) => arg.startsWith('--limit='));
const batchSize = limitArg
  ? Number(limitArg.slice('--limit='.length))
  : process.env.ROUTING_BACKFILL_BATCH_SIZE
    ? Number(process.env.ROUTING_BACKFILL_BATCH_SIZE)
    : undefined;

const origin = (process.env.APP_URL || '').trim();
const cronSecret = (process.env.CRON_SECRET || '').trim();

const { runRoutingBackfill } = await import('../lib/reportRoutingBackfill/run.ts');

const result = await runRoutingBackfill({
  dryRun,
  origin,
  locationsOnly,
  ...(Number.isFinite(batchSize) && batchSize > 0 ? { batchSize } : {}),
});

if (!result.ok) {
  if (result.reason === 'supabase_unconfigured') {
    console.log('backfill-routing: Supabase credentials are not configured; skipping safely.');
    process.exit(0);
  }
  console.error(`backfill-routing: aborted reason=${result.reason}`);
  process.exit(1);
}

if (dryRun) {
  console.log(
    `backfill-routing: DRY RUN${locationsOnly ? ' (LOCATIONS ONLY)' : ''} — scanned ${result.scanned}, would update ${result.previews.length}. Re-run with --apply to write${locationsOnly ? ' and refresh the feed' : ', email and refresh the feed'}.`
  );
  process.exit(0);
}

// Push the corrected titles/barangays/regions to the cached JSON feed.
if (result.updated > 0) {
  if (!origin || !cronSecret) {
    console.warn(
      'backfill-routing: APP_URL or CRON_SECRET is unset; skipping the /api/cron/sync-feed refresh.'
    );
  } else {
    try {
      const res = await realFetch(`${origin.replace(/\/+$/, '')}/api/cron/sync-feed`, {
        headers: { Authorization: `Bearer ${cronSecret}` },
      });
      const body = (await res.text()).slice(0, 200);
      console.log(`backfill-routing: sync-feed status=${res.status} body=${body}`);
    } catch (err) {
      console.warn(
        'backfill-routing: sync-feed failed:',
        err instanceof Error ? err.message : String(err)
      );
    }
  }
}

console.log(
  `backfill-routing: applied ${locationsOnly ? 'LOCATIONS-ONLY ' : ''}batch scanned=${result.scanned} updated=${result.updated} emailed=${result.emailed} skipped=${result.skipped} deferred=${result.deferred}`
);
