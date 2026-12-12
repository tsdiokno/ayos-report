# AyosReport Deployment Guide (Cloudflare Workers + OpenNext · Cloudflare R2 · Supabase Free · Leaflet)

This guide deploys **AyosReport** on the viral-hardened, zero-egress architecture:

- **Frontend & API**: Cloudflare Workers via OpenNext (`@opennextjs/cloudflare`), served at `https://ayos-report.<your-subdomain>.workers.dev`
- **Photo Storage & Static Feed**: Cloudflare R2 + edge-cached `/cdn/[...key]` proxy (`caches.default`)
- **Database**: Supabase Free (Postgres + Row Level Security)
- **Map UI**: Existing Leaflet UI (Carto raster tiles on `*.workers.dev`, optional zero-egress Protomaps `.pmtiles` on R2 once a custom domain is attached)

> Replace `<your-subdomain>` with your Cloudflare account's workers.dev subdomain (set in the dashboard under **Workers & Pages → Change subdomain**). Everywhere this guide says `<your-domain>` or `<your-project>`, use `ayos-report.<your-subdomain>.workers.dev` until you attach a custom domain.

---

## Step 0: Generate Required Secrets (`DEVICE_AUTH_SECRET` & `CRON_SECRET`)

Both are server-only random strings. Generate each one separately, never reuse values, and never prefix them with `NEXT_PUBLIC_`.

### `DEVICE_AUTH_SECRET` (HMAC key for device session cookies)
1. Generate a 64-character hex string (32+ characters required):
   - **macOS / Linux / Git Bash:** `openssl rand -hex 32`
   - **Windows PowerShell:** `-join ((1..32) | ForEach-Object { '{0:x2}' -f (Get-Random -Maximum 256) })`
   - **Node (any OS):** `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`
2. Copy the output into:
   - Local: `.env.local` as `DEVICE_AUTH_SECRET="<value>"`
   - Cloudflare Workers: set with `wrangler secret put DEVICE_AUTH_SECRET` (or **Workers & Pages → ayos-report → Settings → Variables and Secrets**)
3. Optional: if you leave it blank, the app derives a key from `TURNSTILE_SECRET_KEY` / `SUPABASE_SERVICE_ROLE_KEY`. Setting it explicitly is recommended so rotating those keys does not invalidate device sessions.
4. This secret also signs the **durable device-verification credential** (~30-day, sliding). Rotating `DEVICE_AUTH_SECRET` invalidates every trusted device and forces one Turnstile re-check per device — expected behaviour, not an outage.

### `CRON_SECRET` (Bearer token for `/api/cron/*`)
1. Generate a random 32+ character value using the same commands as above (for example, `openssl rand -hex 32`).
2. Store it in three places, using the **same value** each time:
   - Local: `.env.local` as `CRON_SECRET="<value>"`
   - Cloudflare Workers: `wrangler secret put CRON_SECRET` (or the dashboard secrets page)
   - GitHub: **Repository → Settings → Secrets and variables → Actions → New repository secret** named `CRON_SECRET` (used by `.github/workflows/cron-maintenance.yml`)
3. Verify after deploy (replace `<your-domain>`):
   ```bash
   curl -i -H "Authorization: Bearer <value>" https://<your-domain>/api/cron/sync-feed
   ```
   A `200` response means the secret matches. Without the header, expect `401`.

> Keep both values out of Git, chat logs, and screenshots. If either leaks, generate a new value and update all locations above.

---


## Step 1: Set Up Supabase Free (Database & Runtime Quotas)

