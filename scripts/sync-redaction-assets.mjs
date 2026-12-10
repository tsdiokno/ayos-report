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
 *               Two pinned artifacts: the YuNet face detector (blur) and the MobileNetV2 int8
 *               classifier (client photo cost gate, `CLIENT_GATE_MODE = 'model'` only).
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
const publicClassifier = join(root, 'public', 'models', 'classifier');
const ortRoot = join(publicModels, 'ort');

/** Runtime files ORT's wasm execution provider loads. Default (non-JSEP) build on purpose. */
const ORT_FILES = ['ort-wasm-simd-threaded.wasm', 'ort-wasm-simd-threaded.mjs'];

/**
 * Pinned upstream artifacts. `media.githubusercontent.com` because the repo stores Git LFS.
 *
 * Pinned to the **commit** that last changed the model, not to `main`: a moving ref plus a sha256
 * check would still fail the build on an upstream edit, but a fixed ref makes the build
 * reproducible and the failure attributable.
 *
 * fp32, never the `_int8bq` export. The block-quantized file loads and builds a session, then
 * refuses every `run()` on ORT's wasm EP: its 64 `DequantizeLinear` nodes carry `block_size`, and
 * the CPU/wasm kernel only implements per-tensor QDQ
 * (`block_size must be 0 for per-tensor quantization`). Blocked int8 has no kernel here, so the
 * smaller file was the reason the blur never ran at all. The fp32 export is 227 KB — negligible
 * next to the ~14 MB runtime — and keeps the identical static `1x3x640x640` contract.
 */
const YUNET = {
  commit: 'f12e12798e8314f7c074a6656816c048dcc95b7a',
  file: 'face_detection_yunet_2023mar.onnx',
  size: 232589,
  sha256: '8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4',
  output: 'yunet-faces-fp32.onnx',
};
const YUNET_BASE = `https://media.githubusercontent.com/media/opencv/opencv_zoo/${YUNET.commit}/models/face_detection_yunet`;
const YUNET_LICENSE = `https://raw.githubusercontent.com/opencv/opencv_zoo/${YUNET.commit}/models/face_detection_yunet/LICENSE`;

/**
 * Client photo cost gate (`lib/moderation/image/clientGate/`): an off-the-shelf ImageNet int8
 * classifier. Same discipline as the detector above — pinned `size` + `sha256`, promoted notice,
 * never a build dependency, and `--check` proves the committed bytes still match.
 *
 * Pinned against the ONNX Model Zoo's validated MobileNet (opset 12, Apache-2.0). LFS objects are
 * served from `media.githubusercontent.com`; a plain `raw.githubusercontent.com` fetch returns a
 * ~132-byte pointer, which is why size AND hash are asserted rather than the HTTP status.
 */
const CLASSIFIER = {
  commit: 'main',
  path: 'validated/vision/classification/mobilenet/model/mobilenetv2-12-int8.onnx',
  size: 3_655_033,
  sha256: 'cc028fe6cae7bc11a4ff53cfc9b79c920e8be65ce33a904ec3e2a8f66d77f95f',
  output: 'mobilenetv2-12-int8.onnx',
};
const CLASSIFIER_BASE = `https://media.githubusercontent.com/media/onnx/models/${CLASSIFIER.commit}`;
const CLASSIFIER_LICENSE = `https://raw.githubusercontent.com/onnx/models/${CLASSIFIER.commit}/LICENSE`;

const args = new Set(process.argv.slice(2));
const wantWeights = args.has('--weights');
const checkOnly = args.has('--check');

function log(message) {
  console.log(`[model-assets] ${message}`);
}

function fail(message) {
  console.error(`[model-assets] ${message}`);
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

/**
 * Fetches one pinned artifact plus its licence notice and proves both before writing either.
 * One implementation for every model group: a second copy would drift on the LFS-pointer check,
 * which is the failure that silently ships a 131-byte "model".
 */
async function syncPinnedArtifact({ dir, label, output, url, licenseUrl, size, expectedSha256 }) {
  const target = join(dir, output);
  const licenseTarget = join(dir, 'LICENSE');

  if (checkOnly) {
    if (!existsSync(target)) fail(`missing ${output}`);
    const bytes = readFileSync(target);
    if (bytes.byteLength !== size || sha256(bytes) !== expectedSha256) {
      fail(`${output} does not match the pinned size/sha256`);
    }
    if (!existsSync(licenseTarget)) fail(`missing LICENSE next to ${output}`);
    log(`${label} ok`);
    return;
  }

  log(`downloading ${label} ${output} (${size}B)`);
  const bytes = await fetchBytes(url);
  // These repos store the models in Git LFS: a plain raw.githubusercontent.com fetch returns a
  // pointer file that loads as garbage. Verify size AND hash, never just the HTTP status.
  if (bytes.byteLength !== size) {
    fail(`expected ${size}B, received ${bytes.byteLength}B (LFS pointer?)`);
  }
  const digest = sha256(bytes);
  if (digest !== expectedSha256) {
    fail(`sha256 mismatch: expected ${expectedSha256}, got ${digest}`);
  }

  const license = await fetchBytes(licenseUrl);
  if (license.byteLength === 0) {
    fail('empty LICENSE from upstream');
  }

  mkdirSync(dir, { recursive: true });
  writeFileSync(target, bytes);
  writeFileSync(licenseTarget, license);
  log(`${label} ${output} ${bytes.byteLength}B sha256=${digest}`);
}

/**
 * Every pinned model group, verified in one place: the face detector the blur step needs, and the
 * classifier the client cost gate needs only in `model` mode (3.5 MB, never fetched in the default
 * `heuristics` mode — see `CLIENT_GATE_MODE`).
 */
async function syncWeights() {
  await syncPinnedArtifact({
    dir: publicModels,
    label: 'detector',
    output: YUNET.output,
    url: `${YUNET_BASE}/${YUNET.file}`,
    licenseUrl: YUNET_LICENSE,
    size: YUNET.size,
    expectedSha256: YUNET.sha256,
  });
  await syncPinnedArtifact({
    dir: publicClassifier,
    label: 'classifier',
    output: CLASSIFIER.output,
    url: `${CLASSIFIER_BASE}/${CLASSIFIER.path}`,
    licenseUrl: CLASSIFIER_LICENSE,
    size: CLASSIFIER.size,
    expectedSha256: CLASSIFIER.sha256,
  });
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


