# AyosReport Deployment Guide (Cloudflare Pages + Functions · Cloudflare R2 · Supabase Free · Leaflet)

This guide deploys **AyosReport** on the viral-hardened, zero-egress architecture:

- **Frontend & API**: Cloudflare Pages + Functions (`@cloudflare/next-on-pages`)
- **Photo Storage & Static Feed**: Cloudflare R2 + edge-cached `/cdn/[...key]` proxy (`caches.default`)
- **Database**: Supabase Free (Postgres + Row Level Security)
- **Map UI**: Existing Leaflet UI (Carto raster tiles on `*.pages.dev`, optional zero-egress Protomaps `.pmtiles` on R2 once a custom domain is attached)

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
   - Cloudflare Pages: **Settings → Environment Variables** (Production and Preview) as `DEVICE_AUTH_SECRET`
3. Optional: if you leave it blank, the app derives a key from `TURNSTILE_SECRET_KEY` / `SUPABASE_SERVICE_ROLE_KEY`. Setting it explicitly is recommended so rotating those keys does not invalidate device sessions.

### `CRON_SECRET` (Bearer token for `/api/cron/*`)
1. Generate a random 32+ character value using the same commands as above (for example, `openssl rand -hex 32`).
2. Store it in three places, using the **same value** each time:
   - Local: `.env.local` as `CRON_SECRET="<value>"`
   - Cloudflare Pages: **Settings → Environment Variables** (Production and Preview) as `CRON_SECRET`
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
         "https://*.pages.dev",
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
4. **Do NOT enable `*.r2.dev` public traffic in production** — keep `NEXT_PUBLIC_ASSETS_BASE_URL="/cdn"` while on `*.pages.dev`. All public reads (`/cdn/reports.json` and `/cdn/reports/...`) route through `/app/cdn/[...key]/route.ts`, which wraps R2 fetches in Cloudflare Workers' `caches.default` Cache API so repeat reads hit the edge POP before burning R2 Class B operations or Worker compute.

---

## Step 3: Set Up Cloudflare Turnstile & Content Safety

1. In Cloudflare Dashboard → **Turnstile → Add Widget**:
   - Hostnames: `<your-project>.pages.dev`, your custom domain, and *(optional for local testing)* `localhost`.
   - Mode: **Managed**.
2. Copy:
   - `NEXT_PUBLIC_TURNSTILE_SITE_KEY`
   - `TURNSTILE_SECRET_KEY`
3. *(Optional)* Add `OPENAI_API_KEY` for fail-open `/v1/moderations` (`omni-moderation-latest`) fallback and `CIVICREPORTER_CSAM_HASH_BLOCKLIST` for local SHA-256 digest blocking.
4. *(Optional Auto-Activated)* **Cloudflare CSAM 451 Scanner & Legal Preservation Pipeline**:
   - Once you attach a proxied custom domain to R2 (e.g., `https://assets.yourdomain.ph`) and enable **Security → CSAM Scanning Tool** in Cloudflare, set:
     - `CLOUDFLARE_CSAM_PROBE_BASE_URL` = `"https://assets.yourdomain.ph"` *(or set `CLOUDFLARE_CSAM_SCAN_ENABLED="true"` alongside `R2_PUBLIC_BASE_URL`)*
     - `CSAM_ADMIN_SECRET` *(32+ char random secret for `GET /api/internal/csam-incidents` and `/api/internal/csam-incidents/[id]?format=markdown` via `Authorization: Bearer $CSAM_ADMIN_SECRET`)*
     - `CSAM_WEBHOOK_SECRET` *(shared HMAC secret for the Email Worker alert trigger)*
     - *(Optional)* `CSAM_OPERATOR_NAME`, `CSAM_OPERATOR_EMAIL`, `CSAM_LEGAL_ENTITY` for RA 11930 / RA 10175 Sec. 13 / RA 9775 filing templates.
   - To enable post-submission email alert takedowns at **$0/month** on Cloudflare's free Email Routing tier, deploy `workers/csam-email-worker` (`wrangler secret put CSAM_WEBHOOK_SECRET`, `wrangler deploy`) and route your Cloudflare CSAM alert recipient address to that Email Worker. When these variables are omitted, the upload pipeline defaults to standard inline/R2 behavior cleanly.

---

## Step 4: Deploy Frontend & API to Cloudflare Pages + Functions

### Option A: Cloudflare Pages Git Integration
1. Push your repository to GitHub (`main` branch).
2. In Cloudflare Dashboard → **Workers & Pages → Create → Pages → Connect to Git**.
3. Configure Build Settings:
   - **Framework preset**: Next.js (or None)
   - **Build command**: `pnpm run offload:dummy && npx @cloudflare/next-on-pages@1`
   - **Build output directory**: `.vercel/output/static`
   - **Node version env var**: `NODE_VERSION` = `24.13.1` *(matches `.nvmrc`)*
