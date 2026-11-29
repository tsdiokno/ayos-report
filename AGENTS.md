# AGENTS.md — AyosReport Working Guide

Conventions for **AyosReport** (Philippine urban issue reporting & agency accountability platform; brand-agnostic `civicreporter` internal identifiers).

## 1. Discovery & Fast Iteration
- **Sources of truth:** `package.json`, `package-lock.json`, `.env.example`, `next.config.ts`, `tsconfig.json`, `vitest.config.mts`, `eslint.config.mjs`.
- **Single-command check:** Run `npm run check` (`tsc --noEmit && eslint .`) ONLY after feature, UI, or preview edits. Do **not** run `npm test`, `vitest`, or `npm run check:ci` during routine iteration; reserve the streamlined Vitest suite (`npm run check:ci`) strictly for GitHub Actions CI, explicit user request, or changes to `lib/csam/`, `lib/moderation/`, auth, or production-isolation boundaries.
- **Search surgically:** `grep`/`rg` across `app/`, `components/`, `hooks/`, `lib/` instead of directory scans; read target files once before editing.

## 2. Architecture Boundaries
- **`app/`**: Next.js App Router (`app/page.tsx`, `app/r/[id]/page.tsx`, `app/api/*`, `app/cdn/[...key]`). Server Components by default; `'use client'` at leaves.
- **`components/`**: Citizen UI (`lucide-react`, `motion/react`). **All modals compose `components/ModalShell.tsx`** (`ModalPortal`, `useLockBodyScroll`, `Escape`/backdrop close, mobile bottom-sheet).
- **`hooks/`**: Stateful UI/filter/form/map hooks decoupled from JSX.
- **`lib/`**: Domain logic, `zod` schemas, PH geography/bounds, device ECDSA auth, moderation (`lib/moderation/`), CSAM pipeline (`lib/csam/`), client storage (`lib/storage/`), and server persistence (`lib/db/`).
- **`supabase/migrations/`**: Authoritative PostgreSQL/Supabase migrations (`0001`–`0008`). Local dev fallback stores state in `.civicreporter-db/`.

## 3. Core Product & Technical Invariants
- **Stack:** Next.js App Router, React 19, TypeScript (`strict`, `@/*` root alias), Tailwind CSS v4 (`app/globals.css`), `zod`.
- **Branding:** `lib/brand.ts` (`APP_NAME`, `APP_TAGLINE`) is the only source of user-facing brand text.
- **Secrets & Env:** Never expose server keys (`GEMINI_API_KEY`, `OPENAI_API_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `TURNSTILE_SECRET_KEY`, `DEVICE_AUTH_SECRET`, `CSAM_*`) via `NEXT_PUBLIC_*`. Declare new env vars in `.env.example`.
- **Security & CSP:** External origins require matching directives in `next.config.ts` CSP headers. Preserve `lib/serverDeviceAuth.ts`, `lib/api/writeGuard.ts` (rate limits, Turnstile), and `lib/phBounds.ts` checks on write routes.
- **Moderation Pipeline (`$0` / Fail-Open):**
  - Rejection contract: HTTP `422` `{ ok: false, field, code, message, terminal? }`.
  - Text (`lib/moderation/text/`): 6 PH languages + shorthand; allows civic complaints about broken infrastructure, blocks slurs/threats/doxxing/impersonation.
  - Image: Client `canvas` blank check + lazy CLIP (skipping gracefully on slow/`Save-Data` connections, signaling `clientClipChecked`). When Cloudflare CSAM env vars are active, Stage 2 uploads compressed WebP to R2 once and probes Cloudflare cache for HTTP `451` before Stage 3 AI categorization + anti-spam (`SPAM_OR_OFF_TOPIC`), deleting unsubmitted/rejected drafts cleanly. Server checks local CSAM hashes first (`terminal: true`, never forwarded externally), then fail-open OpenAI / Gemini Vision fallback when `!clientClipChecked`. CSAM/451 triggers takedown, `quarantine/csam/` preservation, and RA 11930/10175/9775 artifacts.
- **Spike & Capacity Throttling (`lib/systemConfig.ts` + `lib/spikeProtection.ts`):** Two-stage automated spike protection (Stage 1 elevated per-IP limits; Stage 2 app-wide Read-Only Mode) plus hard storage ceiling and manual Read-Only stops.
- **Gemini SDK:** Server-side `@google/genai` only; default to `gemini-4-hydrogen` (`ThinkingLevel.LOW`) with structured JSON schemas when classifying.
- **Production Hygiene:** Gate starter seed data and sample helpers behind `lib/demoConfig.ts` flags so production builds strip dummy content.

## 4. Do Not (Guardrails)
- Do not edit `AGENTS.md` unless the task says to (update only for durable invariants, routes, or boundaries—never transient line numbers or changelogs).
- Do not create new unit tests or test files unless explicitly requested by the user or modifying critical security, auth, or moderation boundaries; never change behavior or edit a test just to make it pass.
- Do not touch `lib/csam/`, R2 Stage 2 upload, `451` cache probe, local CSAM hash matching, moderation logic, or spike/load handling unless explicitly requested.
- Do not run concurrent `next build` processes or `offload:dummy` locally (`scripts/offload-dummy-data.mjs` destructively strips demo assets and scrubs `.civicreporter-db/database.json`). Development (`next dev`) writes to `.next-dev/` so `next build` (`.next/`) does not clobber the live dev server.
- Do not create new files or reintroduce heavy static-analysis packages (`knip`, `jscpd`, `madge`, `dependency-cruiser`); keep dependencies and `package-lock.json` lean.

## 5. Canonical Shared Seams
- **Write guard & routes:** `lib/api/writeGuard.ts` shared across `app/api/reports/**`, `device/session`, `uploads/**`, `gemini/**`, `geo/**`, `internal/csam-*`, `cron/**`, `health`, `system-status`.
- **UI primitives & shared hooks:** `components/Button.tsx`, `ModalShell.tsx`, `ModalPrimitives.tsx`, `FixedStatusPill.tsx`, `EmptyStateCard.tsx`, `DeviceNameField.tsx`, `hooks/useLeafletMap.ts`, `hooks/usePhotoUploadPipeline.ts`.
- **Persistence, workers & storage:** `lib/db/serverStore.ts` (local `.civicreporter-db/` vs `supabaseStore.ts` dispatch), `lib/storage.ts` (client cache/sync barrel), `workers/csam-email-worker/` (Cloudflare Email Routing worker).
- **Test fixtures:** `lib/__tests__/helpers/testFactories.ts`.