1. Go to [supabase.com](https://supabase.com) and create a project in **Southeast Asia (Singapore / `ap-southeast-1`)**.
2. Open **SQL Editor → New query** and execute the migrations in exact numerical order:
   1. `supabase/migrations/0001_initial_schema.sql`
   2. `supabase/migrations/0002_device_auth.sql`
   3. `supabase/migrations/0003_purge_dummy_seed_data.sql`
   4. `supabase/migrations/0004_isolate_and_purge_dev_data.sql`
   5. `supabase/migrations/0005_canonical_entry_ids.sql`
   6. `supabase/migrations/0006_viral_hardening.sql` *(adds `image_bytes`, `resolved_at`, `compacted_at`, `system_config`, `ip_submission_ledger`, and `get_storage_usage_bytes()` RPC)*
   7. `supabase/migrations/0007_expand_categories_and_agencies.sql`
   8. `supabase/migrations/0008_csam_incidents.sql` *(creates private RLS-locked `csam_incidents` table for developer-only legal preservation records)*
   9. `supabase/migrations/0009_abuse_rejection_ledger.sql` *(creates the RLS-locked `abuse_rejection_ledger` timestamp table that shares abuse-rejection counts across Workers isolates)*
   10. `supabase/migrations/0010_handle_state.sql` *(creates the RLS-locked `handle_states` JSONB snapshot that carries filter presets, activity, and interaction sets for a pseudonym handle)*
   11. `supabase/migrations/0011_authored_proof_ids.sql` *(adds `authoredProofIds` to the handle-state snapshot)*
   12. `supabase/migrations/0012_photo_check_ledger.sql` *(creates the RLS-locked `photo_check_ledger` that meters each device's paid photo checks and stores their answers so a re-picked photo costs no provider call)*
3. Copy your credentials from **Project Settings → API**:
   - `SUPABASE_URL`
   - `SUPABASE_SERVICE_ROLE_KEY` *(server-only; never expose with `NEXT_PUBLIC_`)*

---

## Step 2: Set Up Cloudflare R2 (Zero-Egress Photo & Feed Storage)

1. In [Cloudflare Dashboard](https://dash.cloudflare.com) → **R2 Object Storage**, click **Create bucket** (e.g., `civicreporter-media`, location **APAC**).
2. Under the bucket's **Settings → CORS Policy**, add this rule so browser WebP uploads can `PUT` directly via short-lived presigned URLs:
   ```json
   [
     {
       "AllowedOrigins": [
         "https://*.workers.dev",
         "http://localhost:3000"
       ],
       "AllowedMethods": ["PUT", "GET", "HEAD"],
       "AllowedHeaders": ["Content-Type", "Cache-Control"],
       "MaxAgeSeconds": 3600
     }
   ]
   ```
   *(Add your custom domain to `AllowedOrigins` as soon as you attach one.)*
3. Under **R2 → Manage R2 API Tokens**, create an **Object Read & Write** token scoped strictly to your `civicreporter-media` bucket and record:
   - `R2_ACCOUNT_ID`
   - `R2_ACCESS_KEY_ID`
   - `R2_SECRET_ACCESS_KEY`
   - `R2_BUCKET_NAME` (`civicreporter-media`)
4. **Do NOT enable `*.r2.dev` public traffic in production** — keep `NEXT_PUBLIC_ASSETS_BASE_URL="/cdn"` while on `*.workers.dev`. All public reads (`/cdn/reports.json` and `/cdn/reports/...`) route through `app/cdn/[...key]/route.ts`, which wraps R2 fetches in Cloudflare Workers' `caches.default` Cache API so repeat reads hit the edge POP before burning R2 Class B operations or Worker compute.

---

## Step 3: Set Up Cloudflare Turnstile & Content Safety

1. In Cloudflare Dashboard → **Turnstile → Add Widget**:
   - Hostnames: `ayos-report.<your-subdomain>.workers.dev`, your custom domain, and *(optional for local testing)* `localhost`.
   - Mode: **Managed**.
2. Copy:
   - `NEXT_PUBLIC_TURNSTILE_SITE_KEY`
   - `TURNSTILE_SECRET_KEY`
3. **Verification is per device and durable.** A citizen completes the widget once; the app exchanges the token for a ~30-day device-bound credential (HttpOnly cookie + `localStorage` + IndexedDB mirror) that slides forward on every session reconcile. Expect one widget impression per device roughly every 30 days, not one per session — no alias prompt is involved at all.
4. *(Optional)* Add `OPENAI_API_KEY` for fail-open `/v1/moderations` (`omni-moderation-latest`) fallback and `CIVICREPORTER_CSAM_HASH_BLOCKLIST` for local SHA-256 digest blocking. The separate *relevance/category/description* provider is configurable — see **Step 3.1**.
5. *(Optional Auto-Activated)* **Cloudflare CSAM 451 Scanner & Legal Preservation Pipeline**:
   - Once you attach a proxied custom domain to R2 (e.g., `https://assets.yourdomain.ph`) and enable **Security → CSAM Scanning Tool** in Cloudflare, set:
     - `CLOUDFLARE_CSAM_PROBE_BASE_URL` = `"https://assets.yourdomain.ph"` *(or set `CLOUDFLARE_CSAM_SCAN_ENABLED="true"` alongside `R2_PUBLIC_BASE_URL`)*
     - `CSAM_ADMIN_SECRET` *(32+ char random secret for `GET /api/internal/csam-incidents` and `/api/internal/csam-incidents/[id]?format=markdown` via `Authorization: Bearer $CSAM_ADMIN_SECRET`)*
     - `CSAM_WEBHOOK_SECRET` *(shared HMAC secret for the Email Worker alert trigger)*
     - *(Optional)* `CSAM_OPERATOR_NAME`, `CSAM_OPERATOR_EMAIL`, `CSAM_LEGAL_ENTITY` for RA 11930 / RA 10175 Sec. 13 / RA 9775 filing templates.
   - To enable post-submission email alert takedowns at **$0/month** on Cloudflare's free Email Routing tier, deploy `workers/csam-email-worker` (`wrangler secret put CSAM_WEBHOOK_SECRET`, `wrangler deploy`) and route your Cloudflare CSAM alert recipient address to that Email Worker. When these variables are omitted, the upload pipeline defaults to standard inline/R2 behavior cleanly.

---

## Step 3.1: Choose Your Vision Provider (Gemini · OpenRouter · Workers AI)

Photo analysis answers two independent questions. Only the first is switchable:

| Axis | Question | Provider | Switchable |
| :--- | :--- | :--- | :--- |
| **Vision analysis** | Is this a relevant civic photo, and what is it? (relevance + `category` + `description`, one call) | Gemini *(default)*, OpenRouter, or Workers AI | ✅ `IMAGE_VISION_PROVIDER` |
| **Moderation** | Is this image safe? (incl. `sexual/minors` → terminal `451`) | OpenAI `omni-moderation-latest` | ❌ always on |

Exactly **one** vision provider runs at a time. There is no automatic cross-provider fallback: if the selected provider is misconfigured, analysis returns `skipped` and the app shows "We couldn't check your photo right now", so a bad switch fails loudly instead of being silently masked. Every provider fails open when it errors, times out, or is rate limited.

### Option 1 — Gemini (default)

```bash
pnpm exec wrangler secret put GEMINI_API_KEY
```

- Variables: `IMAGE_VISION_PROVIDER="gemini"` *(or leave unset)*, `GEMINI_VISION_MODEL`, `GEMINI_VISION_FALLBACK_MODEL`. (`GEMINI_MODEL` / `GEMINI_FALLBACK_MODEL` still drive the text routes such as agency suggestions.)
- No extra setup. Highest-quality option (native structured JSON output via `responseSchema`).
- ⚠️ Check whether your Gemini API tier uses submitted content for product improvement before sending real neighborhood photos.

### Option 2 — OpenRouter

1. Create a key at [openrouter.ai/keys](https://openrouter.ai/keys).
2. In **Settings → Privacy**, review the free-model training/logging setting. Many `:free` models route to providers that train on prompts — turn that off (or accept it) before pointing user photos at them.
3. Pick a vision-capable model slug from [openrouter.ai/models](https://openrouter.ai/models) (filter by image input). There is deliberately no default. Prefer a **fast, non-reasoning** model: the photo check has a fixed latency budget (step 6).
4. Store the key, then set the variables:

```bash
pnpm exec wrangler secret put OPENROUTER_API_KEY
```

```
IMAGE_VISION_PROVIDER="openrouter"
OPENROUTER_MODEL="<vendor>/<model-slug>"
```

5. ⚠️ **Capacity:** free models are capped at **50 requests/day** account-wide, or **1,000/day** after a one-time ≥10 credit purchase. `MAX_DAILY_REPORTS` defaults to `250`, so OpenRouter free is a **comparison/testing** provider, not a production default.
6. **Latency budget:** one photo check spends at most `VISION_TOTAL_BUDGET_MS` (26 s) across two full 12 s abortable attempts (`VISION_STEP_TIMEOUTS_MS`, primary then fallback model), and requests are routed with `provider.sort: "throughput"` so the fastest measured upstream answers instead of the cheapest. A Worker request has no wall-clock limit while the client stays connected, so the budget bounds the citizen's spinner, not the runtime; `VISION_MIN_ATTEMPT_MS` (9 s) means a slow first try never shrinks the retry into a guaranteed timeout. A reasoning model spends `max_tokens` on hidden tokens and misses its slice, which surfaces in the upload modal as *Couldn't check your photo* with the technical detail `openrouter: OpenRouter network error after 2 attempts (...)`. A 429 is **not** retried (the limit is key-wide), so a key at its daily cap fails immediately by design.
7. **Tuning (measure first):** every attempt logs one line via `pnpm exec wrangler tail`: `[vision] provider=OpenRouter label=… attempt=1 latencyMs=6120 sliceMs=12000 outcome=ok`. Watch `latencyMs` for a day, then set each timeout at roughly 2–3× the observed p95 in `lib/constants.ts`. `outcome=timeout` with a small `sliceMs` means our own deadline fired, not an upstream failure.

### Option 3 — Cloudflare Workers AI

Needs **no secret**: it uses the `AI` binding already declared in `wrangler.jsonc` (`"ai": { "binding": "AI" }`).

1. Accept the model license once per account (documented in the model page):

```bash
curl https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_ACCOUNT_ID/ai/run/@cf/meta/llama-3.2-11b-vision-instruct \
  -X POST -H "Authorization: Bearer $CLOUDFLARE_AUTH_TOKEN" -d '{ "prompt": "agree"}'
```

2. Set the variables:

```
IMAGE_VISION_PROVIDER="workers-ai"
WORKERS_AI_VISION_MODEL=""
```

   Blank `WORKERS_AI_VISION_MODEL` uses `@cf/meta/llama-3.2-11b-vision-instruct`.
3. **Capacity:** 10,000 Neurons/day on Workers Free ≈ **700–800 photo scans/day**, comfortably above `MAX_DAILY_REPORTS=250`. The model page states **Zero data retention**. It has no JSON mode, so replies are parsed tolerantly and fail open.
4. `pnpm dev` needs `wrangler login` for Workers AI (inference is remote even locally). Without it, analysis reports `skipped` and fails open.
5. The request sends the image in the **top-level `image` field** (data URL) with plain-string message content. Workers AI vision models publish `prompt` + `image`, not OpenAI-style `image_url` content parts — a parts-only body renders an empty user turn and returns `Workers AI returned an empty response`.
6. Troubleshooting `Workers AI returned an empty response`: re-run step 1 for the same account (`5016` = licence not accepted), then confirm `WORKERS_AI_VISION_MODEL` names a chat vision model. Every empty completion logs its result keys, finish reason, and token count (`pnpm exec wrangler tail`). `3036` (daily neuron allocation), `5035` (Paid-plan-only model), and `5007` (unknown model id) are reported as non-retryable, so the client stops re-checking until you fix the configuration or the daily quota resets.

### Option 4 — OpenAI (moderation axis, always on)

```bash
pnpm exec wrangler secret put OPENAI_API_KEY
```

- Runs on **every** write regardless of `IMAGE_VISION_PROVIDER`. It is the only provider exposing `sexual/minors`, which triggers the terminal `451` takedown plus RA 11930 / RA 10175 Sec. 13 / RA 9775 artifacts.
- Deliberately not switchable. Leaving it blank is safe (fail-open), but you lose the CSAM safety net — keep it set in production.

### Switching and verifying

1. Change `IMAGE_VISION_PROVIDER` (and its model variables) in `wrangler.jsonc` `vars` or the dashboard, then run `pnpm run deploy`.
2. Submit a test photo and confirm the `/api/gemini/analyze-photo` response contains `"provider": "<selected-id>"`.
3. Results are cached per image **and provider** for 30 minutes, so switching never serves the previous provider's verdict.
4. If the selected provider is missing its credential, the response is `{ ok: false, skipped: true, diagnostic: "<VAR> is not configured" }` — read the `diagnostic` to see exactly which variable to set.

---

## Step 4: Deploy Frontend & API to Cloudflare Workers (OpenNext)

The app is built with `@opennextjs/cloudflare` and deployed as a Worker named `ayos-report` (`wrangler.jsonc`). Workers are on the Free plan (`100,000` requests/day, `10 ms` CPU per request, `50` subrequests per request). There is no Pages project to create.

### Option A: Manual Deploy (from your machine)
1. Install dependencies: `pnpm install`.
2. Log in once: `pnpm exec wrangler login`.
3. Copy `.env.example` values into Worker secrets (server-only keys, never in `wrangler.jsonc`):
   - `pnpm exec wrangler secret put SUPABASE_SERVICE_ROLE_KEY`
   - `pnpm exec wrangler secret put GEMINI_API_KEY`
   - `pnpm exec wrangler secret put DEVICE_AUTH_SECRET`
   - `pnpm exec wrangler secret put TURNSTILE_SECRET_KEY`
   - `pnpm exec wrangler secret put CRON_SECRET`
   - `pnpm exec wrangler secret put R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`
   - Optional: `OPENAI_API_KEY`, `CSAM_*` variables (Step 3)
   - Optional: `pnpm exec wrangler secret put OPENROUTER_API_KEY` — only when `IMAGE_VISION_PROVIDER="openrouter"` (Step 3.1)
   - Workers AI needs **no secret**; it uses the `AI` binding declared in `wrangler.jsonc` (Step 3.1)
4. Set non-secret variables in `wrangler.jsonc` under `vars` (or the dashboard; `keep_vars: true` keeps dashboard-set vars through `wrangler deploy`): `SUPABASE_URL`, `APP_URL` = `https://ayos-report.<your-subdomain>.workers.dev`, `MAX_DAILY_REPORTS`, `MAX_STORAGE_BYTES`, `MAX_REPORTS_PER_IP_24H`, `FORCE_READ_ONLY`, `OFFLOAD_DUMMY_DATA`, `IMAGE_VISION_PROVIDER`, `OPENROUTER_MODEL`, `WORKERS_AI_VISION_MODEL`, `GEMINI_VISION_MODEL`, `GEMINI_VISION_FALLBACK_MODEL`, `HANDLE_RESTORE_ENABLED` (default `false`; flip to `true` only when the handle-recovery screen ships).
5. Build and deploy: `pnpm run deploy` (runs `opennextjs-cloudflare build` then `opennextjs-cloudflare deploy`).
6. Preview the Workers runtime locally before deploying: `pnpm run preview`.

> **Build-time variables:** `NEXT_PUBLIC_*` values are inlined at build time, so changing them requires a redeploy; dashboard edits do not affect them. Set them in your shell or `.env.local` before running `pnpm run deploy`, not as Worker secrets. `NEXT_PUBLIC_BUILD_ID` is supplied by the workflow from the commit SHA; a manual deploy should pass `NEXT_PUBLIC_BUILD_ID=$(git rev-parse --short=12 HEAD)` so a copied failure report can name the build that produced it (it otherwise reports `dev`).

### Option B: Automated GitHub Actions (`.github/workflows/ci-deploy.yml`)
Add repository secrets: `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `TURNSTILE_SECRET_KEY`, `NEXT_PUBLIC_TURNSTILE_SITE_KEY`, `DEVICE_AUTH_SECRET`, `CRON_SECRET`. The `CLOUDFLARE_API_TOKEN` needs **Workers Scripts: Edit** permission. Add repository **variables** `APP_URL` and `NEXT_PUBLIC_CARTO_API_KEY` (the deploy job hard-fails without either). `SUPABASE_URL` and `NEXT_PUBLIC_TURNSTILE_SITE_KEY` are accepted from **either** context (secret or variable) because neither is actually secret; everything else must be a repository secret. Everything must be **repository-level, not environment-scoped**: the deploy job declares no `environment:`, so environment secrets are invisible to it. Every push to `main` validates `pnpm run check:ci`, pushes Supabase migrations, runs `offload:dummy`, and runs `opennextjs-cloudflare build && opennextjs-cloudflare deploy`. Pull requests to `main` run only the quality gate (no migrations or deploy). Migration `0010_handle_state` ships with that push automatically; it must land before the Worker deploy that writes `handle_states`, which the existing ordering already guarantees.

> The workflow syncs `SUPABASE_SERVICE_ROLE_KEY`, `TURNSTILE_SECRET_KEY`, `DEVICE_AUTH_SECRET`, and `CRON_SECRET` as required secrets, and `R2_*`, `GEMINI_API_KEY`, `OPENAI_API_KEY`, and `OPENROUTER_API_KEY` as optional secrets (skipped when empty). `SUPABASE_URL` is required too, but it is not written as a secret: a Worker cannot bind a var and a secret under one name, so if `SUPABASE_URL` is already a Worker variable (the layout Step 4 asks for) the sync step logs `SUPABASE_URL is already bound on the Worker as a variable; keeping it` and continues instead of failing with `code: 10053`. It is only pushed as a secret on a Worker that has no such variable yet. Each secret write creates and deploys a new Worker version, so a write that arrives while the previous version is still rolling out is refused with `code: 10215` (`… the latest version of your Worker isn't currently deployed`); the step waits 10 s and retries that write up to four attempts instead of failing the run on a settling race. It then checks `/api/health` and fails unless `ok` is `true` **and** the reported `build` equals the pushed commit short-SHA, so a skipped or half-finished deploy cannot report success. A skipped deploy names its cause in the job's annotations (every empty runtime secret, Cloudflare credential and the three Supabase migration values get one annotation each); after adding a secret, re-run the deploy with `workflow_dispatch` rather than pushing an empty commit — a dispatch deploys and migrates exactly like a push to `main`. Requires the repository variable `APP_URL`. For local manual deploys, set secrets with `wrangler secret put`.

### Pages Retirement
If an earlier `ayos-report` Cloudflare Pages project exists, delete it after the Worker is live so there is one deployment to manage. Delete any `*.pages.dev` Turnstile hostnames and R2 CORS origins once you have confirmed the Worker URL.

---

## Step 5: Configure Background Sync & 90-Day Compaction Workers

`.github/workflows/cron-maintenance.yml` runs two lightweight scheduled jobs for free:
1. **Every 5 minutes (`sync-feed`)**: calls `GET $APP_URL/api/cron/sync-feed` with `Authorization: Bearer $CRON_SECRET` to refresh `/cdn/reports.json`.
2. **Daily (`compact-media`)**: executes `scripts/compact-media.mjs` (using `sharp`) to downscale photos from reports marked `RESOLVED` for **> 90 days** to `480px` WebP (`quality: 60`) **in place** using exact existing R2 keys—never deleting civic history—then refreshes `reports.json` and reclaims `image_bytes` headroom.

Add these GitHub repository **Variables** and **Secrets**:
- Variable: `APP_URL` = `https://ayos-report.<your-subdomain>.workers.dev`
- Secrets: `CRON_SECRET`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`

---

## Step 6: Instant Zero-Code Scaling & Custom Domain Upgrade

### Raising Quotas Instantly (~15s Propagation)
To lift limits immediately without redeploying code, run SQL in Supabase **SQL Editor**:
```sql
INSERT INTO public.system_config (key, value) VALUES
  ('limits', '{"max_daily_reports": 1000, "max_storage_bytes": 8589934592, "max_reports_per_ip_24h": 5, "force_read_only": false}'::jsonb)
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW();
```
The app reads only the `limits` row, using snake_case keys. Spike keys (`spike_window_minutes`, `spike_burst_writes_threshold`, `spike_distinct_ip_threshold`, `spike_soft_daily_ratio`, `spike_soft_storage_ratio`, `spike_rejection_threshold`) can be added to the same JSON object. Keep `max_storage_bytes` at or below `8589934592` (8 GB), the Free-tier budget ceiling. Omitted keys fall back to the environment values.
Active clients poll `/api/system-status` (`s-maxage=15`) on window focus and before submit, unlocking within ~15 seconds.

### Attaching a Custom Domain + Self-Hosted `.pmtiles` (Zero-Code Switch)
Once you attach a custom domain to Cloudflare and link an R2 custom domain (e.g., `https://assets.yourdomain.ph`):
1. Upload a Philippines `.pmtiles` extract (e.g., from Protomaps) to R2 as `map.pmtiles`.
2. Update R2 CORS `AllowedOrigins` to include `https://yourdomain.ph`.
3. Update two variables in `wrangler.jsonc` (`vars`) or the dashboard, then redeploy once:
   - `NEXT_PUBLIC_ASSETS_BASE_URL` = `"https://assets.yourdomain.ph"`
   - `NEXT_PUBLIC_PMTILES_URL` = `"https://assets.yourdomain.ph/map.pmtiles"`
Public photos, `reports.json`, and `.pmtiles` vector tiles now serve directly from Cloudflare's R2 CDN with **zero Worker invocations**.

---

## Step 7: Verify Live Deployment

1. Check `https://<your-domain>/api/health` → confirm `ok: true`, `database: "supabase"`, `storage: "r2"`, `turnstile: "enabled"`, `dummyData: "offloaded"`.
2. Check `https://<your-domain>/api/system-status` → confirm `canSubmit: true`, `readOnly: false`.
3. Check `https://<your-domain>/cdn/reports.json` → confirm `200 OK` JSON array with `Cache-Control: public, s-maxage=300, stale-while-revalidate=600`.
4. Submit a test photo and verify in Network DevTools that the uploaded image is compressed WebP (`< 150 KB`), EXIF-stripped after coordinate extraction, `PUT` directly to R2, and rendered via `/cdn/reports/...`.
5. Confirm the active vision provider: the `/api/gemini/analyze-photo` response should include `"provider": "<id>"` matching `IMAGE_VISION_PROVIDER` (see Step 3.1).
6. Submit once and confirm **no alias prompt appears**: the report is attributed to the derived handle (`word-nnnnnn`, e.g. `bayani-482913`) shown in **Activity**.
7. In DevTools, delete only the `civicreporter_dev_token` cookie and reload: the device stays verified (the cookie is re-attached by `GET /api/device/session`, seeded from the `localStorage` + IndexedDB mirror) and no new Turnstile impression is required.
8. In DevTools → Network, confirm `GET /api/device/handle-state` returns your saved filter presets/activity after a submission, and that `POST` round-trips them.

---

## Cost vs. Traffic Spike Protection Analysis

| Layer | Free Tier Ceiling | Viral Spike Defense Mechanism | Residual Exposure |
| :--- | :--- | :--- | :--- |
| **Static Read Feed & Media (`/cdn/*`)** | Cloudflare R2: `10 GB` storage, `1M` Class A / `10M` Class B ops/mo, **$0 egress** | `/cdn/[...key]` wraps R2 fetches in Cloudflare Workers' `caches.default` Cache API (`s-maxage=86400` photos, `s-maxage=300` `reports.json`). Repeated edge POP hits bypass R2 & Worker compute, reducing Worker requests per viewer. | Extreme global viral spikes could exhaust the `100,000/day` Workers Free request quota and return errors until the next UTC day, unless Workers Paid ($5/mo) is active. Spike throttling (Stage 1/2) limits writes but does not cap read requests. |
| **Map Tiles & Geocoding** | Carto raster tiles / R2 custom domain `.pmtiles` (no per-request billing) | Zero browser Nominatim requests (reverse-geocoding runs once at write time on `POST /api/reports`). Leaving `NEXT_PUBLIC_PMTILES_URL` unset on `*.workers.dev` uses free Carto raster tiles instead of firing 30+ `.pmtiles` range requests per pan against the `100k/day` Worker request quota; `leaflet.markercluster` prevents DOM lag at high pin density. | None on read paths; write-time Nominatim fails open cleanly with Philippine bounding-box labels. |
| **Write Compute & Database (Supabase Free)** | Supabase Free: `500 MB` DB, `5 GB` egress | Public Explore feed reads `reports.json` instead of querying Postgres. Every write (`POST /api/reports`, `POST /api/reports/[id]/fix`, `POST /api/uploads/presign`) validates Turnstile + IP ledger (`MAX_REPORTS_PER_IP_24H=3`) + `MAX_DAILY_REPORTS=250` + `MAX_STORAGE_BYTES=8 GB`. The daily cap alone only tightens limits (Stage 1: still open, per-IP cap drops to 1). Full **Read-Only Mode** (`429 QUOTA_REACHED`) engages when the daily cap combines with burst, distributed-IP, storage-pressure, or abuse-rejection signals, or when storage reaches `MAX_STORAGE_BYTES` or `FORCE_READ_ONLY=true`. Reads stay 100% online. | Upvotes (`/verify`) remain lightweight idempotent updates during Read-Only Mode; heavy DB write flooding is capped by `API_RATE_LIMITS` and IP rate limits. The handle session snapshot (`handle_states`) adds one small JSONB read on load and one debounced upsert (~2 s) per state change, capped at 50 presets / 200 activity events / 500 ids per set, so it stays negligible against the `500 MB` Free database. |
| **Storage Stock Accumulation** | `10 GB` R2 Free (`MAX_STORAGE_BYTES=8 GB` circuit breaker) | Browser WebP compression (`<=1200px`, `<150 KB`, max 2 photos/report) caps baseline growth (~300 KB/report max). Daily compaction worker downscales >90d resolved photos to `480px` WebP (`quality: 60`) in place, reclaiming `image_bytes` headroom without ever deleting historical civic records. | Storage pressure at 85% of `MAX_STORAGE_BYTES` (`SPIKE_SOFT_STORAGE_RATIO`) enters Stage 1. The hard ceiling at 100% of `MAX_STORAGE_BYTES` (`8 GB`) freezes new photo uploads so zero overage charges can occur. |

### Final Verdict: Will this configuration prevent infrastructure costs when traffic significantly increases?

**Yes — with one explicit distinction around the Workers Free `100,000` requests/day cap:**
1. **Zero surprise billing (`$0` overage risk):** Supabase Free, Cloudflare Workers Free, Cloudflare Turnstile Free, and Cloudflare R2 with the `8 GB` storage circuit breaker + `250/day` report cap + client WebP compression + Turnstile/IP gatekeepers **physically prevent metered database, bandwidth egress, AI, or object-storage bills from spiking** during a 100x traffic surge. When quotas fill, the platform enters **Read-Only Mode** gracefully instead of scaling into paid overages.
2. **Survivability at 100x traffic:** Because public browsing reads `reports.json` and photos through edge cache (`caches.default`) and geocoding/clustering require zero backend DB calls, a massive read spike does **not** overload Supabase or R2 egress. If a viral spike exceeds Workers Free `100,000` requests/day, Cloudflare returns errors for the rest of that UTC day rather than billing you (Workers Free has no overage charges). Attaching a **custom domain directly to R2** serves static media, `reports.json`, and `.pmtiles` reads without Worker invocations.
3. **AI provider caps (`$0` risk):** the switchable vision provider (Step 3.1) cannot create spend on its own — Gemini, OpenRouter, and Workers AI all stop at their free-tier ceilings, and photo analysis fails open when a provider is unavailable. OpenRouter free is capped at **50 requests/day** (1,000 after a one-time ≥10 credit purchase) and Workers AI at **10,000 Neurons/day** (~700–800 scans). Neither bills you unless you explicitly upgrade the account.
