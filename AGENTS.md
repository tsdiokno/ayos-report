# AGENTS.md — AyosReport Working Guide

Local working guide for **AyosReport**, a Philippine urban issue reporting and agency accountability platform. Internal identifiers use the brand-agnostic `civicreporter` prefix.

## 1. Environment
- **Package manager:** pnpm 11.18.0 (pinned in `package.json` `packageManager`). Use `pnpm` only; never `npm` or `yarn`.
- **Runtime:** Node 24.13.1 (`.nvmrc`, `engines.node`).
- **Install:** `pnpm install`. Never hand-edit `pnpm-lock.yaml`. If pnpm blocks a dependency's install script, record the decision in `allowBuilds` in `pnpm-workspace.yaml`.
- **Local env:** Copy `.env.example` to `.env.local` (gitignored). Declare every new variable in `.env.example` first.
- **Local data:** No Supabase is needed. When `SUPABASE_URL` is blank, state lives in `.civicreporter-db/database.json`. `supabase/migrations/` (`0001`–`0009`) is the authoritative schema for hosted Postgres.
- **Demo mode:** Local `pnpm dev` runs with starter seed data and `Sample:` helpers enabled. Production and CI builds strip them via `lib/demoConfig.ts`.
- **Deploy target:** Cloudflare Workers via OpenNext (`@opennextjs/cloudflare`, `wrangler.jsonc`), served at `*.workers.dev`. Cloudflare Pages and `@cloudflare/next-on-pages` are retired. `CF_WORKERS=1` (set in `wrangler.jsonc` `vars`) marks the hosted runtime.
- **Free-plan limits (must not be exceeded):** Workers Free: 100,000 requests/day, 10 ms CPU per request, 50 subrequests per request, 64 MiB script. Stay on Free unless the user approves a paid plan. Do not add per-request work that breaks these limits.

## 2. Commands
Use the narrowest command that answers the question.

| Goal | Command | Notes |
|---|---|---|
| Dev server | `pnpm dev` | Writes `.next-dev/`. Hot reload; no build step. |
| Typecheck + lint | `pnpm check` | `tsc --noEmit && eslint .`. Incremental. Run after feature, UI, or preview edits. |
| One test file | `pnpm exec vitest run <path>` | Only for code covered by an existing test. |
| Full suite | `pnpm check:ci` | Adds the full Vitest run. Use for CI, on explicit request, or after critical-boundary changes. |
| Production build | `pnpm build` | Writes `.next/`. Run only to verify build-time or production-only behavior. |
| Workers build | `pnpm exec opennextjs-cloudflare build` | Writes `.open-next/`. Runs `pnpm build` internally. Fails on Windows without Developer Mode (symlink `EPERM`); verify in CI or on Linux. |
| Workers preview | `pnpm run preview` | Builds and serves the app in the local Workers runtime (`workerd`). |
| Workers deploy | `pnpm run deploy` | Builds and runs `opennextjs-cloudflare deploy`. CI runs this on push to `main`. CI syncs required and optional server secrets (`ci-deploy.yml`) and fails unless `/api/health` reports `ok: true`. |
| Duplicate code scan | `pnpm dupes` | jscpd over app/components/hooks/lib/workers/scripts. Runs in under 0.1s; prints a clone table (about 50 lines) ending in `Found N clones`. On-demand only; not part of `check`. Read the clone list before reading the files it names. |
| Dead-code scan | `pnpm deadcode` | knip over the project. Reports unused files, exports, types, and unlisted dependencies (about 80 lines). Use it instead of grepping for export usage. On-demand only; not part of `check`. Verify before deleting. Known baseline in §7. |
| Import-cycle scan | `pnpm cycles` | madge over `app`, `components`, `hooks`, and `lib`. Prints circular imports and exits `1` when any exist. Use it instead of tracing imports by hand. On-demand only; not part of `check`. Known baseline in §7. |
| Secret scan | `gitleaks dir . --redact` | Working tree. Config in `.gitleaks.toml`. Use `gitleaks git --redact` for committed history. Run before committing env, auth, or CSAM changes. Runs in CI (`check.yml`). Not part of `check`. Always use `--redact`. |
| Context pack | `pnpm dlx repomix . --include '<glob>' --stdout --style plain` | Packs matching files into one block. Pass `.` as the root; a directory positional argument packs nothing on Windows. Config in `repomix.config.json` excludes secrets, build output, and `lib/csam/`. Use for debugging or a first read of an unfamiliar module. Write to stdout only, never to a file in the repo. Not a dependency. |
| Strip dummy data | `pnpm offload:dummy` | Never run locally (see §7). |

