import { defineConfig, devices } from '@playwright/test';

/**
 * Visual regression config for the modal surfaces.
 *
 * Runs against the real dev server (`.next-dev/`, demo seed data) because every
 * modal is opened the way a citizen opens it: no component is mounted directly.
 * Screenshots are element-scoped (`toHaveScreenshot()` on `[role="dialog"]`), which
 * is why the Leaflet/MapLibre surfaces behind a sheet never reach the comparison.
 *
 * One worker: Next's dev server compiles a route on first hit, so parallel workers
 * would race the same compile and compare a half-painted sheet.
 */
const PORT = Number(process.env.PLAYWRIGHT_PORT || 3000);
const BASE_URL = `http://127.0.0.1:${PORT}`;

export default defineConfig({
  testDir: './tests',
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  timeout: 90_000,
  reporter: [['list']],
  expect: {
    timeout: 20_000,
    toHaveScreenshot: {
      // Tailwind `animate-in`/`zoom-in` runs on open; a settled sheet is the contract.
      animations: 'disabled',
      caret: 'hide',
      // Glyph anti-aliasing differs by a few pixels between Chromium builds on
      // macOS/Linux/Windows; layout or colour drift is orders of magnitude larger.
      maxDiffPixels: 60,
    },
  },
  use: {
    baseURL: BASE_URL,
    // Tall enough that no sheet hits its `max-h-[9*dvh]` clamp: a clamped panel
    // lands on a fractional height, which shifts every glyph by a subpixel between
    // runs. A generous viewport keeps each modal at its natural, content-driven size.
    viewport: { width: 1280, height: 1200 },
    deviceScaleFactor: 1,
    colorScheme: 'light',
    trace: 'off',
    video: 'off',
    screenshot: 'off',
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1280, height: 1200 },
        deviceScaleFactor: 1,
      },
    },
    {
      // The mobile engine the redaction path targets. Scoped to the redaction spec so the modal
      // pixel baselines do not run (and do not need baselines) a second time.
      name: 'webkit',
      testMatch: /redaction\.spec\.ts/,
      use: {
        ...devices['Desktop Safari'],
        viewport: { width: 1280, height: 1200 },
        deviceScaleFactor: 1,
      },
    },
  ],
  webServer: {
    // `pnpm dev` bootstraps the OpenNext/Wrangler platform proxy for the `AI`
    // binding, so the shell that starts it needs `wrangler login` or a
    // CLOUDFLARE_API_TOKEN/CLOUDFLARE_ACCOUNT_ID pair; without auth `next dev`
    // exits before serving. An already-running dev server is reused instead.
    command: 'pnpm dev',
    url: BASE_URL,
    reuseExistingServer: !process.env.CI,
    timeout: 300_000,
    stdout: 'ignore',
    stderr: 'pipe',
  },
});
