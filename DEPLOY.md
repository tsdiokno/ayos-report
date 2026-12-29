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
   - GitHub: **Repository → Settings → Secrets and variables → Actions → New repository secret** named `CRON_SECRET` (used by `.github/workflows/cron-compact-media.yml`; the Workers cron trigger reads the Worker secret of the same name)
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
   13. `supabase/migrations/0013_report_city_code.sql` *(adds the nullable `city_code` PSGC routing key to `reports`, used by agency dispatch)*
   14. `supabase/migrations/0013_fix_evidence.sql` *(extends `report_fix_votes` with the deterministic fix-evidence ledger columns)*
   15. `supabase/migrations/0014_dispatch_ledger.sql` *(creates the RLS-locked `dispatch_ledger` that claims each outbound agency e-mail and enforces the delivery caps)*
   16. `supabase/migrations/0015_followup_dispatch.sql` *(adds `ip_prefix_hash` to `report_verifications` and upgrades `dispatch_ledger` to one claim per `(report_id, milestone)` for confirmation-milestone follow-ups — run after 0014)*
   17. `supabase/migrations/0016_dispatch_bounce.sql` *(creates the RLS-locked `dispatch_bounces` that records Resend bounce/complaint events from the signed webhook — read by the weekly agency-contact refresh, Step 3.3)*
   18. `supabase/migrations/0018_identity_keys.sql` *(creates the RLS-locked `accounts` public-key table, adds `device_identities.account_id` + `legacy_alias_hash`, moves the old handle-keyed state table aside as `handle_states_legacy` and creates the account-keyed `handle_states`)*
   19. `supabase/migrations/0019_drop_legacy_identity_columns.sql` *(drops the legacy readable `device_identities.username` / `username_normalized` / `locked_at` columns + old index and the `handle_states_legacy` table)*
   20. `supabase/migrations/0020_drop_legacy_alias_hash.sql` *(drops the retired `device_identities.legacy_alias_hash` bridge column + index)*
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

## Step 3.2: Configure Automated Agency Dispatch & Confirmation Follow-Ups (Resend)

When enabled, AyosReport sends **one initial e-mail** to the responsible agency office as soon as a report is stored, plus **confirmation-milestone follow-ups** when the server-only effective confirmation score crosses **5 → 15 → 45** after **24 h → 72 h → 7 d** from report creation. Follow-ups are triggered **only** by a new “I saw this too” confirmation (`POST /api/reports/[id]/verify`), never by fix votes, reads or a timer. The feature is **off by default**, has exactly one provider (`resend`, no cross-provider fallback), skips rather than queues when a delivery cap is reached, and never blocks or fails a citizen’s submission or vote.

Required schema: migrations **`0014_dispatch_ledger.sql`** and **`0015_followup_dispatch.sql`** from Step 1 must be applied before turning the flag on.

