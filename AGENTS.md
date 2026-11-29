# AGENTS.md — AyosReport Working Guide

Local working guide for **AyosReport**, a Philippine urban issue reporting and agency accountability platform. Internal identifiers use the brand-agnostic `civicreporter` prefix.

## 1. Environment
- **Package manager:** pnpm 11.18.0 (pinned in `package.json` `packageManager`). Use `pnpm` only; never `npm` or `yarn`.
- **Runtime:** Node 24.13.1 (`.nvmrc`, `engines.node`).
- **Install:** `pnpm install`. Never hand-edit `pnpm-lock.yaml`. If pnpm blocks a dependency's install script, record the decision in `allowBuilds` in `pnpm-workspace.yaml`.
- **Local env:** Copy `.env.example` to `.env.local` (gitignored). Declare every new variable in `.env.example` first.
- **Local data:** No Supabase is needed. When `SUPABASE_URL` is blank, state lives in `.civicreporter-db/database.json`. `supabase/migrations/` (`0001`–`0008`) is the authoritative schema for hosted Postgres.
- **Demo mode:** Local `pnpm dev` runs with starter seed data and `Sample:` helpers enabled. Production and CI builds strip them via `lib/demoConfig.ts`.

## 2. Commands
Use the narrowest command that answers the question.

| Goal | Command | Notes |
|---|---|---|
| Dev server | `pnpm dev` | Writes `.next-dev/`. Hot reload; no build step. |
| Typecheck + lint | `pnpm check` | `tsc --noEmit && eslint .`. Incremental. Run after feature, UI, or preview edits. |
| One test file | `pnpm exec vitest run <path>` | Only for code covered by an existing test. |
| Full suite | `pnpm check:ci` | Adds the full Vitest run. Use for CI, on explicit request, or after critical-boundary changes. |
| Production build | `pnpm build` | Writes `.next/`. Run only to verify build-time or production-only behavior. |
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

### Task workflows
Start with the analysis script that matches the task, then read only the files it names.
- **Debugging:** `rg` the error string or symbol in the scoped folders, then read the matching file. Run `pnpm cycles` only when the symptom is an import-time error, `undefined` module, or client/server boundary issue.
- **New feature or refactor:** Before writing logic, run `pnpm dupes` to see clones you might extend, and check §4 and §8 for an existing helper. Run `pnpm check` after edits.
- **Removing code or exports:** Run `pnpm deadcode`. Confirm each hit with `rg` in the scoped folders before deleting, because barrels and `scripts/` imports are false positives.
- **Moving or splitting modules:** Run `pnpm cycles` before and after. Compare against the §7 baseline; only new cycles are your change.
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

