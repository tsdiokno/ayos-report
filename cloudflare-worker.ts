/**
 * Custom Worker entry for the OpenNext Cloudflare deploy (`wrangler.jsonc` `main`).
 *
 * The generated `.open-next/worker.js` only exports a `fetch` handler, so the 5-minute feed
 * refresh needs its own entry: a `scheduled` handler re-uses that `fetch` and calls the existing
 * `/api/cron/sync-feed` route, which stays the single owner of the feed logic. This entry adds
 * only the one `[cron] sync-feed status=… body=…` ledger line, built from the route's own answer.
 *
 * Why the trigger lives on the Worker: GitHub Actions' scheduler delivered the previous
 * every-5-minutes workflow cron about four times a day (116 runs in 28 days, gaps of 1.4–7 h) and
 * dropped the weekly security run entirely, so the static feed snapshot went hours stale. A
 * Workers cron fires on time and costs 288 of the 100k daily requests on the Free plan.
 */
// @ts-ignore `.open-next/worker.js` is generated at build time and is gitignored
import { default as openNextHandler } from './.open-next/worker.js';

// The generated worker always declares these three; re-exported verbatim so this entry stays a
// drop-in for `.open-next/worker.js` and keeps working if a caching override adds a DO binding.
// @ts-ignore `.open-next/worker.js` is generated at build time and is gitignored
export { DOQueueHandler, DOShardedTagCache, BucketCachePurge } from './.open-next/worker.js';

/** Only the two bindings the cron hop reads; `cloudflare-env.d.ts` is not generated in this repo. */
interface CronEnv {
  APP_URL?: string;
  CRON_SECRET?: string;
}

const worker = {
  fetch: openNextHandler.fetch,
  async scheduled(_event: unknown, env: CronEnv): Promise<void> {
    const origin = (env.APP_URL || '').trim();
    const secret = (env.CRON_SECRET || '').trim();
    if (!origin || !secret) {
      console.warn('[cron] sync-feed skipped reason=missing_app_url_or_cron_secret');
      return;
    }

    try {
      const res = await fetch(new URL('/api/cron/sync-feed', origin), {
        headers: { Authorization: `Bearer ${secret}` },
      });
      const body = await res.text();
      console.log(`[cron] sync-feed status=${res.status} body=${body.slice(0, 200)}`);
    } catch (err) {
      console.warn('[cron] sync-feed failed:', err instanceof Error ? err.message : err);
    }
  },
};

export default worker;
