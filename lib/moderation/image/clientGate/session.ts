/**
 * DOM glue between the client gate's two tiers and the browser: one small sample of the decoded
 * canvas for the heuristics, one letterboxed 224 px tensor for the classifier.
 *
 * **Runtime ownership.** ONNX Runtime is owned by `lib/photoRedaction/models.ts` — its wasm pair
 * is pinned to a version-stamped same-origin path, single-threaded, and force-downloaded by the
 * blur setup. This module *borrows* that runtime (`getOrtRuntime`) and the streamed downloader
 * (`downloadAsset`, which also persists into the versioned Cache Storage bucket). It never
 * configures `env.wasm`, never spawns a second loader, and never fetches a second copy of the wasm
 * pair: the marginal cost of the model tier is the 3.5 MB weight and nothing else.
 *
 * **Never throws, never blocks.** Every path resolves: `null` from `classifyGateFrame` means
 * "skipped" and the caller says so in the `[gate]` ledger line. The pipeline decides what to do
 * with a `pass`, a `reject` or a `skipped`; this module only reports facts.
 */
import {
  CLIENT_GATE_INPUT_MEAN,
  CLIENT_GATE_INPUT_PX,
  CLIENT_GATE_INPUT_STD,
  CLIENT_GATE_MODE,
  CLIENT_GATE_COLD_BUDGET_MS,
  CLIENT_GATE_MODEL_TIMEOUT_MS,
  CLIENT_GATE_MODEL_URL,
  CLIENT_GATE_SAMPLE_PX,
  CLIENT_GATE_TOP_K,
  CLIENT_GATE_WARM_BUDGET_MS,
} from '@/lib/constants';
import { withTimeout } from '@/lib/asyncTimeout';
import { downloadAsset } from '@/lib/photoRedaction/assets';
import { buildLetterboxCanvas } from '@/lib/photoRedaction/draw';
import { planRedactionFrame } from '@/lib/photoRedaction/geometry';
import { getOrtRuntime } from '@/lib/photoRedaction/models';
import { parseFrameHeuristics, type FrameHeuristics } from './heuristics';
import {
  evaluateClassifierScores,
  softmax,
  toNormalizedNchw,
  topKProbabilities,
  type ClassifierDecision,
} from './imageNet';

type OrtModule = typeof import('onnxruntime-web');
type OrtSession = import('onnxruntime-web').InferenceSession;

let sessionPromise: Promise<OrtSession | null> | null = null;
let warmPromise: Promise<boolean> | null = null;
let warm = false;

/** True when this deployment runs the model tier at all (one constant, `lib/constants.ts`). */
export function isClientGateModelEnabled(): boolean {
  return CLIENT_GATE_MODE === 'model';
}

/** True once the weight is on the device and the session is built. */
function isClientGateWarm(): boolean {
  return warm;
}

interface GateModel {
  ort: OrtModule;
  session: OrtSession;
}

let modelPromise: Promise<GateModel | null> | null = null;

/**
 * Yields out of the current task before compiling wasm on the main thread. The blur preload does
 * the same thing for its own session and deliberately does not export its scheduler, so this is
 * the gate's own (bounded) yield rather than a shared seam with a private helper.
 */
function waitForIdle(): Promise<void> {
  if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
    return new Promise<void>((resolve) => {
      window.requestIdleCallback(() => resolve(), { timeout: 500 });
    });
  }
  return new Promise<void>((resolve) => setTimeout(resolve, 0));
}

async function buildModel(): Promise<GateModel | null> {
  const ort = await getOrtRuntime();
  if (!ort) return null;

  const downloaded = await downloadAsset(CLIENT_GATE_MODEL_URL, {
    keepBytes: true,
    persist: true,
    timeoutMs: CLIENT_GATE_MODEL_TIMEOUT_MS,
    // A missing weight is a deployment fact, not the citizen's problem: the caller records
    // `skipped` and the photo continues.
    stallMs: CLIENT_GATE_MODEL_TIMEOUT_MS,
  });
  if (!downloaded.bytes) return null;

  await waitForIdle();
  const session = await ort.InferenceSession.create(downloaded.bytes, {
    executionProviders: ['wasm'],
    graphOptimizationLevel: 'all',
  });
  return { ort, session };
}

