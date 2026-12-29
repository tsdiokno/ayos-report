# Architecture Overview

## Philosophy

AyosReport was built using **human-guided vibe coding**: all features, user flows, and behaviors were designed by a human, while implementation was generated with AI assistance. AI was also leveraged to bridge gaps in best practices—such as setting up automated deployment pipelines via GitHub Actions and hosting on Cloudflare Workers.

Behind the app's user-facing promises—ease of use, security, privacy, and speed—are three core architectural principles:

1. **Free-Tier Resilience:** The stack is intentionally wired together to run on free tiers, minimizing the risk of runaway infrastructure costs during traffic spikes.

2. **Low-to-No Human Moderation:** Safety, routing, agency follow-ups, and issue verification are handled by deterministic algorithms and cloud AI rather than manual reviewers.

3. **AI-Ready Codebase:** Built for AI, with AI—enforcing strict engineering standards so both humans and coding agents can navigate and contribute safely.

## Tech Stack

| Layer | Technology | Purpose | 
| ----- | ----- | ----- | 
| **Compute & Edge** | Cloudflare Workers | Serverless API endpoints, cron jobs, and automation | 
| **Database** | Supabase (Prod) / Local JSON (Dev) | Primary data store | 
| **Storage & CDN** | Cloudflare R2 | Static asset delivery & pre-compiled JSON snapshots | 
| **CI/CD & Jobs** | GitHub Actions | Automated deployments, scheduled jobs, directory crawling | 
| **Security** | Cloudflare Turnstile, Dependabot | Bot/spam protection & upstream dependency monitoring | 
| **AI & Moderation** | OpenAI Moderation, Google Gemini | Safety filtering, classification, jurisdiction validation | 
| **Maps** | Leaflet + OSM (Dev) / CARTO (Prod) | Interactive mapping & free-tier autocomplete | 

## Core Systems

### 1. Image Upload Pipeline

The image pipeline is the core of AyosReport's user experience. It eliminates tedious form-filling, filters submissions with minimal manual oversight, and keeps bandwidth, storage, and compute costs low by splitting work between **deterministic on-device processing** and **cloud-based AI**.

```mermaid
flowchart LR
    A[User Device<br/>EXIF • Compress • Spam Check • Redact] --> B[Cloudflare Turnstile<br/>Bot Protection]
    B --> C[OpenAI Moderation<br/>Safety Filter]
    C --> D[Google Gemini<br/>Classification & Context]
    D --> E{Hybrid Routing<br/>Deterministic vs. AI}
    E -->|Match / Override| F[Agency Dispatch<br/>Email & Permalink]
```

* **On-Device Processing:** Lightweight, pre-loaded binaries are cached locally on the user's device to handle **EXIF extraction**, **image compression**, **initial spam filtering**, and **redaction** before data leaves the device.

* **Cloud-Based AI Processing:** Uploaded images are routed to **OpenAI's Moderation API** for safety filtering and **Google Gemini** to analyze contents and map them to the app's predefined (deterministic) issue categories.

* **Hybrid Routing & Jurisdiction Validation:** Pairing visual classification with location data automatically identifies the responsible agency. If the visual context contradicts traditional map data (e.g., recognizing an *eskinita*/alley instead of a highway), the AI overrides the deterministic engine and reroutes the report to the correct jurisdiction.

### 2. Mapping & Geospatial Jurisdiction

* **Mapping Stack:** Built on **Leaflet**. It uses **OpenStreetMap** tiles for local development and switches to **CARTO** in production for better resource efficiency and cost control, paired with a reliable free-tier autocomplete service.
* **Custom Barangay Boundaries (PSGC Level 4):** Default reverse-geocoding results can be inaccurate for local administrative divisions. To fix this, the map overlays **PSGC Level 4 (Barangay) polygon boundaries** to perform accurate jurisdiction placement.
* **Shared Data Structure:** The polygon and jurisdiction structure is shared between the backend and the frontend filter component, keeping map display, issue filtering, and agency routing strictly in sync.

### 3. Traffic Spike Protection, Security & Cost Efficiency

Designed for an initial release with limited resources, the stack (**Cloudflare Workers**, **Cloudflare R2**, **Supabase**, and **GitHub**) is intentionally wired together to run on **free tiers**. This ensures the app stays fast and resilient against sudden traffic spikes while minimizing the risk of runaway infrastructure costs if usage grows.