4. Under **Settings → Functions → Compatibility Flags**, enable **`nodejs_compat`** for both Production and Preview.
5. Configure **Environment Variables** (Production & Preview):
   - **Database & AI**:
     - `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`
     - `GEMINI_API_KEY` *(used server-side by `/api/gemini/suggest-agency` with 10s+ deadline)*
     - `OPENAI_API_KEY` *(optional; server-side image safety net via `/v1/moderations`. Omit it and the check fails open cleanly)*
     - `DEVICE_AUTH_SECRET` *(32+ char random secret)*
     - `OFFLOAD_DUMMY_DATA` = `"true"`
     - `NEXT_PUBLIC_OFFLOAD_DUMMY_DATA` = `"true"`
   - **R2 & Edge Proxy**:
     - `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`
     - `NEXT_PUBLIC_ASSETS_BASE_URL` = `"/cdn"`
     - `NEXT_PUBLIC_REPORTS_FEED_URL` = `"/cdn/reports.json"`
     - Leave `NEXT_PUBLIC_PMTILES_URL` **unset** on `*.pages.dev` *(Leaflet defaults to free `CARTO_LIGHT_TILE_URL` raster tiles so panning does not send 30+ range requests per viewport against the 100k/day Function quota)*
   - **Circuit Breakers & Anti-Bot**:
     - `NEXT_PUBLIC_TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY`
     - `MAX_DAILY_REPORTS` = `"250"`
     - `MAX_STORAGE_BYTES` = `"8589934592"` *(8 GB ceiling safely below R2's 10 GB free tier)*
     - `MAX_REPORTS_PER_IP_24H` = `"3"`
     - `FORCE_READ_ONLY` = `"false"`
     - `CRON_SECRET` *(random 32+ char bearer secret)*

### Option B: Automated GitHub Actions (`.github/workflows/ci-deploy.yml`)
Add repository secrets (`CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `SUPABASE_ACCESS_TOKEN`, `SUPABASE_PROJECT_REF`, `SUPABASE_DB_PASSWORD`, `NEXT_PUBLIC_TURNSTILE_SITE_KEY`) and repository variable `CF_PAGES_PROJECT_NAME`. Every push to `main` validates `pnpm run check:ci`, pushes Supabase migrations, runs `offload:dummy`, builds with `@cloudflare/next-on-pages`, and deploys to Cloudflare Pages. Pull requests to `main` run only the quality gate (no migrations or deploy).

---

## Step 5: Configure Background Sync & 90-Day Compaction Workers

`.github/workflows/cron-maintenance.yml` runs two lightweight scheduled jobs for free:
1. **Every 5 minutes (`sync-feed`)**: calls `GET $APP_URL/api/cron/sync-feed` with `Authorization: Bearer $CRON_SECRET` to refresh `/cdn/reports.json`.
2. **Daily (`compact-media`)**: executes `scripts/compact-media.mjs` (using `sharp`) to downscale photos from reports marked `RESOLVED` for **> 90 days** to `480px` WebP (`quality: 60`) **in place** using exact existing R2 keys—never deleting civic history—then refreshes `reports.json` and reclaims `image_bytes` headroom.

Add these GitHub repository **Variables** and **Secrets**:
- Variable: `APP_URL` = `https://<your-project>.pages.dev`
- Secrets: `CRON_SECRET`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`

---

## Step 6: Instant Zero-Code Scaling & Custom Domain Upgrade

### Raising Quotas Instantly (~15s Propagation)
To lift limits immediately without redeploying code, run SQL in Supabase **SQL Editor**:
```sql
INSERT INTO public.system_config (key, value) VALUES
  ('MAX_DAILY_REPORTS', '1000'),
  ('MAX_STORAGE_BYTES', '21474836480'),
  ('MAX_REPORTS_PER_IP_24H', '5'),
  ('FORCE_READ_ONLY', 'false')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW();
```
Active clients poll `/api/system-status` (`s-maxage=15`) on window focus and before submit, unlocking within ~15 seconds.

### Attaching a Custom Domain + Self-Hosted `.pmtiles` (Zero-Code Switch)
Once you attach a custom domain to Cloudflare and link an R2 custom domain (e.g., `https://assets.yourdomain.ph`):
1. Upload a Philippines `.pmtiles` extract (e.g., from Protomaps) to R2 as `map.pmtiles`.
2. Update R2 CORS `AllowedOrigins` to include `https://yourdomain.ph`.
3. Update two Cloudflare Pages env vars and redeploy once:
   - `NEXT_PUBLIC_ASSETS_BASE_URL` = `"https://assets.yourdomain.ph"`
   - `NEXT_PUBLIC_PMTILES_URL` = `"https://assets.yourdomain.ph/map.pmtiles"`
Public photos, `reports.json`, and `.pmtiles` vector tiles now serve directly from Cloudflare's static R2 CDN cache with **zero Pages Function invocations**.

---

## Step 7: Verify Live Deployment

1. Check `https://<your-domain>/api/health` → confirm `ok: true`, `database: "supabase"`, `storage: "r2"`, `turnstile: "enabled"`, `dummyData: "offloaded"`.
2. Check `https://<your-domain>/api/system-status` → confirm `canSubmit: true`, `readOnly: false`.
3. Check `https://<your-domain>/cdn/reports.json` → confirm `200 OK` JSON array with `Cache-Control: public, s-maxage=300, stale-while-revalidate=600`.
4. Submit a test photo and verify in Network DevTools that the uploaded image is compressed WebP (`< 150 KB`), EXIF-stripped after coordinate extraction, `PUT` directly to R2, and rendered via `/cdn/reports/...`.

---

## Cost vs. Traffic Spike Protection Analysis

| Layer | Free Tier Ceiling | Viral Spike Defense Mechanism | Residual Exposure |
| :--- | :--- | :--- | :--- |
| **Static Read Feed & Media (`/cdn/*`)** | Cloudflare R2: `10 GB` storage, `1M` Class A / `10M` Class B ops/mo, **$0 egress** | `/cdn/[...key]` wraps R2 fetches in Cloudflare Workers' `caches.default` Cache API (`s-maxage=86400` photos, `s-maxage=300` `reports.json`). On `*.pages.dev`, repeated edge POP hits bypass R2 & Worker compute, stretching the `100k/day` Pages Function free quota ~20x. Attaching a custom R2 domain later drops static read Function invocations to **0**. | Extreme global viral spikes (`> ~2M` edge cache misses/uncached page hits in 24h while still on `*.pages.dev`) could exhaust the 100k/day Pages Function free quota and return temporary `429`/Worker limit errors unless Workers Paid ($5/mo) or a custom R2 domain is active. |
| **Map Tiles & Geocoding** | Carto raster tiles / R2 custom domain `.pmtiles` (no per-request billing) | Zero browser Nominatim requests (reverse-geocoding runs once at write time on `POST /api/reports`). Leaving `NEXT_PUBLIC_PMTILES_URL` unset on `*.pages.dev` uses free Carto raster tiles instead of firing 30+ `.pmtiles` range requests per pan against the `100k/day` Function quota; `leaflet.markercluster` prevents DOM lag at high pin density. | None on read paths; write-time Nominatim fails open cleanly with Philippine bounding-box labels. |
| **Write Compute & Database (Supabase Free)** | Supabase Free: `500 MB` DB, `5 GB` egress | Public Explore feed reads `reports.json` instead of querying Postgres. Every write (`POST /api/reports`, `POST /api/reports/[id]/fix`, `POST /api/uploads/presign`) validates Turnstile + IP ledger (`MAX_REPORTS_PER_IP_24H=3`) + `MAX_DAILY_REPORTS=250` + `MAX_STORAGE_BYTES=8 GB`. Once tripped, the app transitions cleanly into **Read-Only Mode** (`429 QUOTA_REACHED`), freezing writes while keeping reading/browsing 100% online. | Upvotes (`/verify`) remain lightweight idempotent updates during Read-Only Mode; heavy DB write flooding is capped by `API_RATE_LIMITS` and IP rate limits. |
| **Storage Stock Accumulation** | `10 GB` R2 Free (`MAX_STORAGE_BYTES=8 GB` circuit breaker) | Browser WebP compression (`<=1200px`, `<150 KB`, max 2 photos/report) caps baseline growth (~300 KB/report max). Daily compaction worker downscales >90d resolved photos to `480px` WebP (`quality: 60`) in place, reclaiming `image_bytes` headroom without ever deleting historical civic records. | Hard storage ceiling (`8 GB`) freezes new photo uploads automatically at 80% of free tier so zero overage charges can occur. |

### Final Verdict: Will this configuration prevent infrastructure costs when traffic significantly increases?

**Yes — with one explicit distinction around Cloudflare's `*.pages.dev` Function invocation cap:**
1. **Zero surprise billing (`$0` overage risk):** Supabase Free, Cloudflare Pages Free, Cloudflare Turnstile Free, and Cloudflare R2 with the `8 GB` storage circuit breaker + `250/day` report cap + client WebP compression + Turnstile/IP gatekeepers **physically prevent metered database, bandwidth egress, AI, or object-storage bills from spiking** during a 100x traffic surge. When quotas fill, the platform enters **Read-Only Mode** gracefully instead of scaling into paid overages.
2. **Survivability at 100x traffic:** Because public browsing reads `reports.json` and photos through edge cache (`caches.default`) and geocoding/clustering require zero backend DB calls, a massive read spike does **not** overload Supabase or R2 egress. If a viral spike exceeds Cloudflare Pages' `100,000` free Function invocations/day while still on `*.pages.dev` (with no credit card/paid plan attached), Cloudflare hard-caps excess uncached Function hits rather than billing you—and attaching a **custom domain directly to R2** eliminates Function invocations for all static media, `reports.json`, and `.pmtiles` reads completely.
