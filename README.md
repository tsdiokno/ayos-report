# AyosReport · Philippine Civic Urban Watchdog & Agency Accountability Platform

**AyosReport** is an open-source, mobile-first civic watchdog application designed for the Philippines. It empowers everyday citizens to document, verify, and resolve public urban hazards (potholes, dangling spaghetti wires, drainage blockages, broken streetlights, and transit breakdowns) with automated accountability delegation to government agencies.

---

## Key Features

1. **Anonymous, Frictionless Reporting**
   - Clean, rapid reporting workflow with 140-character Twitter-style issue summaries.
   - Automatic photo compression and metadata-based location extraction.
   - Interactive OpenStreetMap pin picker for pinpointing coordinates anywhere in the Philippines.
   - Single toggle for **"Severe or dangerous"** hazards.

2. **Accountability & Agency Delegation**
   - Automatically maps reported issues to the legally responsible Philippine government agency (DPWH, MMDA, Meralco, Maynilad/Manila Water, Local City Hall/Barangay, DOTr/LTFRB, DICT/Telcos, and BFP/PNP).
   - AI auto-detection powered by server-side Gemini API.

3. **Direct Escalation ("Report Now")**
   - Direct phone contact trigger (`tel:`) to official agency emergency and action hotlines (e.g. 165-02 for DPWH, 136 for MMDA, 8888 for LGUs, 16211 for Meralco, 911 for BFP/PNP).
   - Pre-formatted complaint email (`mailto:`) with tracking numbers, street addresses, and formal grievance phrasing.
   - SMS hotlines, official government portals (8888 Citizens' Portal), and one-click clipboard copying for chat and social media.

4. **Community Verification & Quorum Resolution**
   - Citizens can vote "Been Here" to crowdsource confirmation and prioritize neglect hotspots.
   - Transparent "Has it been fixed?" verification flow allowing citizens to upload resolution proof photos.

5. **Universal Floating Dock Navigation**
   - Persistent, accessible floating dock across all viewports with oversized center action trigger.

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
