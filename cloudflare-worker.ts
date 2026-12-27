/**
 * Custom Worker entry for the OpenNext Cloudflare deploy (`wrangler.jsonc` `main`).
 *
 * The generated `.open-next/worker.js` only exports a `fetch` handler, so the 5-minute feed
 * refresh needs its own entry: a `scheduled` handler re-uses that `fetch` and calls the existing
 * `/api/cron/sync-feed` route, which stays the single owner of the feed logic. This entry adds
 * only the one `[cron] sync-feed status=… body=…` ledger line, built from the route's own answer.
 *
 * The hop runs over the `WORKER_SELF_REFERENCE` service binding (`wrangler.jsonc` `services`).
 * A plain `fetch` to the Worker's own `*.workers.dev` hostname is refused — HTTP 404
 * `error code: 1042`, measured on the first deployed cron tick — because a Worker may not
 * subrequest its own hostname; a self service binding is the documented way to call itself. The
 * request URL still carries `APP_URL` so the route purges the edge cache under the public origin.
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

/** Shape of a Cloudflare service binding; declared locally because `cloudflare-env.d.ts` is not generated. */
interface ServiceBinding {
  fetch(input: URL, init?: RequestInit): Promise<Response>;
}

/** The three bindings the cron hop reads; `cloudflare-env.d.ts` is not generated in this repo. */
interface CronEnv {
  APP_URL?: string;
  CRON_SECRET?: string;
  WORKER_SELF_REFERENCE?: ServiceBinding;
}

const worker = {
  fetch: openNextHandler.fetch,
  async scheduled(_event: unknown, env: CronEnv): Promise<void> {
    const origin = (env.APP_URL || '').trim();
    const secret = (env.CRON_SECRET || '').trim();
    const self = env.WORKER_SELF_REFERENCE;
    if (!origin || !secret || !self) {
      const missing = [
        origin ? '' : 'APP_URL',
        secret ? '' : 'CRON_SECRET',
        self ? '' : 'WORKER_SELF_REFERENCE',
      ].filter(Boolean);
      console.warn(`[cron] sync-feed skipped reason=missing_${missing.join('_').toLowerCase()}`);
      return;
    }

    try {
      const res = await self.fetch(new URL('/api/cron/sync-feed', origin), {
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