function getGateModel(): Promise<GateModel | null> {
  if (!isClientGateModelEnabled()) return Promise.resolve(null);
  if (!modelPromise) {
    modelPromise = withTimeout(buildModel(), CLIENT_GATE_MODEL_TIMEOUT_MS * 2).then((model) => {
      // Retry on the next photo instead of caching a failure for the whole session.
      if (!model) modelPromise = null;
      return model;
    });
  }
  return modelPromise;
}

/**
 * Warms the model tier. Called once the blur setup finished, so it never competes with the
 * privacy-critical download for bandwidth, and never as part of the forced progress bar (an
 * optional gate must not lengthen the wait it exists to save).
 */
export function warmClientGate(): Promise<boolean> {
  if (!isClientGateModelEnabled()) return Promise.resolve(false);
  if (warm) return Promise.resolve(true);
  if (warmPromise) return warmPromise;

  warmPromise = getGateModel()
    .then((model) => {
      if (!model) {
        warmPromise = null;
        return false;
      }
      warm = true;
      return true;
    })
    .catch(() => {
      warmPromise = null;
      return false;
    });
  return warmPromise;
}

/** Joins an in-flight warm-up for at most `waitMs`; `false` means the caller should skip. */
export async function ensureClientGateReady(waitMs: number): Promise<boolean> {
  if (!isClientGateModelEnabled()) return false;
  if (warm) return true;
  if (!warmPromise) void warmClientGate();
  if (waitMs <= 0) return warm;
  const ready = await withTimeout(warmClientGate(), waitMs);
  return ready === true;
}

/**
 * Samples the already-decoded canvas once for the heuristic tier. Stretching to a square is
 * deliberate: these statistics describe detail and brightness, not geometry, and a letterbox
 * would add black padding that reads as "no detail".
 */
export function sampleGateFrame(source: CanvasImageSource): FrameHeuristics | null {
  if (typeof document === 'undefined') return null;
  const size = CLIENT_GATE_SAMPLE_PX;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(source, 0, 0, size, size);
    const { data } = ctx.getImageData(0, 0, size, size);
    canvas.width = 0;
    canvas.height = 0;
    return parseFrameHeuristics(data, size);
  } catch {
    return null;
  }
}

/**
 * Runs the classifier on one letterboxed frame. `null` = skipped (model unavailable, wrong input
 * shape, inference failure); the caller reports that reason in the ledger line instead of
 * inventing a verdict.
 */
export async function classifyGateFrame(frame: {
  image: CanvasImageSource;
  width: number;
  height: number;
}): Promise<ClassifierDecision | null> {
  if (typeof document === 'undefined') return null;

  const model = await getGateModel();
  if (!model) return null;

  // `square` + `stride: 1` is the tested letterbox geometry: exact CLIENT_GATE_INPUT_PX on both
  // axes, aspect preserved, centred, never upscaled past the source's own detail.
  const plan = planRedactionFrame(
    { width: frame.width, height: frame.height },
    CLIENT_GATE_INPUT_PX,
    { mode: 'square', stride: 1 }
  );
  if (plan.frameWidth !== CLIENT_GATE_INPUT_PX || plan.frameHeight !== CLIENT_GATE_INPUT_PX) {
    return null;
  }

  const input = buildLetterboxCanvas(frame.image, plan);
  try {
    const ctx = input.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    const { data } = ctx.getImageData(0, 0, plan.frameWidth, plan.frameHeight);
    const tensor = new model.ort.Tensor(
      'float32',
      toNormalizedNchw(data, plan.frameWidth, CLIENT_GATE_INPUT_MEAN, CLIENT_GATE_INPUT_STD),
      [1, 3, plan.frameWidth, plan.frameHeight]
    );

    const inputName = model.session.inputNames[0] ?? 'input';
    // Bounded like every other host signal in this pipeline: a wasm inference that never returns
    // must not hold the citizen's spinner, it must skip.
    const budget = isClientGateWarm() ? CLIENT_GATE_WARM_BUDGET_MS : CLIENT_GATE_COLD_BUDGET_MS;
    const results = await withTimeout(
      model.session.run({ [inputName]: tensor }),
      budget
    );
    if (!results) return null;
    const outputName = model.session.outputNames[0];
    const output = outputName ? results[outputName] : Object.values(results)[0];
    if (!output) return null;

    const scores = output.data as Float32Array;
    return evaluateClassifierScores(topKProbabilities(softmax(scores), CLIENT_GATE_TOP_K));
  } catch (err) {
    console.warn('[gate] classifier run failed (fail open):', err);
    return null;
  } finally {
    input.width = 0;
    input.height = 0;
  }
}