## 6. Core Product & Technical Invariants
- **Stack:** Next.js 15 App Router, React 19, TypeScript (`strict`, `@/*` maps to the repo root), Tailwind CSS v4 (`app/globals.css`), `zod` v4.
- **Brand:** `lib/brand.ts` (`APP_NAME`, `APP_TAGLINE`) is the only source of user-facing brand text.
- **Secrets:** Server-only keys (`GEMINI_API_KEY`, `OPENAI_API_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `TURNSTILE_SECRET_KEY`, `DEVICE_AUTH_SECRET`, `CRON_SECRET`, `R2_*`, `CSAM_*`) must never use the `NEXT_PUBLIC_` prefix.
- **Security & CSP:** New external origins need matching directives in the CSP in `next.config.ts`. Write routes keep the checks in `lib/api/writeGuard.ts` (rate limits, Turnstile), `lib/serverDeviceAuth.ts`, and `lib/phBounds.ts`.
- **Moderation (`$0`, fail-open):**
  - Rejections return HTTP `422` `{ ok: false, field, code, message, terminal? }`.
  - Text (`lib/moderation/text/`): six PH languages plus shorthand. Allows civic complaints about broken infrastructure; blocks slurs, threats, doxxing, and impersonation.
  - Image: client canvas blank check, then lazy CLIP. CLIP is skipped on slow or `Save-Data` connections and reported as `clientClipChecked`. The server checks local CSAM hashes first (`terminal: true`, never forwarded externally), then runs the fail-open OpenAI and Gemini Vision checks when `!clientClipChecked`.
  - Cloudflare CSAM pipeline (active only when its env vars are set): Stage 2 uploads compressed WebP to R2 once and probes the Cloudflare cache for HTTP `451`. Stage 3 runs AI categorization and anti-spam (`SPAM_OR_OFF_TOPIC`). Unsubmitted or rejected drafts are deleted.
  - A CSAM or `451` hit triggers takedown, preservation under `quarantine/csam/`, and RA 11930, 10175 (Sec. 13), and 9775 artifacts.
- **Spike & capacity** (`lib/systemConfig.ts`, `lib/spikeProtection.ts`): Stage 1 raises per-IP limits; Stage 2 switches the app to app-wide Read-Only. A hard storage ceiling and a manual Read-Only switch also apply.
- **Gemini:** Server-side `@google/genai` only. Model defaults to `gemini-4-hydrogen`, overridable via `GEMINI_MODEL` (`lib/constants.ts`). Classification calls use `ThinkingLevel.LOW` and a structured JSON `responseSchema`.
- **Production hygiene:** Seed data and sample helpers are gated by `lib/demoConfig.ts` flags so production builds strip them.

## 7. Guardrails
- Do not edit this file unless asked. Record only durable invariants, routes, and boundaries: no line numbers or changelogs.
- **Tests:** Do not add test files unless asked or the change touches a critical boundary: `lib/csam/`, `lib/moderation/`, auth (`lib/*Auth*`, `lib/api/writeGuard.ts`), or production isolation (`lib/demoConfig.ts`). Never edit a test just to make it pass.
- Do not change these without an explicit request: `lib/csam/`, the R2 Stage 2 upload, the `451` cache probe, local CSAM hash matching, moderation logic, or spike and load handling.
- Never run `pnpm offload:dummy` locally. It deletes demo assets and rewrites `.civicreporter-db/database.json`.
- Do not run two `pnpm build` processes at once. `pnpm dev` and `pnpm build` use separate output directories (`.next-dev/`, `.next/`) and do not clobber each other.
- Static-analysis tools are allowed only as the on-demand scripts in §2: `pnpm dupes` (jscpd), `pnpm deadcode` (knip), and `pnpm cycles` (madge), plus `gitleaks` (secret scan, CI-gated in `check.yml`) and `repomix` (context pack via `pnpm dlx`, no dependency). Do not add `biome`, `dependency-cruiser`, or other analysis tools without an explicit request. Do not wire these scripts into `check` or `check:ci`. Add a dependency only when no existing package or helper covers the need, and install it with `pnpm add`.
- **Known baseline (as of the last scan; these are not regressions):**
  - `pnpm cycles`: 1 cycle, `components/FilterBar.tsx` ↔ `components/filter/FilterDrawerModal.tsx`. `pnpm cycles` exits `1` because of it, so judge only new cycles.
  - `pnpm deadcode`: `workers/csam-email-worker/worker.js` is an intentional unused file (separate deploy). Unlisted `postcss-load-config` (`postcss.config.mjs`) and `sharp` (`scripts/compact-media.mjs`) are intentional. Many unused exports are barrel re-exports or test hooks (for example, `resetStorageRuntimeCacheForTests`, `clearReverseGeocodeCacheForTests`).
  - Refresh these notes only when a finding is fixed or a new one is confirmed by a scan. Do not log scan history here.

## 8. Canonical Shared Seams
Reuse these. Do not fork them.
- **Write guard:** `lib/api/writeGuard.ts`, shared by `app/api/reports/**`, `device/session`, `uploads/**`, `gemini/**`, `geo/**`, `internal/csam-*`, `cron/**`, `health`, and `system-status`.
- **UI primitives:** `components/Button.tsx`, `ModalShell.tsx`, `ModalPrimitives.tsx`, `FixedStatusPill.tsx`, `EmptyStateCard.tsx`, `DeviceNameField.tsx`.
- **Shared hooks:** `hooks/useLeafletMap.ts`, `hooks/usePhotoUploadPipeline.ts`.
- **Persistence & storage:** `lib/db/serverStore.ts` dispatches to the local `.civicreporter-db/` store or `lib/db/supabaseStore.ts`. `lib/storage.ts` is the client cache and sync barrel.
- **Test fixtures:** `lib/__tests__/helpers/testFactories.ts`.
