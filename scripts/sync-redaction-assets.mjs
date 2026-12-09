#!/usr/bin/env node
/**
 * Materialises the two client-side redaction asset groups under `public/models/redaction/`.
 *
 * Why this exists: the blur cannot run until ONNX Runtime's wasm pair and the face-detector
 * weights are real files served from this origin. A missing weight file is not a loud failure
 * — `startRedactionPreload()` reports `weights_missing`, which is deliberately silent — so the
 * deployment would post unreadable faces without telling anyone. This script makes the assets
 * a build input instead of a hope.
 *
 * Two groups, two lifecycles:
 *
 *   `ort/`      generated on every `dev` / `build` / `preview` / `deploy` from the installed
 *               `onnxruntime-web` package, so the served runtime can never drift from the
 *               lockfile. Never committed (`public/models/redaction/ort/` is gitignored).
 *   weights     committed once, verified against a pinned sha256. Downloaded only with
 *               `--weights`, because it needs the network and must not be a build dependency.
 *
 * The ORT version has exactly one home: `REDACTION_ORT_VERSION` in `lib/constants.ts`. This
 * script reads it from there and refuses to run when it disagrees with the installed package,
 * because a mismatched wasm pair is a corrupt session rather than a slow one.
 *
 * Usage:
 *   node scripts/sync-redaction-assets.mjs              # ORT pair only (default, offline)
 *   node scripts/sync-redaction-assets.mjs --weights     # also fetch the detector + LICENSE
 *   node scripts/sync-redaction-assets.mjs --check       # verify only, write nothing
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const constantsPath = join(root, 'lib', 'constants.ts');
const publicModels = join(root, 'public', 'models', 'redaction');
const ortRoot = join(publicModels, 'ort');

/** Runtime files ORT's wasm execution provider loads. Default (non-JSEP) build on purpose. */
const ORT_FILES = ['ort-wasm-simd-threaded.wasm', 'ort-wasm-simd-threaded.mjs'];

/** Pinned upstream artifacts. `media.githubusercontent.com` because the repo stores Git LFS. */
const YUNET = {
  commit: 'main',
  file: 'face_detection_yunet_2023mar_int8bq.onnx',
  size: 122489,
  sha256: '49f000ec501fef24739071fc7e68267d32209045b6822c0c72dce1da25726f10',
  output: 'yunet-faces-int8.onnx',
};
const YUNET_BASE = `https://media.githubusercontent.com/media/opencv/opencv_zoo/${YUNET.commit}/models/face_detection_yunet`;
const YUNET_LICENSE = `https://raw.githubusercontent.com/opencv/opencv_zoo/${YUNET.commit}/models/face_detection_yunet/LICENSE`;

const args = new Set(process.argv.slice(2));
const wantWeights = args.has('--weights');
const checkOnly = args.has('--check');

function log(message) {
  console.log(`[redaction-assets] ${message}`);
}

function fail(message) {
  console.error(`[redaction-assets] ${message}`);
  process.exit(1);
}

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

/** Reads `REDACTION_ORT_VERSION` out of `lib/constants.ts` (the one home for that fact). */
function readPinnedOrtVersion() {
  const source = readFileSync(constantsPath, 'utf8');
  const match = source.match(/REDACTION_ORT_VERSION\s*=\s*['"]([^'"]+)['"]/);
  if (!match) {
    fail('REDACTION_ORT_VERSION is not declared in lib/constants.ts');
  }
  return match[1];
}

function installedOrtVersion() {
  const manifest = join(root, 'node_modules', 'onnxruntime-web', 'package.json');
  if (!existsSync(manifest)) {
    fail('onnxruntime-web is not installed; run `pnpm install` first');
  }
  return JSON.parse(readFileSync(manifest, 'utf8')).version;
}

/** Copies the wasm pair for the pinned version and drops every other version directory. */
function syncOrtPair(version) {
  const sourceDir = join(root, 'node_modules', 'onnxruntime-web', 'dist');
  const targetDir = join(ortRoot, version);

  for (const file of ORT_FILES) {
    const source = join(sourceDir, file);
    if (!existsSync(source)) {
      fail(`onnxruntime-web@${version} is missing ${file}`);
    }
    const bytes = readFileSync(source);
    if (bytes.byteLength === 0) {
      fail(`${file} is empty`);
    }
    if (checkOnly) {
      const served = join(targetDir, file);
      if (!existsSync(served) || !readFileSync(served).equals(bytes)) {
        fail(`${served} is missing or stale compared with node_modules`);
      }
      continue;
    }
    mkdirSync(targetDir, { recursive: true });
    writeFileSync(join(targetDir, file), bytes);
    log(`ort ${file} ${bytes.byteLength}B -> public/models/redaction/ort/${version}/`);
  }

  // A stale version directory would ship a second 14 MB runtime that nothing references.
  if (existsSync(ortRoot)) {
    for (const entry of readdirSync(ortRoot, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name === version) continue;
      if (checkOnly) {
        fail(`stale runtime directory public/models/redaction/ort/${entry.name}`);
      }
      rmSync(join(ortRoot, entry.name), { recursive: true, force: true });
      log(`pruned stale runtime directory ort/${entry.name}`);
    }
  }
}

async function fetchBytes(url) {
  const response = await fetch(url, { redirect: 'follow' });
  if (!response.ok) {
    fail(`${url} -> HTTP ${response.status}`);
  }
  return new Uint8Array(await response.arrayBuffer());
}

/** Fetches the pinned detector + its MIT notice and proves both before writing either. */
async function syncWeights() {
  const target = join(publicModels, YUNET.output);
  const licenseTarget = join(publicModels, 'LICENSE');

  if (checkOnly) {
    if (!existsSync(target)) fail(`missing ${YUNET.output}`);
    const bytes = readFileSync(target);
    if (bytes.byteLength !== YUNET.size || sha256(bytes) !== YUNET.sha256) {
      fail(`${YUNET.output} does not match the pinned size/sha256`);
    }
    if (!existsSync(licenseTarget)) fail('missing LICENSE next to the weights');
    log('weights ok');
    return;
  }

  log(`downloading ${YUNET.file} (${YUNET.size}B)`);
  const bytes = await fetchBytes(`${YUNET_BASE}/${YUNET.file}`);
  // The upstream repo stores these models in Git LFS: a plain raw.githubusercontent.com fetch
  // returns a 131-byte pointer that loads as garbage. Verify size AND hash, never just status.
  if (bytes.byteLength !== YUNET.size) {
    fail(`expected ${YUNET.size}B, received ${bytes.byteLength}B (LFS pointer?)`);
  }
  const digest = sha256(bytes);
  if (digest !== YUNET.sha256) {
    fail(`sha256 mismatch: expected ${YUNET.sha256}, got ${digest}`);
  }

  const license = await fetchBytes(YUNET_LICENSE);
  if (license.byteLength === 0) {
    fail('empty LICENSE from upstream');
  }

  mkdirSync(publicModels, { recursive: true });
  writeFileSync(target, bytes);
  writeFileSync(licenseTarget, license);
  log(`weights ${YUNET.output} ${bytes.byteLength}B sha256=${digest}`);
}

const pinned = readPinnedOrtVersion();
const installed = installedOrtVersion();
if (pinned !== installed) {
  fail(
    `REDACTION_ORT_VERSION (${pinned}) does not match the installed onnxruntime-web ` +
      `(${installed}). Bump the constant in lib/constants.ts, then re-run this script.`
  );
}

syncOrtPair(pinned);
if (wantWeights) {
  await syncWeights();
}

log(checkOnly ? 'all redaction assets verified' : 'redaction assets ready');