## 3. Token & Speed Discipline
- Search with `rg` scoped to `app/`, `components/`, `hooks/`, `lib/`, `workers/`, `supabase/`, and `scripts/`. Never search the repo root: `.next-dev/` holds compiled source as eval strings and returns duplicate matches.
- Read each file once. Page long files with line ranges. Batch independent reads and searches in one call.
- Do not re-read files you have already changed unless you are verifying them.
- Do not create summary, notes, or report files.

### Task workflows (mandatory)
The analyzers replace manual exploration. You MUST run the matching analyzer before reading or editing code for these task types. Do not substitute `rg` or file-by-file reads for an analyzer that covers the question.
- **New feature, refactor, or new logic (MUST):** Run `pnpm dupes` first. Then check §4 and §8 for an existing helper. Read only the clone-list files and the §8 seams. After edits, run `pnpm check`.
- **Debugging (MUST):** Run `rg` on the error string or symbol in the scoped folders. Then read the matching file. Run `pnpm cycles` when the symptom is an import-time error, an `undefined` module, or a client/server boundary issue. Use `pnpm dlx repomix` for a first read of an unfamiliar module.
- **Removing code or exports (MUST):** Run `pnpm deadcode`. Confirm each hit with `rg` in the scoped folders before deleting, because barrels and `scripts/` imports are false positives.
- **Moving or splitting modules (MUST):** Run `pnpm cycles` before and after the change. Compare against the §7 baseline. Only new cycles are your change.
- **Secrets, env, auth, or CSAM changes (MUST):** Run `gitleaks dir . --redact` before finishing.
- **Reporting:** In your final reply, state which analyzers you ran and their key result (for example, "`pnpm dupes`: 3 clones, 2 in `lib/`"). If you skipped one, say why.
- If an analyzer fails to run, report the error and fall back to `rg`. Do not silently skip it.
- Run the full suite (`pnpm check:ci`) only for critical-boundary changes or on explicit request.

## 4. DRY & Reuse
- Before writing logic, search for an existing helper. Check §8 and `lib/` first. Extend the shared module rather than copying it into a route or component.
- Domain logic goes in `lib/`, stateful UI/form/map logic in `hooks/`, and presentational code in `components/`. Keep JSX out of `lib/`.
- Constants belong in `lib/constants.ts`, brand text in `lib/brand.ts`, and env reads in the module that owns the feature.
- Extract a helper when a second real caller exists. Do not generalize for a single use.

## 5. Architecture
- **`app/`:** Next.js App Router. Server Components by default; `'use client'` only at leaves. Key routes: `app/page.tsx`, `app/r/[id]/page.tsx`, `app/api/*`, `app/cdn/[...key]/route.ts`.
- **`components/`:** Citizen UI using `lucide-react` and `motion/react`. Every modal composes `components/ModalShell.tsx`, which handles portaling, scroll lock (`lib/useLockBodyScroll.ts`), Escape and backdrop close, and the mobile bottom sheet.
- **`hooks/`:** Stateful UI, filter, form, and map logic, decoupled from JSX.
- **`lib/`:** Domain logic, `zod` schemas, PH geography and bounds, device auth (`lib/deviceAuth*.ts`, `lib/serverDeviceAuth.ts`), moderation (`lib/moderation/`), CSAM pipeline (`lib/csam/`), client storage (`lib/storage/`), and server persistence (`lib/db/`).
- **`workers/csam-email-worker/`:** Cloudflare Email Routing worker. Deployed separately from the app.
- **Edge runtime:** Do not add `export const runtime = 'edge'`. OpenNext on Workers does not support it. All routes use the Node runtime on Workers.
- **Cloudflare config:** `wrangler.jsonc` (Worker `ayos-report`, `nodejs_compat`, `keep_vars: true`), `open-next.config.ts`, and `public/_headers` (immutable `/_next/static/*` cache). `next.config.ts` calls `initOpenNextCloudflareForDev()` in dev only.

