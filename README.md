# AyosReport — Civic Infrastructure Reporting App

![AyosReport banner](banner.png)

[![Next.js](https://img.shields.io/badge/Next.js-16-black?logo=next.js&logoColor=white)](https://nextjs.org)
[![React](https://img.shields.io/badge/React-19-61dafb?logo=react&logoColor=white)](https://react.dev)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178c6?logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-v4-06b6d4?logo=tailwindcss&logoColor=white)](https://tailwindcss.com)
[![Cloudflare Workers](https://img.shields.io/badge/Cloudflare_Workers-OpenNext-f38020?logo=cloudflare&logoColor=white)](https://workers.cloudflare.com)
[![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A524.13.1-339933?logo=node.js&logoColor=white)](https://nodejs.org)
[![pnpm](https://img.shields.io/badge/pnpm-11.18.0-f69220?logo=pnpm&logoColor=white)](https://pnpm.io)
[![Tests](https://img.shields.io/badge/tests-vitest-6e9f18?logo=vitest&logoColor=white)](https://vitest.dev)
[![GitHub repo](https://img.shields.io/badge/GitHub-tsdiokno%2Fayos--report-181717?logo=github&logoColor=white)](https://github.com/tsdiokno/ayos-report)

AyosReport helps you report street problems in your city. Take a photograph and send it. The app automatically sends the report to the correct agency. You can use one app to report different non-emergency street problems in many cities.

Installation is quick. The app protects your identity and personal data.

## Automatic Agency Reporting

The app finds the correct agency automatically. It uses the location and the type of problem. It sends your photograph and the report details to that agency. This helps the agency repair the problem faster. You do not need to send an email or complete a form.

## Easy Reporting

1. Select the "Report" button.
2. Take a photograph or upload a photograph.
3. Select the "Submit" button.

The app completes the report automatically. You do not need to write a report or complete a form.

## Many Problems, Many Cities

You can report potholes, tangled wires, incomplete bridges, damaged sidewalks, damaged water lines, and uncollected waste. You do not need to find the correct Local Government Unit (LGU) or agency. The app finds the correct agency automatically from the problem type and location.

## Tools for Officials

LGUs and agencies can set filters to show specific reports. They can save these filters to monitor the reports. They can filter by problem type, location, and area of authority. This helps them find the problems that they must repair.

## Security and Privacy

Your identity stays anonymous. Verification occurs on your device. The app uses location data only for submitted photographs and to show nearby problems. The app does not store or send personal data.

## For Developers: AI Support

The app supports artificial intelligence (AI) tools. Use your preferred software framework and Large Language Model (LLM) to modify the app or add functions. The source code is open-source on GitHub. You can contribute to the code or copy it for your own project.

---

## Tech Stack

- **Framework**: Next.js 15+ (App Router)
- **Styling**: Tailwind CSS v4
- **Icons**: Lucide React
- **Maps**: Leaflet & OpenStreetMap
- **State & Database**: Normalized, schema-versioned (`v2`) data layer with idempotent migrations (`lib/db/`), Next.js API persistence (`/api/reports`), and `useSyncExternalStore` + `localStorage` offline cache (with PostgreSQL/Supabase DDL in `supabase/migrations/`)
- **AI**: Server-side photo vision (relevance + category + description) via one manually selected provider — Gemini (default), OpenRouter, or Cloudflare Workers AI — selected with `IMAGE_VISION_PROVIDER`. Image safety moderation is a separate, non-switchable axis that uses OpenAI `/v1/moderations`. See `DEPLOY.md` Step 3.1.

---

## Getting Started

### Prerequisites

- **Node.js** 24.13.1 (see `.nvmrc`)
- **pnpm** 11.18.0 (pinned via the `packageManager` field in `package.json`)

### Setup

```bash
# Copy the example environment file (.env.local is gitignored)
cp .env.example .env.local

# Install dependencies
pnpm install

# Activate the pre-commit secret scan hook (once per clone; needs gitleaks on PATH)
git config core.hooksPath .githooks

# Run the development server
pnpm dev

# Typecheck and lint
pnpm check

# Build for production
pnpm build
```

Open [http://localhost:3000](http://localhost:3000) with your browser to experience **AyosReport**.

Supabase is optional for local development. When `SUPABASE_URL` is blank, report data is stored in `.civicreporter-db/database.json`. Local `pnpm dev` also loads starter seed data. Leave `NEXT_PUBLIC_TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY` blank to bypass Turnstile in development, and leave the `R2_*` variables blank to use the inline WebP fallback. `GEMINI_API_KEY` is listed as required for AI agency suggestions.