### 1. Verify a sending domain in Resend
1. Create a [Resend](https://resend.com) account and open **Domains → Add Domain**.
2. Enter a domain or subdomain you can DNS-edit (for example `reports.yourdomain.ph` or `oneayos.0828.studio`).
3. Add the DNS records Resend shows at your DNS provider (SPF `TXT`, DKIM `TXT`, and the `MX` record if you also want to receive mail on that subdomain). Wait until Resend shows the domain as **Verified**.
4. Add a DMARC record so Philippine government mail filters trust the sender: a `TXT` record named `_dmarc.<your-sending-subdomain>` (or `_dmarc`) with a value such as `v=DMARC1; p=quarantine; rua=mailto:dmarc@yourdomain.ph`.
5. Create an API key under **API Keys → Create API Key** with sending access (ideally restricted to the verified domain).

### 2. Set a monitored reply inbox
1. Decide where agencies land when they reply (for example a Cloudflare Email Routing address forwarding to your team inbox, or any monitored mailbox).
2. Set that address as `AGENCY_DISPATCH_REPLY_TO`. Replies are not parsed by the app — this is simply a monitored human inbox. The CSAM alert Email Worker (`workers/csam-email-worker`) is unrelated and does not need to change.

### 3. Set the Worker secret and variables
1. Store the Resend key as a Worker secret (never in `wrangler.jsonc` `vars`, never with `NEXT_PUBLIC_`):
   ```bash
   pnpm exec wrangler secret put RESEND_API_KEY
   ```
2. Set the non-secret runtime variables on the Worker (dashboard **Workers & Pages → ayos-report → Settings → Variables and Secrets**, `wrangler.jsonc` `vars`, or your deployment tooling; `keep_vars: true` keeps dashboard-set values through `wrangler deploy`):
   ```
   AGENCY_DISPATCH_ENABLED="true"
   AGENCY_DISPATCH_PROVIDER="resend"
   AGENCY_DISPATCH_FROM="AyosReport Civic Dispatch <dispatch@reports.yourdomain.ph>"
   AGENCY_DISPATCH_REPLY_TO="dispatch-replies@yourdomain.ph"
   ```
   - `AGENCY_DISPATCH_ENABLED` must be exactly `"true"`; any other value reports `skipped reason=disabled`.
   - `AGENCY_DISPATCH_FROM` must include a recognizable display name and an address on the **verified** Resend domain; the sender parses the bare address inside `<...>`.
   - `AGENCY_DISPATCH_PROVIDER` accepts only `"resend"`. A typo or a missing key/from/reply configuration is reported as `skipped reason=provider` / `reason=missing_env` in the `[dispatch]` log line — nothing is silently sent from another vendor.
   - **GitHub Actions deploys (Step 4, Option B):** the migration runner (`scripts/apply-supabase-migrations.mjs`) applies migrations `0014`/`0015` automatically, but the workflow does **not** sync `RESEND_API_KEY` or the `AGENCY_DISPATCH_*` variables. Set them once directly on the Worker (dashboard or `pnpm exec wrangler secret put`) after the first deploy; `keep_vars: true` preserves the variables on later deploys, and the secret persists.

### 4. Local development
1. Add the same values to `.env.local` (copy the names from `.env.example`).
2. With `SUPABASE_URL` blank, the dispatch ledger lives in `.civicreporter-db/database.json` (`dispatchLedger`). Demo/seed reports are always skipped (`reason=demo`), so local testing needs a real (non-demo) report.

### 5. Verify dispatch after deploy
1. Start a live log tail: `pnpm exec wrangler tail`.
2. Submit a test report with a real photo. Expect exactly one server line like:
   ```
   [dispatch] report=<ID> agency=... tier=... outcome=sent ms=...
   ```
   and one row in Supabase:
   ```sql
   select report_id, agency_email, milestone, kind, created_at
   from public.dispatch_ledger
   order by created_at desc limit 20;
   ```
   The initial row has `milestone = 0` and `kind = 'initial'`. The agency inbox should receive one plain-text e-mail with the report summary, map/permalink links, and the evidence-card image attached.
3. Outcome values you might see and what they mean:
   - `skipped reason=disabled` (flag off), or `reason=missing_env` / `reason=provider` (key, sender address, or provider name misconfigured).
   - `skipped reason=stale` — the report is older than the 1-hour initial-dispatch window.
   - `skipped reason=no_card` — the client could not rasterise an evidence card within the byte cap (`DISPATCH_CARD_MAX_BYTES`).
   - `skipped reason=agency_rate_limited` / `global_rate_limited` — delivery caps: 3/hour and 15/day per recipient address, 80/day app-wide (constants in `lib/constants.ts`; stays under Resend Free’s 100 e-mails/day). Capped reports are still live; they are skipped, never queued.
   - `skipped reason=already_dispatched` — the ledger already holds that `(report, milestone)` claim (retries are harmless).
   - `ledger=fail_open:<Cause>` — the ledger was unreachable; the initial mail is still sent (fail-open), while a follow-up is skipped (`reason=ledger_unavailable`) so it can never send unclaimed.
4. Check the confirmation-vote path for follow-ups:
   - Follow-ups require the report to be at least 24 h old and to have at least 5 stored confirmations before the first check even runs; each confirmation contributes at most `Δt / 180 s` against the previous row, and each salted network prefix (`/24` IPv4, `/48` IPv6) contributes at most 2 effective confirmations. Milestones are 5 / 15 / 45 with floors 24 h / 72 h / 7 d from report creation.
   - On a qualifying confirmation vote, the verify route schedules the send with the Worker’s `ctx.waitUntil` so the voter is not delayed; the log shows `[dispatch] report=... kind=followup milestone=<5|15|45> outcome=sent`, and `dispatch_ledger` gains a row with that `milestone` and `kind = 'followup'`. Confirmations are stored in `report_verifications` (with `ip_prefix_hash`); you can inspect them with:
     ```sql
     select report_id, client_id, created_at, ip_prefix_hash
     from public.report_verifications
     where report_id = '<REPORT_ID>'
     order by created_at;
     ```
   - Undoing a confirmation never sends a follow-up, and an already-claimed milestone never re-sends. Missing the initial dispatch (for example because it was rate-capped) does not block a later follow-up — the follow-up e-mail is self-contained.

### 6. Troubleshooting
- **`http_403` / `http_422`** in `[dispatch] ... outcome=failed` — Resend rejected the request; usually the domain is not verified or the `From` address is not on the verified domain. Check the bounded `detail` in the Resend dashboard / Worker logs.
- **`timeout` / `network`** — the provider did not answer inside `DISPATCH_SEND_TIMEOUT_MS` (8 s); the report is already saved and the outcome is logged only.
- **No `[dispatch]` line at all** — the client could not build or send the evidence card; check the browser console for `[dispatch] client outcome=...` and confirm the dispatch route is reachable.
- **Follow-up never sends** — verify `report_verifications` has rows with timestamps and (after migration 0015) `ip_prefix_hash` values, that the effective score can actually reach 5 (spaced confirmations from at least 3 distinct prefixes, not a same-minute burst), and that 24 h have elapsed since `reports.created_at`.

### 7. Bounce webhook (Resend → `/api/internal/dispatch-bounce`)
Resend reports every bounce and spam complaint as a signed webhook event. The app records the two events that mean "this agency inbox cannot receive our mail" — `email.bounced` and `email.complained` — in the `dispatch_bounces` table (migration **`0016_dispatch_bounce.sql`**), and the weekly contact refresh (Step 3.3) reads that table to flag the matching registry entry for a re-check. Nothing in the dispatch path changes: the initial e-mail is still sent once, and a bounce never blocks or retries a report.

Setup (one dashboard step plus one Worker secret; the ordered checklist for the whole feature is **Step 3.3 §0** below):
1. Apply migration `0016_dispatch_bounce.sql` (Step 1).
2. In the Resend dashboard open **Webhooks → Add Endpoint**:
   - Endpoint URL: `https://<your-domain>/api/internal/dispatch-bounce`
   - Events: `email.bounced` and `email.complained` only (any other event type the endpoint receives is answered `200 { ignored: true }` and never stored).
3. Copy the endpoint's **signing secret** (it starts with `whsec_`) and store it as a Worker secret:
   ```bash
   pnpm exec wrangler secret put RESEND_WEBHOOK_SECRET
   ```
   Also add it to `.env.local` as `RESEND_WEBHOOK_SECRET="whsec_…"` for local testing. There is nothing to set in `wrangler.jsonc` and no code redeploy is needed — the secret is live on the Worker as soon as `wrangler secret put` finishes.
4. Verify:
   - Send a test event from the Resend webhook page (or submit a report to a known-bad address) while running `pnpm exec wrangler tail`. Expect one line:
     ```
     [dispatch] webhook type=email.bounced bounce=Permanent stored=1 skipped=0
     ```
     and one row in Supabase:
     ```sql
     select message_id, agency_email, event_type, bounce_type, bounce_subtype, created_at
     from public.dispatch_bounces
     order by created_at desc limit 20;
     ```
   - Unsigned or stale requests answer `401`, an oversized body `400`, and a missing `RESEND_WEBHOOK_SECRET` `503` (nothing is recorded in any of these cases).
   - The insert is idempotent on `(message_id, agency_email)` — Resend retries with the same `svix-id`, so a re-delivered event never duplicates a row.
   - A storage failure answers `500` on purpose, so Resend's own retry re-delivers the event. `error=<code>` in the log line names the cause.
   - The endpoint works regardless of `AGENCY_DISPATCH_ENABLED`; the flag only gates outbound dispatch.

---

## Step 3.3: Keep Agency Contacts Fresh (GitHub Actions + PR Review)

The jurisdiction table that automated dispatch consults (`DISPATCH_RECIPIENTS`, Step 3.2 tier 1–3) is generated from a committed registry, not edited in code:

- **Source of truth:** `data/agency-contacts.json` — one entry per office (`id`, `email`, `scope`, `regionId`/`province`/`cityCode`/`city`, `agencyIds`, `officeName`, `status`, `contactPageUrl`, `source` {url, quote, checkedAt}).
- **Generated table:** `lib/reportDispatch/recipients.data.ts`, produced by `pnpm contacts:build` (`node scripts/build-dispatch-recipients.mjs`). Only entries with `status: "active"` are emitted, so an `unverified` or `needs_check` discovery can never change live routing until a human merges the PR that marks it active. `node scripts/build-dispatch-recipients.mjs --check` exits `1` when the generated file is stale.
- **An empty registry is the default.** With `[]`, `DISPATCH_RECIPIENTS` stays empty and dispatch behaves exactly as it does without this section (LGU / Provincial LGU reports fall to the 8888 default; national and utility agencies use their resolved address). Seeding rows is a separate, reviewed data PR.

### 0. Manual steps checklist (in order)
These are the only human actions; everything else (the weekly run, the candidate checks, the PR) is automated. Resend sending is already live, so the webhook is one dashboard step and one secret.
1. **Deploy the code and migration.** Merge the feature branch to `main`: `.github/workflows/ci-deploy.yml` then runs `pnpm run check:ci`, applies **`supabase/migrations/0016_dispatch_bounce.sql`** via the migration runner (`scripts/apply-supabase-migrations.mjs`), and deploys the Worker including `/api/internal/dispatch-bounce`. *(Manual alternative: run `0016_dispatch_bounce.sql` in Supabase SQL Editor per Step 1, then `pnpm run deploy`.)*
2. **Create the Resend webhook.** Resend dashboard → **Webhooks → Add Endpoint** → URL `https://<your-domain>/api/internal/dispatch-bounce` → events `email.bounced` + `email.complained` → create, then copy its signing secret (`whsec_…`). Full detail and the verification queries are in **Step 3.2 §7**.
3. **Store the webhook secret on the Worker** (and in `.env.local` for local testing):
   ```bash
   pnpm exec wrangler secret put RESEND_WEBHOOK_SECRET
   ```
   No redeploy is required after `wrangler secret put`; the endpoint answers `503` until the secret exists. (`ci-deploy.yml` does not sync this secret — it is a one-time manual step that survives later deploys.)
4. **Enable Actions pull requests.** Repository **Settings → Actions → General → Workflow permissions** → check **"Allow GitHub Actions to create and approve pull requests"**. Without it the weekly job fails at `gh pr create` (`pr_failed`).
5. **Confirm the repository-level secrets** that the weekly job reads (none is new): `GEMINI_API_KEY` (**required**; the preflight skips the run and names it when empty) and, optionally, `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` (already set for Step 5; used to read `dispatch_bounces` — absent them the run notes `bounce source skipped`).
6. **Optional secret/variable:** repository secret `GEMINI_CONTACTS_API_KEY` (dedicated key for the weekly job; falls back to `GEMINI_API_KEY`) and repository variable `GEMINI_CONTACTS_MODEL` (defaults to the text model `gemini-4-hydrogen`, never the photo-check vision model).
7. **First run — dry run.** Actions → **Agency Contacts Refresh** → *Run workflow* → mode `dry-run`. Read the job Summary (candidate list + outcomes); nothing is written. Then run mode `refresh` to confirm the PR path. *(With the registry at `[]` there are 0 candidates and the run is a no-op — expected until rows are seeded.)*
8. **Seed the registry (optional, separate PR).** Add offices to `data/agency-contacts.json` with `"status": "unverified"` and their `contactPageUrl` (or `"active"` with a verified source quote), `pnpm contacts:build`, and merge. The next run checks them and proposes PRs for any confirmed address.
9. **Ongoing (only when a change is proposed):** review the auto PR (Old / New / Source / Quote) and tap **Merge** or close it. Nothing auto-merges and no further setup is needed for that run.

### 1. Weekly refresh (`.github/workflows/agency-contacts.yml`)
- Runs **weekly on Mondays 03:17 UTC (~11:17 PHT)** and on manual `workflow_dispatch` with a `dry-run` / `refresh` mode. A run checks at most **20** candidates, sequentially.
- A registry entry is a candidate when: its `status` is `"needs_check"`, its address appears in `dispatch_bounces` (last 90 days), it has never been checked, or its last check is older than **90 days**.
- For each candidate the script fetches only that entry's `contactPageUrl` (15 s timeout, 400k-char cap, same-host redirects only), extracts the page's own addresses from visible text + `mailto:` hrefs, drops domains with no MX record (DNS-over-HTTPS, keyless), asks Gemini to pick among **those** addresses and quote the sentence where it appears, then enforces the guardrail: the chosen address must be one of the page's extracted addresses and the quote must be a substring of the page's visible text. A failed guardrail changes nothing.
- A change updates the registry, regenerates `recipients.data.ts`, pushes branch `agency-contacts/auto-<YYYY-MM-DD>` and opens a pull request via `gh` showing **Old / New / Source / Quote** per change. Nothing auto-merges — tap Merge if it looks right, Close if not. No change → nothing is committed.

### 2. Repository setup (one time)
1. **Allow Actions to open pull requests:** Settings → **Actions → General → Workflow permissions** → enable **"Allow GitHub Actions to create and approve pull requests"**. Without it `gh pr create` fails and the job ends with `pr_failed` and exit code `1`. On a branch-protected `main`, the merge button is the only manual step.
2. **Secrets** (repository-level, not environment-scoped):
   - `GEMINI_CONTACTS_API_KEY` — **optional, recommended**; a dedicated key for the weekly contact job so its quota stays off the photo-check key/project. Falls back to `GEMINI_API_KEY` when empty.
   - `GEMINI_API_KEY` — required unless `GEMINI_CONTACTS_API_KEY` is set; the same secret the app already uses. The workflow's preflight names it in an annotation and skips the run when both are empty.
   - `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` — optional; already set for Step 5. Used read-only over PostgREST to read `dispatch_bounces`; when absent the run logs `bounce source skipped` and still checks the flagged / never-checked / 90-day candidates.
3. **Variable** `GEMINI_CONTACTS_MODEL` — optional; the Gemini model used to pick a contact. Defaults to the text model (`gemini-4-hydrogen`) in the script, intentionally not the photo-check vision model (`gemini-3.8-flash`). Set it to another text model if that default is unavailable on your key. The batch stops after two consecutive Gemini failures (upstream 429/5xx, timeout, network, key/model error), leaving unchecked entries due for the next run.
4. **No `pnpm install` runs in this workflow** — the generator and the refresh script are pure Node (`node-version-file: '.nvmrc'`), so the job costs a few minutes of the free Actions tier per week. The "last checked" timestamps live in an `actions/cache` entry (`agency-contacts-state-*`, `CONTACTS_STATE_FILE=.cache/agency-contacts-state.json`), not in git; if the cache is evicted the next run simply checks everything once (still bounded by the 20-candidate cap).
5. **`GITHUB_TOKEN` PRs do not trigger other workflows**, so this job runs `node scripts/build-dispatch-recipients.mjs --check` itself before refreshing. The auto PR is a data + generated-file diff; review it by eye.

### 3. Operating it
- **First run:** Actions → **Agency Contacts Refresh** → *Run workflow* → mode `dry-run`. The job Summary lists every candidate and its outcome (`change`, `unchanged`, `no_candidate`, `rejected`, `failed`); proposed changes print the exact PR body. Then run mode `refresh`.
- **Flag an entry:** set `"status": "needs_check"` on it in `data/agency-contacts.json` and run the workflow — it is a candidate regardless of its last check.
- **Add a new office:** append an entry with `"status": "unverified"` and a `contactPageUrl`; it is checked as `never_checked`, and a confirmed address arrives as a PR that marks it `active`.
- **Log lines:** one `[agency-contacts] id=<entry> reason=<why> outcome=<kind> detail=<reason>` line per candidate, plus `done candidates=N changes=M`.
- **Costs:** GitHub Actions free tier (weekly, minutes), Gemini free tier (≤ 20 short calls per run), keyless DNS-over-HTTPS, Supabase free tier (one narrow select per run).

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
   - Optional: `pnpm exec wrangler secret put RESEND_API_KEY` — only when automated agency dispatch is enabled (Step 3.2)
   - Optional: `pnpm exec wrangler secret put RESEND_WEBHOOK_SECRET` — only when the Resend bounce webhook is configured (Step 3.2 §7; `whsec_…` signing secret)
   - Workers AI needs **no secret**; it uses the `AI` binding declared in `wrangler.jsonc` (Step 3.1)
4. Set non-secret variables in `wrangler.jsonc` under `vars` (or the dashboard; `keep_vars: true` keeps dashboard-set vars through `wrangler deploy`): `SUPABASE_URL`, `APP_URL` = `https://ayos-report.<your-subdomain>.workers.dev`, `MAX_DAILY_REPORTS`, `MAX_STORAGE_BYTES`, `MAX_REPORTS_PER_IP_24H`, `FORCE_READ_ONLY`, `OFFLOAD_DUMMY_DATA`, `IMAGE_VISION_PROVIDER`, `OPENROUTER_MODEL`, `WORKERS_AI_VISION_MODEL`, `GEMINI_VISION_MODEL`, `GEMINI_VISION_FALLBACK_MODEL`, `HANDLE_RESTORE_ENABLED` (default `false`; flip to `true` only when the handle-recovery screen ships), and — when enabling automated agency dispatch (Step 3.2) — `AGENCY_DISPATCH_ENABLED`, `AGENCY_DISPATCH_PROVIDER`, `AGENCY_DISPATCH_FROM`, `AGENCY_DISPATCH_REPLY_TO`.
5. Build and deploy: `pnpm run deploy` (runs `opennextjs-cloudflare build` then `opennextjs-cloudflare deploy`).
6. Preview the Workers runtime locally before deploying: `pnpm run preview`.

> **Build-time variables:** `NEXT_PUBLIC_*` values are inlined at build time, so changing them requires a redeploy; dashboard edits do not affect them. Set them in your shell or `.env.local` before running `pnpm run deploy`, not as Worker secrets. `NEXT_PUBLIC_BUILD_ID` is supplied by the workflow from the commit SHA; a manual deploy should pass `NEXT_PUBLIC_BUILD_ID=$(git rev-parse --short=12 HEAD)` so a copied failure report can name the build that produced it (it otherwise reports `dev`).

### Option B: Automated GitHub Actions (`.github/workflows/ci-deploy.yml`)
Add repository secrets: `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_DB_URL`, `TURNSTILE_SECRET_KEY`, `NEXT_PUBLIC_TURNSTILE_SITE_KEY`, `DEVICE_AUTH_SECRET`, `CRON_SECRET`. The `CLOUDFLARE_API_TOKEN` needs **Workers Scripts: Edit** permission. `SUPABASE_DB_URL` is the Supabase Postgres connection string (Dashboard → Project Settings → Database → Connection string → **URI**, **Session pooler** so it works from IPv4-only GitHub runners) — it is the only credential the migration step needs, and a missing value fails the `supabase-migrate` job (it never silently skips). Add repository **variables** `APP_URL` and `NEXT_PUBLIC_CARTO_API_KEY` (the deploy job hard-fails without either). `SUPABASE_URL` and `NEXT_PUBLIC_TURNSTILE_SITE_KEY` are accepted from **either** context (secret or variable) because neither is actually secret; everything else must be a repository secret. Everything must be **repository-level, not environment-scoped**: the deploy job declares no `environment:`, so environment secrets are invisible to it. Every push to `main` validates `pnpm run check:ci`, applies pending Supabase migrations (`node scripts/apply-supabase-migrations.mjs`, which tracks applied files in `public.schema_migration_files` and detects migrations applied by hand via `public.schema_migrations`), runs `offload:dummy`, and runs `opennextjs-cloudflare build && opennextjs-cloudflare deploy`. Pull requests to `main` run only the quality gate (no migrations or deploy). Migration `0010_handle_state` ships with that push automatically; it must land before the Worker deploy that writes `handle_states`, which the existing ordering already guarantees.

> The workflow syncs `SUPABASE_SERVICE_ROLE_KEY`, `TURNSTILE_SECRET_KEY`, `DEVICE_AUTH_SECRET`, and `CRON_SECRET` as required secrets, and `R2_*`, `GEMINI_API_KEY`, `OPENAI_API_KEY`, and `OPENROUTER_API_KEY` as optional secrets (skipped when empty). It does **not** sync `RESEND_API_KEY` or `RESEND_WEBHOOK_SECRET`; when automated agency dispatch / the bounce webhook are enabled (Step 3.2), add those Worker secrets directly once (dashboard or `wrangler secret put RESEND_API_KEY` / `RESEND_WEBHOOK_SECRET`) along with the `AGENCY_DISPATCH_*` Worker variables — they survive later deploys. `SUPABASE_URL` is required too, but it is not written as a secret: a Worker cannot bind a var and a secret under one name, so if `SUPABASE_URL` is already a Worker variable (the layout Step 4 asks for) the sync step logs `SUPABASE_URL is already bound on the Worker as a variable; keeping it` and continues instead of failing with `code: 10053`. It is only pushed as a secret on a Worker that has no such variable yet. Each secret write creates and deploys a new Worker version, so a write that arrives while the previous version is still rolling out is refused with `code: 10215` (`… the latest version of your Worker isn't currently deployed`); the step waits 10 s and retries that write up to four attempts instead of failing the run on a settling race. It then checks `/api/health` and fails unless `ok` is `true` **and** the reported `build` equals the pushed commit short-SHA, so a skipped or half-finished deploy cannot report success. A skipped deploy names its cause in the job's annotations (every empty runtime secret and Cloudflare credential, and the `SUPABASE_DB_URL` migration secret, get one annotation each); after adding a secret, re-run the deploy with `workflow_dispatch` rather than pushing an empty commit — a dispatch deploys and migrates exactly like a push to `main`. Requires the repository variable `APP_URL`. For local manual deploys, set secrets with `wrangler secret put`.

### Pages Retirement
If an earlier `ayos-report` Cloudflare Pages project exists, delete it after the Worker is live so there is one deployment to manage. Delete any `*.pages.dev` Turnstile hostnames and R2 CORS origins once you have confirmed the Worker URL.

---

## Step 5: Configure Background Sync & 90-Day Compaction Workers

Two lightweight schedules run for free:

1. **Every 5 minutes (feed refresh) — Cloudflare Workers cron trigger.** `wrangler.jsonc` declares `"triggers": { "crons": ["*/5 * * * *"] }`, and `cloudflare-worker.ts` (the Worker's `main` entry) re-uses the generated OpenNext `fetch` handler and adds a `scheduled` handler that calls `GET $APP_URL/api/cron/sync-feed` with `Authorization: Bearer $CRON_SECRET` **over the `WORKER_SELF_REFERENCE` service binding** (`wrangler.jsonc` `services`; a plain fetch to the Worker's own `*.workers.dev` hostname answers HTTP 404 `error code: 1042`), refreshing `/cdn/reports.json`. It logs one `[cron] sync-feed status=… body=…` line per tick. The Worker must have `APP_URL` bound as a variable, `CRON_SECRET` as a secret (`ci-deploy.yml` syncs the secret) and the self service binding in `wrangler.jsonc`. GitHub Actions cannot carry this cadence: its scheduler delivered the former `*/5 * * * *` workflow cron about four times a day (116 runs in 28 days) and the snapshot went hours stale.
2. **Daily at 18:23 UTC (~02:23 PHT) (media compaction) — `.github/workflows/cron-compact-media.yml`.** Executes `scripts/compact-media.mjs` (using `sharp`) to downscale photos from reports marked `RESOLVED` for **> 90 days** to `480px` WebP (`quality: 60`) **in place** using exact existing R2 keys—never deleting civic history—then refreshes `reports.json` and reclaims `image_bytes` headroom. The cron minute is off the hour on purpose: GitHub's scheduler delays on-the-hour runs.

Add these GitHub repository **Variables** and **Secrets** (for the compaction workflow):
- Variable: `APP_URL` = `https://ayos-report.<your-subdomain>.workers.dev`
- Secrets: `CRON_SECRET`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`

Manual levers:
- Refresh the feed now: `curl -fsS -H "Authorization: Bearer $CRON_SECRET" "$APP_URL/api/cron/sync-feed"`
- Compact media now: `gh workflow run cron-compact-media.yml`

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
9. If `AGENCY_DISPATCH_ENABLED="true"`: submit a test report while running `pnpm exec wrangler tail`, confirm one `[dispatch] ... outcome=sent` line and one `dispatch_ledger` row with `milestone = 0`, and verify the agency inbox received the single evidence-card e-mail. Follow-ups only appear on a later confirmation vote after the 24 h / 5-confirmation gate — see **Step 3.2, Verify dispatch after deploy** for the exact checks, caps and troubleshooting.
10. If the Resend bounce webhook is configured (Step 3.2 §7): send a test event from the Resend webhook page and confirm one `[dispatch] webhook type=email.bounced … stored=1` log line and one `dispatch_bounces` row. If the contact refresh workflow is enabled (Step 3.3): run **Agency Contacts Refresh** with mode `dry-run` and confirm the job Summary lists the candidates and that `pnpm contacts:build --check` passes inside the job.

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