## 6. Core Product & Technical Invariants
- **Stack:** Next.js 15 App Router, React 19, TypeScript (`strict`, `@/*` maps to the repo root), Tailwind CSS v4 (`app/globals.css`), `zod` v4.
- **Brand:** `lib/brand.ts` (`APP_NAME`, `APP_TAGLINE`) is the only source of user-facing brand text.
- **Secrets:** Server-only keys (`GEMINI_API_KEY`, `OPENAI_API_KEY`, `OPENROUTER_API_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `TURNSTILE_SECRET_KEY`, `DEVICE_AUTH_SECRET`, `CRON_SECRET`, `R2_*`, `CSAM_*`) must never use the `NEXT_PUBLIC_` prefix. Workers AI needs no secret: it uses the `AI` binding in `wrangler.jsonc`.
- **Security & CSP:** New external origins need matching directives in the CSP in `next.config.ts`. Write routes keep the checks in `lib/api/writeGuard.ts` (rate limits, Turnstile), `lib/serverDeviceAuth.ts`, and `lib/phBounds.ts`.
- **Human verification is an entry gate, not a submit-time check:** every submission surface (`UploadModal`, `MarkFixedModal`, `BeenHereModal`) renders its body only after `components/SubmissionGate.tsx` reports `ready`. The gate collects the alias first, then a Turnstile token, and exchanges it once at `POST /api/device/session` for a device-bound 30-minute `verify_session` HMAC (`lib/api/verifySession.ts`, primitives in `lib/api/hmacTokens.ts`). Upload, analysis, and write routes require that session via `lib/api/verifySessionGate.ts` (`enforceVerifySession`, `enforceVerifiedSubmission`, `parseVerifiedPostingBody`). Un-confirming a been-here vote (`verified: false`) stays ungated. With Turnstile unconfigured (local dev), the gate and the server checks self-bypass.
- **Moderation (`$0`, fail-open):**
  - Rejections return HTTP `422` `{ ok: false, field, code, message, terminal? }`.
  - Text (`lib/moderation/text/`): six PH languages plus shorthand. Allows civic complaints about broken infrastructure; blocks slurs, threats, doxxing, and impersonation.
  - Image has two independent axes. **Safety** is fixed: local CSAM hashes first (`terminal: true`, never forwarded externally), then OpenAI `/v1/moderations` (`sexual/minors` → terminal `451`). **Relevance + category + description** is one combined call from exactly one manually selected provider, `IMAGE_VISION_PROVIDER` = `gemini` (default) | `openrouter` | `workers-ai`; the server runs it when `!clientClipChecked`, and it returns early when the signed `photoClearanceToken` verifies. There is deliberately no cross-provider fallback: a misconfigured switch returns `skipped` and fails open. Every provider shares one prompt, JSON contract, confidence threshold, rejection mapper, and diagnostic grammar (`lib/moderation/image/visionContract.ts`, `rejectionMessages.ts`): a missing credential or binding is `retryable: false`, while transport failures are described as `<provider> HTTP <status> after <n> attempt(s)`. Adding a provider must not fork the taxonomy.
  - `/api/gemini/analyze-photo` hashes the R2 artifact (not the downscaled frame) against the local blocklist when `r2Key` is present, and binds `photoClearanceToken` to the raw image bytes the submit gate recomputes.
  - Client CLIP (`lib/moderation/image/clipClassifier.ts`) is skipped on slow or `Save-Data` connections and reported as `clientClipChecked`.
  - Cloudflare CSAM pipeline (active only when its env vars are set): Stage 2 uploads compressed WebP to R2 once and probes the Cloudflare cache for HTTP `451`. Report routes call `enforceCloudflareCsamRouteProbe` (`lib/csam/routeProbeGate.ts`) instead of inlining the probe. Stage 3 runs AI categorization and anti-spam (`SPAM_OR_OFF_TOPIC`). Unsubmitted or rejected drafts are deleted.
  - **R2 and Cloudflare CSAM are independent configurations.** R2 is the end storage for every photo: when `presign` returns `mode: 'r2'` the compressed WebP is uploaded once at Stage 2 regardless of CSAM state (`lib/imageStoragePolicy.ts`), and the record references the R2 URL. `mode: 'inline'` (R2 not configured) is the only path that keeps a compressed data URL as the record's image. CSAM being absent removes exactly one step — the optional HTTP `451` cache probe — and must never block upload, analysis, or submission. Stage 3 runs AI categorization and anti-spam (`SPAM_OR_OFF_TOPIC`). Unsubmitted or rejected drafts are deleted with a signed draft token, so a stable signing secret (`DEVICE_AUTH_SECRET`) is required whenever R2 is configured.
  - A CSAM or `451` hit triggers takedown, preservation under `quarantine/csam/`, and RA 11930, 10175 (Sec. 13), and 9775 artifacts.
- **Spike & capacity** (`lib/systemConfig.ts`, `lib/spikeProtection.ts`): Stage 1 raises per-IP limits; Stage 2 switches the app to app-wide Read-Only. A hard storage ceiling and a manual Read-Only switch also apply. Abuse rejections are counted per isolate and mirrored to `abuse_rejection_ledger` (migration 0009) when Supabase is configured; the status check uses the larger of the local and shared counts. Runtime overrides live in the `system_config` row `key = 'limits'` (snake_case JSON).
- **Image pipeline (client-only, bounded):** `hooks/usePhotoUploadPipeline.ts` runs the stages in strict order: stage 0 EXIF/container read from the original `File` (`lib/photoCaptureMeta.ts`, lazy `exifr` with the zero-dependency JPEG parser in `lib/photoMetadata.ts` as fallback) → blank/dummy check → compression + resize (`lib/imageCompressor.ts`) → lazy CLIP. Canvas re-encoding strips EXIF, so stage 0 must stay before compression; nothing un-compressed ever reaches a route or R2. Caps live in `lib/constants.ts` (`IMAGE_UPLOAD_*`, `IMAGE_ANALYSIS_*`) and are enforced by `lib/imageBudget.ts` (`assertArtifactWithinBudget`) at every network boundary; `API_BODY_LIMITS.ANALYZE_PHOTO_BYTES` derives from `IMAGE_ANALYSIS_MAX_DATA_URL_CHARS` so field and body caps cannot drift. HEIC/HEIF EXIF is readable through `exifr`, but browsers that cannot decode HEIC still fail at compression; pixel decoding is a separate follow-up. The preview mounts immediately from a local object URL with one continuous spinner overlay (`components/upload/PhotoPreviewFrame.tsx`), driven by `photoCheckPhase` (`lib/photoCheckPhase.ts`: `idle | verifying | ready | upload_failed | unavailable | rejected`). A transient failure is fail-closed but retryable: an AI-check failure keeps the photo, preview and R2 draft for "Check photo again", and a storage failure (`upload_failed`) keeps the compressed blob for "Retry upload" because R2 is end storage — nothing ever silently degrades to an inline data URL. Only terminal rejections drop the photo.
- **Vision AI — one combined call per photo:** `runSingleCallVisionAnalysis` (the `gemini` provider in `lib/moderation/image/analyzePhotoVision.ts`) asks for safety/spam status, category, description, and visual environment in ONE structured JSON response. Never add a second "is this spam?" call.
- **Gemini:** Server-side `@google/genai` only. Text routes default to `gemini-4-hydrogen` via `GEMINI_MODEL`, with `GEMINI_FALLBACK_MODEL` for HTTP 503. Photo-analysis (vision) calls default to the lighter flash model via `GEMINI_VISION_MODEL`; `GEMINI_VISION_FALLBACK_MODEL` defaults to that same light model and must never resolve to the heavy text model. The Gemini provider runs a three-step ladder inside one wall-clock budget (`withUpstreamDeadline`, `VISION_*` constants in `lib/constants.ts`): two tries on the primary vision model, one on the fallback model. Every attempt is abortable (`config.abortSignal`) and sets `httpOptions.retryOptions.attempts = 1` so the SDK never starts a hidden retry loop underneath that budget. Classification calls use `ThinkingLevel.LOW` and a structured JSON `responseSchema`. A transient vision failure is re-checked once automatically on the client (`requestPhotoAnalysisWithRetry`), then offered as "Check photo again".
- **Production hygiene:** Seed data and sample helpers are gated by `lib/demoConfig.ts` flags so production builds strip them.

## 7. Guardrails
- Edit this file when the user asks, or when a task changes a durable invariant, route, boundary, or analyzer baseline. Record only durable facts: no line numbers or changelogs.
- **Tests:** Do not add test files unless asked or the change touches a critical boundary: `lib/csam/`, `lib/moderation/`, auth (`lib/*Auth*`, `lib/api/writeGuard.ts`), or production isolation (`lib/demoConfig.ts`). Never edit a test just to make it pass. Approved regression guards that already exist: `lib/__tests__/imagePipelineBudgets.test.ts` (size caps that prevented the analyze-photo 413), `lib/__tests__/photoCaptureMeta.test.ts` (stage-0 container/EXIF parsing), and `lib/__tests__/imageStoragePolicy.test.ts` + the CSAM pipeline suite (R2 uploads without CSAM; CSAM absence only skips the probe).
- Do not change these without an explicit request: `lib/csam/`, the R2 Stage 2 upload, the `451` cache probe, local CSAM hash matching, moderation logic, or spike and load handling.
- Never run `pnpm offload:dummy` locally. It deletes demo assets and rewrites `.civicreporter-db/database.json`.
- Do not run two `pnpm build` processes at once. `pnpm dev` and `pnpm build` use separate output directories (`.next-dev/`, `.next/`) and do not clobber each other.
- Static-analysis tools are allowed only as the on-demand scripts in §2: `pnpm dupes` (jscpd), `pnpm deadcode` (knip), and `pnpm cycles` (madge), plus `gitleaks` (secret scan, CI-gated in `check.yml`) and `repomix` (context pack via `pnpm dlx`, no dependency). Do not add `biome`, `dependency-cruiser`, or other analysis tools without an explicit request. Do not wire these scripts into `check` or `check:ci`. Add a dependency only when no existing package or helper covers the need, and install it with `pnpm add`.
- **Known baseline (as of the last scan; these are not regressions):**
  - `pnpm cycles`: 1 cycle, `components/FilterBar.tsx` ↔ `components/filter/FilterDrawerModal.tsx`. `pnpm cycles` exits `1` because of it, so judge only new cycles.
  - `pnpm deadcode`: `workers/csam-email-worker/worker.js` is an intentional unused file (separate deploy). Unlisted `postcss-load-config` (`postcss.config.mjs`) and `sharp` (`scripts/compact-media.mjs`) are intentional. Many unused exports are barrel re-exports or test hooks (for example, `resetStorageRuntimeCacheForTests`, `clearReverseGeocodeCacheForTests`). Duplicate exports are also expected: `FloatingDock|MobileTabBar`, `addConfiguredTileLayer|addOsmTileLayer`, and `reverseGeocodeLocalPH|reverseGeocodeWithOSM`.
  - `pnpm dupes`: 8 clones at the last scan. The remaining `lib/` clones are reviewed and kept: the parallel structure of `lib/db/serverStoreMutations.ts` and `lib/db/supabaseReportMutations.ts` (the persistence I/O differs by design), and the repeated field list in `lib/csam/legalArtifacts.ts` (legal output must stay byte-identical). Treat new clones in `lib/` and `hooks/` as the first candidates to consolidate; ignore clones that are test fixtures.
  - Refresh these notes only when a finding is fixed or a new one is confirmed by a scan. Do not log scan history here.

## 8. Canonical Shared Seams
Reuse these. Do not fork them.
- **Write guard:** `lib/api/writeGuard.ts`, shared by `app/api/reports/**`, `device/session`, `uploads/**`, `gemini/**`, `geo/**`, `internal/csam-*`, `cron/**`, `health`, and `system-status`.
- **Verify session gate:** `lib/api/verifySessionGate.ts` (`enforceVerifySession`, `enforceVerifiedSubmission`, `parseVerifiedPostingBody`), with tokens from `lib/api/verifySession.ts`. Shared by the three report write routes, `uploads/presign`, `uploads/csam-probe`, and `gemini/analyze-photo`. Do not re-inline these checks in a route.
- **CSAM route probe gate:** `lib/csam/routeProbeGate.ts`, shared by `app/api/reports/route.ts` and `app/api/reports/[id]/fix/route.ts`. Returns the terminal `451` response or `null`. Do not re-inline the probe in a route.
- **Vision provider seam:** `lib/moderation/image/visionProvider.ts` (`resolveVisionProvider`, `getConfiguredVisionProviderId`), with the shared contract in `visionContract.ts` and one file per transport under `lib/moderation/image/providers/`. Shared by `lib/moderation/image/serverImageModeration.ts` and `app/api/gemini/analyze-photo/route.ts`. Do not call a provider SDK directly from a route.
- **UI primitives:** `components/Button.tsx`, `ModalShell.tsx`, `ModalPrimitives.tsx`, `FixedStatusPill.tsx`, `EmptyStateCard.tsx`, `DeviceNameField.tsx`, `SubmissionGate.tsx`.
- **Shared hooks:** `hooks/useLeafletMap.ts`, `hooks/usePhotoUploadPipeline.ts`, `hooks/useSubmissionGate.ts`.
- **Upload pipeline helpers:** `lib/imageBudget.ts` (size-budget assertions), `lib/photoCaptureMeta.ts` (stage-0 EXIF/container), `lib/photoCheckPhase.ts` (verification phase + retry copy), `components/upload/PhotoPreviewFrame.tsx` (preview + verification spinner). Reuse these instead of re-implementing frame markup or budget checks in a modal.
- **Persistence & storage:** `lib/db/serverStore.ts` dispatches to the local `.civicreporter-db/` store or `lib/db/supabaseStore.ts`. `lib/storage.ts` is the client cache and sync barrel.
- **Test fixtures:** `lib/__tests__/helpers/testFactories.ts`.
