#!/usr/bin/env node
/**
 * Rasterises the iOS launch images under `public/splash/` from `public/icon.svg`.
 *
 * Why this exists: an installed iOS web app with no `apple-touch-startup-image` gets the OS's blank
 * launch screen instead of a branded one, and that blank screen is **black** in dark appearance —
 * which is what a citizen sees on a cold start or after iOS relaunches the webview following memory
 * pressure. The images are the difference between "loading" and "broken". iOS scales a launch image
 * to fit the screen, so each device class needs its own exact pixel size; the media queries written
 * into `lib/appleSplashImages.ts` are what lets the OS pick the right one.
 *
 * Two outputs, both generated here so they cannot disagree:
 *
 *   `public/splash/apple-splash-<css>@<dpr>.png`  cream canvas, centred mark
 *   `lib/appleSplashImages.ts`                    the `metadata.appleWebApp.startupImage` table
 *
 * Both are committed, like `public/psgc/`: the output is a build artifact that changes only when the
 * device table or the surface colour changes, so nothing runs during `dev` / `build` / `deploy` and
 * the Workers Free CPU budget is untouched. Re-run with `pnpm splash:build`.
 *
 * The colour has exactly one home — `APP_SURFACE_HEX` in `lib/brand.ts` — read out of the source
 * with a strict pattern and refused if absent, the same way `sync-redaction-assets.mjs` reads the
 * ORT version out of `lib/constants.ts`. A launch image one shade off the app body reads as a flash
 * at the moment the citizen is deciding whether the app opened.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const brandPath = join(root, 'lib', 'brand.ts');
const iconPath = join(root, 'public', 'icon.svg');
const splashDir = join(root, 'public', 'splash');
const tablePath = join(root, 'lib', 'appleSplashImages.ts');

const surfaceHex = /APP_SURFACE_HEX\s*=\s*'(#[0-9A-Fa-f]{6})'/.exec(
  readFileSync(brandPath, 'utf8')
)?.[1];
if (!surfaceHex) {
  console.error('build-splash-images: APP_SURFACE_HEX not found in lib/brand.ts');
  process.exit(1);
}

/**
 * The device classes worth targeting, in CSS pixels at their device pixel ratio. Portrait for every
 * device; landscape as well for the iPads, which are the only ones a citizen turns sideways. A
 * device not listed still boots — iOS falls back to the launch screen colour, which is light
 * (`colorScheme: 'light'` in `app/layout.tsx`), not the dark appearance's black.
 */
const DEVICES = [
  { w: 320, h: 568, dpr: 2 }, // iPhone SE (1st gen), 5
  { w: 375, h: 667, dpr: 2 }, // iPhone 6/7/8, SE (2nd/3rd gen)
  { w: 375, h: 812, dpr: 3 }, // iPhone X/XS/11 Pro, 12/13 mini
  { w: 390, h: 844, dpr: 3 }, // iPhone 12/13/14
  { w: 393, h: 852, dpr: 3 }, // iPhone 14 Pro/15/15 Pro/16
  { w: 402, h: 874, dpr: 3 }, // iPhone 16 Pro
  { w: 414, h: 736, dpr: 3 }, // iPhone 6+/7+/8+
  { w: 414, h: 896, dpr: 2 }, // iPhone XR/11
  { w: 414, h: 896, dpr: 3 }, // iPhone XS Max/11 Pro Max
  { w: 428, h: 926, dpr: 3 }, // iPhone 12/13 Pro Max, 14 Plus
  { w: 430, h: 932, dpr: 3 }, // iPhone 14 Pro Max, 15 Plus/Pro Max, 16 Plus
  { w: 440, h: 956, dpr: 3 }, // iPhone 16 Pro Max
  { w: 744, h: 1133, dpr: 2, landscape: true }, // iPad mini (6th gen)
  { w: 768, h: 1024, dpr: 2, landscape: true }, // iPad 9.7", mini
  { w: 820, h: 1180, dpr: 2, landscape: true }, // iPad Air 10.9", iPad (10th gen)
  { w: 834, h: 1112, dpr: 2, landscape: true }, // iPad Pro 10.5"
  { w: 834, h: 1194, dpr: 2, landscape: true }, // iPad Pro 11", Air 11"
  { w: 834, h: 1210, dpr: 2, landscape: true }, // iPad Pro 11" (M4)
  { w: 1024, h: 1366, dpr: 2, landscape: true }, // iPad Pro 12.9", Air 13"
];

/** The mark is sized off the short side, so a landscape iPad does not get a billboard. */
const MARK_RATIO = 0.34;

/** `sizesOf` pairs an image with the media query the OS matches it by. */
function sizesOf({ w, h, dpr, landscape }) {
  const portrait = { w, h, dpr, orientation: 'portrait' };
  if (!landscape) return [portrait];
  return [{ w: h, h: w, dpr, orientation: 'landscape' }, portrait];
}

function fileOf({ w, h, dpr, orientation }) {
  const suffix = orientation === 'portrait' ? '' : '-landscape';
  return `apple-splash-${w}x${h}@${dpr}${suffix}.png`;
}

function mediaOf({ w, h, dpr, orientation }) {
  const query = `(device-width: ${w}px) and (device-height: ${h}px) and (-webkit-device-pixel-ratio: ${dpr})`;
  return orientation === 'portrait' ? query : `${query} and (orientation: landscape)`;
}

rmSync(splashDir, { recursive: true, force: true });
mkdirSync(splashDir, { recursive: true });

const icon = readFileSync(iconPath);
const entries = [];

for (const device of DEVICES) {
  for (const size of sizesOf(device)) {
    const width = size.w * size.dpr;
    const height = size.h * size.dpr;
    const mark = Math.round(Math.min(width, height) * MARK_RATIO);

    const markBuffer = await sharp(icon).resize(mark, mark).png().toBuffer();
    const file = fileOf(size);
    await sharp({ create: { width, height, channels: 3, background: surfaceHex } })
      .composite([
        {
          input: markBuffer,
          top: Math.round((height - mark) / 2),
          left: Math.round((width - mark) / 2),
        },
      ])
      .png({ compressionLevel: 9 })
      .toFile(join(splashDir, file));

    entries.push({ url: `/splash/${file}`, media: mediaOf(size) });
  }
}

writeFileSync(
  tablePath,
  `// Generated by scripts/build-splash-images.mjs — do not edit by hand.
// Regenerate with \`pnpm splash:build\`. Read by app/layout.tsx as
// \`metadata.appleWebApp.startupImage\`: the OS picks the entry whose media query matches the
// screen, so a missing entry means the device falls back to the launch screen colour.

export interface AppleSplashImage {
  url: string;
  media: string;
}

export const APPLE_SPLASH_IMAGES: AppleSplashImage[] = [
${entries.map((entry) => `  { url: '${entry.url}', media: '${entry.media}' },`).join('\n')}
];
`
);

console.log(`build-splash-images: wrote ${entries.length} launch images to public/splash/`);