* **Static Asset Delivery:** Static files and assets are served through **Cloudflare R2** (CDN) rather than hitting the application server directly.

* **Pre-compiled JSON Snapshots:** Scheduled cron jobs (run via **GitHub Actions** and **Cloudflare Workers**) periodically compile application data into static JSON files.

* **Client-Side Caching:** When users load the app, it fetches these pre-generated JSON snapshots instead of repeatedly querying the server or making redundant R2 calls.

* **Bot & Spam Protection:** Submission endpoints are guarded by **Cloudflare Turnstile** to automatically block spam, bots, and high-volume barrages before they hit backend resources.

* **Automatic Kill Switch / Valve Suppressor:** The app continuously monitors traffic conditions and uses environment-variable-driven circuit breakers to automatically enable stopgaps during high traffic spikes. Developers can also trigger this manually by toggling the environment variable and pushing a deployment.

### 4. Automated Dispatch, Follow-Ups & Crowdsourced Verification

To uphold **low-to-no human moderation**, automated workflows and deterministic algorithms manage agency communication and issue lifecycles end-to-end:

* **Self-Updating Agency Directory:** An automated job periodically crawls the web to keep agency email addresses up to date, mapping contacts to specific jurisdictions and issue categories.

* **Comprehensive Dispatch Emails:** Each report dispatches a formal email containing everything an agency needs to act—uploaded images, exact coordinates, issue classification, and permalinks—mirroring what is displayed in the app.

* **Community-Triggered Follow-Ups ("I've Seen This"):** Instead of a simple upvote button, a deterministic algorithm monitors organic, non-spammy confirmations that an issue is still present. Once a report crosses the threshold, the system automatically re-dispatches a follow-up email.

* **Crowdsourced Resolution ("Fixed"):** Users can mark an issue as resolved, with or without submitting photo proof through the image pipeline. Because AyosReport is a crowdsourced platform rather than a first-party inspector, a **deterministic, non-AI scoring system** filters out spam or coordinated false reporting to mathematically infer whether an issue is genuinely fixed.

* **Anti-Spam Rate Limiting:** A deterministic throttling algorithm regulates how frequently emails are sent per issue over a given timeframe, preventing agency inboxes from being flooded and protecting sender reputation.

### 5. Anonymous Identity & Blind Account Recovery

AyosReport deliberately avoids traditional user accounts, emails, or passwords to protect the **privacy and anonymity** of reporters. Instead, it uses a **blind identity model**:

* **Passphrase-Based Identity:** No signup form is required. The app generates a unique passphrase locally for the user to serve as their anonymous identity.

* **Device Challenge-Response:** To verify and reconcile identity without storing personally identifiable information (PII), the server issues a challenge tied to the device and reconciles the response with the client.

* **Accountless Restoration:** Users can restore their history and state on a device using their passphrase, giving them continuity without exposing who they are.

### 6. Code Quality, Maintainability & End-to-End Security

Following a major UI refactor that introduced shared helpers and utilities, the repository enforces strict engineering standards typical of mature human-maintained projects:

* **DRY & Modular Architecture:** Shared components, helpers, and utilities are favored over duplicated code, keeping the codebase clean, readable, and AI-legible.

* **Automated Quality Gates:** Built-in checks catch code duplication, circular dependencies, and dependency issues early.

* **End-to-End Security:** Security checks run both inside the codebase and upstream on GitHub via **Dependabot** to keep dependencies and builds continuously monitored.

## Local Development

* **Zero-Config Local Data:** You do **not** need to connect to Supabase to run the app locally. Local development uses static **JSON files and dummy data**, which are automatically stripped out upon deployment in favor of live Supabase data in production.

> **Note:** This project uses **`pnpm`** rather than `npm` for faster installs, better disk efficiency, and a smoother developer experience (DX).

### Quick Start

```bash
# Install dependencies
pnpm install

# Start the local development server
pnpm dev
```

## AI-Ready Repository

To align with modern agentic workflows, the repository includes dedicated context and configuration files:

* **`AGENTS.md`** — Expected conventions, architecture notes, and agent guidance.

* **`.clinerules`** — Rules and strategies documenting how AI agents interact with and contribute to this project.