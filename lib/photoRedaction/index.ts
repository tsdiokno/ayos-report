import {
  IMAGE_UPLOAD_MAX_PX,
  REDACTION_COLD_BUDGET_MS,
  REDACTION_DETECT_ATTEMPTS,
  REDACTION_DETECT_MAX_PX,
  REDACTION_DRAW_MAX_PX,
  REDACTION_FACE_MAX_ASPECT,
  REDACTION_FACE_MIN_ASPECT,
  REDACTION_FACE_MIN_PX,
  REDACTION_FACE_NMS_IOU,
  REDACTION_FACE_PAD_RATIO,
  REDACTION_FACE_SCORE_THRESHOLD,
  REDACTION_FACE_TILE_SCORE_THRESHOLD,
  REDACTION_MAX_BOXES,
  REDACTION_PLATE_DETECT_MAX_PX,
  REDACTION_PLATE_MAX_ASPECT,
  REDACTION_PLATE_MIN_ASPECT,
  REDACTION_PLATE_MIN_PX,
  REDACTION_PLATE_NMS_IOU,
  REDACTION_PLATE_PAD_RATIO,
  REDACTION_PLATE_SCORE_THRESHOLD,
  REDACTION_STYLE,
  REDACTION_TILE_ENABLED,
  REDACTION_TILE_GRID_MAX,
  REDACTION_TILE_MIN_BUDGET_MS,
  REDACTION_TILE_OVERLAP_RATIO,
  REDACTION_WARM_BUDGET_MS,
} from '@/lib/constants';
import {
  buildLetterboxCanvas,
  canvasToNchw,
  loadDrawableSource,
  renderRedactedPhoto,
  type DrawableSource,
} from './draw';
import {
  mapDetectBoxToSource,
  nonMaxSuppress,
  padAndClampBox,
  planDetectFrames,
  translateBox,
  type DetectFrameMode,
  type DetectFrameSpec,
} from './geometry';
import {
  getFaceSession,
  getOrtRuntime,
  getPlateSession,
  getRedactionSessionFacts,
  releaseRedactionSessions,
  resetRedactionSessions,
  runSessionBounded,
} from './models';
import { decodePlateOutputs, type PlateTensor } from './plates';
import { ensureRedactionReady, isRedactionWarm } from './preload';
import { describeCauseText, describeRunFailure } from './runFailure';
import { decodeYuNetOutputs, toYuNetLogits, type YuNetTensor } from './yunet';
import type {
  BoxFrame,
  RedactionBox,
  RedactionKind,
  RedactionOutcome,
  RedactionSkipReason,
  RedactionStyle,
} from './types';

export type {
  RedactionBox,
  RedactionKind,
  RedactionOutcome,
  RedactionRecord,
  RedactionSkipReason,
  RedactionStatus,
  RedactionStyle,
} from './types';
export type { RedactionSetupSnapshot } from './preload';
export type { RedactionRuntimeFacts, RedactionSessionFacts } from './models';
export {
  getRedactionRuntimeFacts,
  getRedactionSessionFacts,
} from './models';
export {
  ensureRedactionReady,
  getRedactionSetupFailure,
  getRedactionSetupSnapshot,
  isRedactionWarm,
  redactionSetupFailureStatus,
  startRedactionPreload,
  subscribeRedactionSetup,
} from './preload';

type OrtModule = typeof import('onnxruntime-web');
type OrtSession = import('onnxruntime-web').InferenceSession;

/**
 * Client-only face (and, once a license-clean model exists, plate) redaction.
 *
 * Runs between the blank check and compression, so the R2 object, the local preview, the
 * vision-analysis frame, the CSAM probe and the AI check all receive already-redacted pixels —
 * the unredacted frame never reaches a network boundary.
 *
 * **Escalating best effort, never silently unredacted.** Every failure is recovered twice
 * before it is reported (setup retry → draw at the upload ceiling instead of the redaction
 * ceiling), because a citizen on a slow phone must still be able to file a report. `applied`
 * and `no_detections` mean the detectors ran; every other outcome is a reason the caller shows
 * to the citizen, and `decideRedactionGate` (`./gate`) decides whether that reason merely
 * informs (`best_effort`) or blocks (`require`). A failure on a *warm* setup is reported as
 * `detect_failed`, so the upload pipeline can stop before compression and offer the standard
 * step retry instead of paying for R2 and the vision call on an unblurred photo.
 *
 * There is no citizen-drawn fallback: `./preload` force-downloads every dependency of the blur
 * with a live byte percentage before the first photo is redacted, so the automatic pass is the
 * only path.
 *
 * Deliberately not exhaustive: a face in a windscreen reflection or a plate at 15 px will be
 * missed. The notice and the citizen's own judgement are the honest fallback.
 */

interface DetectorSpec {
  session: OrtSession;
  maxPx: number;
  mode: DetectFrameMode;
  kind: Extract<RedactionKind, 'face' | 'plate'>;
  /** Score floor for the whole-photo pass. */
  scoreThreshold: number;
  /** Score floor inside a native crop; lower, because the patch it can cost is bounded. */
  tileScoreThreshold: number;
  /** Plausible box aspect window (`face` only; the plate decoder owns its own). */
  minAspect?: number;
  maxAspect?: number;
  /** Hard bound on one inference; losing the race is `budget_exceeded`, not a failure. */
  budgetMs: number;
}

/**
 * Detection overran its bound. Distinct from an inference failure on purpose: the run was cut
 * short rather than failing outright, so the pipeline reports `budget_exceeded` (retryable on the
 * same photo) and the copied report names the budget instead of blaming the detector.
 */
class DetectBudgetExceededError extends Error {
  constructor() {
    super('Redaction detection overran its budget');
    this.name = 'DetectBudgetExceededError';
  }
}

/**
 * The inference itself was refused or threw (a wasm trap, `failed to call OrtRun()`, an ended
 * session after the tab was backgrounded).
 *
 * Kept separate from `DetectBudgetExceededError` because the two need opposite answers: an overrun
 * has already spent its budget and is reported as such, while a rejected run settled in
 * milliseconds and is worth one attempt on a freshly built session. Collapsing them (the seam used
 * to answer `null` for both) reported a 36 ms abort as "detection took too long" and sent the
 * citizen's retry at the wrong cause.
 */
class DetectRunFailedError extends Error {
  constructor(readonly cause: unknown) {
    // The platform message is truncated onto the error so the *derived* cause code is right and a
    // console attached to the device names the real reason. Only the code (`shape`, `wasm_trap`,
    // …) is ever copied into a report — the message itself never is, which is what keeps the
    // allow-list honest while still making this diagnosable.
    super(`Redaction detection run failed: ${describeCauseText(cause)}`);
    this.name = 'DetectRunFailedError';
  }
}

function now(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function logRedaction(input: {
  faces: number;
  plates: number;
  /** The treatment that actually landed (`blur`, `mosaic`, `fill`), or `none` when nothing painted. */
  treatment: string;
  detectMs: number;
  drawMs: number;
  cold: boolean;
  outcome: string;
  /** Detect attempts actually spent, so a silent recovery is still visible in the ledger. */
  attempts?: number;
  /**
   * Passes actually run out of those the coarse-to-fine plan asked for (`3/5`), or `-` when no
   * plan ran. This is what makes a partial scan measurable instead of invisible.
   */
  passes?: PassCount;
  /** The thrown error's name, so a warm-setup failure is diagnosable from one line. */
  error?: string;
}): void {
  // One line per run, mirroring the `[vision]` ledger discipline: this is what tunes the
  // REDACTION_* budgets later instead of guesswork, and what measures how often a client has
  // to fall back. Client-side only, so it never touches the Worker CPU cap.
  console.info(
    `[redaction] faces=${input.faces} plates=${input.plates} passes=${formatPasses(
      input.passes
    )} treatment=${input.treatment} cold=${input.cold ? 1 : 0} detectMs=${Math.round(
      input.detectMs
    )} drawMs=${Math.round(input.drawMs)} attempts=${input.attempts ?? 1} outcome=${
      input.outcome
    }${input.error ? ` err=${input.error}` : ''}`
  );
}

/** `done/planned`, or `-` when the plan never ran (a setup failure, an unsupported client). */
function formatPasses(passes: PassCount | undefined): string {
  if (!passes || passes.planned <= 0) return '-';
  return `${passes.done}/${passes.planned}`;
}

/** `no_session`, plus the cause the session ladder recorded when it has one. */
function missingSessionDetail(): string {
  const failure = getRedactionSessionFacts().warmup;
  return failure ? `no_session:${failure}` : 'no_session';
}

async function resolveDetectors(): Promise<{
  ort: OrtModule | null;
  face: OrtSession | null;
  plate: OrtSession | null;
}> {
  const ort = await getOrtRuntime();
  if (!ort) return { ort: null, face: null, plate: null };

  let face = await getFaceSession();
  if (!face) {
    // One repair inside the same selection: a session that never built (a timed-out compile, a
    // dropped weights fetch) is client state a rebuild can fix, and retrying costs less than
    // asking the citizen to re-pick the photo. The reset is what makes this a *real* retry —
    // `ensureRedactionReady()` alone answers `true` for a warm flag whose session is gone.
    resetRedactionSessions();
    await ensureRedactionReady();
    face = await getFaceSession();
  }
  const plate = face ? await getPlateSession() : null;
  return { ort, face, plate };
}

/**
 * One detect pass, rasterised from the shared drawable.
 *
 * `getImageData` plus the planar float buffer is the most expensive JS-side work in this step, so a
 * pass drops its frame as soon as inference returns instead of caching it for a retry: the frame
 * plan can be five passes, and five retained float buffers would be tens of MB of transient wasm
 * heap on the device least able to spare it. The plan itself is pure numbers and is rebuilt for
 * free, so a retry re-rasterises rather than holding pixels.
 */
interface PreparedDetectInput {
  frame: DetectFrameSpec;
  data: Float32Array;
  dims: [number, number, number, number];
}

function prepareDetectInput(
  drawable: DrawableSource,
  frame: DetectFrameSpec
): PreparedDetectInput {
  const detectCanvas = buildLetterboxCanvas(drawable.image, frame.plan, frame.crop);
  const data = canvasToNchw(detectCanvas);
  // Release the detect frame before inference (mobile memory pressure).
  detectCanvas.width = 0;
  detectCanvas.height = 0;

  return {
    frame,
    data,
    dims: [1, 3, frame.plan.frameHeight, frame.plan.frameWidth],
  };
}

/**
 * One detector pass on its prepared frame, mapped into whole-photo pixels.
 *
 * The boxes leave here unmapped to a *decision*: NMS and padding are applied once, after every
 * pass for that kind has contributed, so two passes over the same face cannot produce two boxes
 * that each survive suppression.
 */
async function detectBoxes(
  ort: OrtModule,
  prepared: PreparedDetectInput,
  spec: Pick<DetectorSpec, 'session' | 'kind' | 'budgetMs' | 'minAspect' | 'maxAspect'>,
  scoreThreshold: number
): Promise<RedactionBox[]> {
  const input = new ort.Tensor('float32', prepared.data, prepared.dims);

  const inputName = spec.session.inputNames[0] ?? 'input';
  // Bounded like every other host signal in this pipeline: a wasm inference is a host operation
  // that can never settle (a trap that swallows its rejection, a tab hidden mid-compile), and an
  // unbounded await would leave the citizen's spinner running with no error, no ledger line and
  // no explanation — the one failure mode this file cannot report.
  //
  // The outcome is kept apart rather than collapsed into a bare `null`: losing the race against
  // the timer is an overrun (and is reported as one), while a *rejected* run settled in
  // milliseconds and carries a real platform error worth retrying on a fresh session.
  const outcome = await runSessionBounded(
    spec.session.run({ [inputName]: input }),
    spec.budgetMs
  );
  if (outcome.kind === 'timeout') throw new DetectBudgetExceededError();
  if (outcome.kind === 'rejected') throw new DetectRunFailedError(outcome.error);
  const results = outcome.value;
  const tensors = Object.entries(results).map(([name, tensor]) => ({
    name,
    dims: tensor.dims as readonly number[],
    data: tensor.data as Float32Array,
  }));
  const frame = {
    width: prepared.frame.plan.frameWidth,
    height: prepared.frame.plan.frameHeight,
  };

  const detected =
    spec.kind === 'face'
      ? decodeYuNetOutputs(toYuNetLogits(tensors as YuNetTensor[]), frame, {
          scoreThreshold,
          minAspect: spec.minAspect,
          maxAspect: spec.maxAspect,
        })
      : decodePlateOutputs(tensors as PlateTensor[], frame, {
          scoreThreshold,
          minPx: REDACTION_PLATE_MIN_PX,
          minAspect: REDACTION_PLATE_MIN_ASPECT,
          maxAspect: REDACTION_PLATE_MAX_ASPECT,
        });

  // Two transforms, in order: out of this pass's letterbox (its own `scale`/offsets), then out of
  // the crop it was rasterised from. Skipping the second would blur a box beside the face on every
  // crop but the first, which is exactly the failure mode a plan introduces.
  return detected.map((box) =>
    translateBox(mapDetectBoxToSource(box, prepared.frame.plan), prepared.frame.crop)
  );
}

/**
 * Merge every pass's candidates for each kind: one NMS, one pad/clamp, in whole-photo pixels.
 *
 * NMS is per kind on purpose — a plate box must never suppress a face box, and the two use
 * different IoU floors and paddings.
 */
function finalizeBoxes(boxes: RedactionBox[], frame: BoxFrame): RedactionBox[] {
  const merged: RedactionBox[] = [];
  for (const kind of ['face', 'plate'] as const) {
    const ofKind = boxes.filter((box) => box.kind === kind);
    if (ofKind.length === 0) continue;
    const iou = kind === 'face' ? REDACTION_FACE_NMS_IOU : REDACTION_PLATE_NMS_IOU;
    const padding = kind === 'face' ? REDACTION_FACE_PAD_RATIO : REDACTION_PLATE_PAD_RATIO;
    const minimum = kind === 'face' ? REDACTION_FACE_MIN_PX : REDACTION_PLATE_MIN_PX;
    for (const box of nonMaxSuppress(ofKind, iou, REDACTION_MAX_BOXES)) {
      const padded = padAndClampBox(box, padding, minimum, frame);
      if (padded) merged.push(padded);
    }
  }
  return merged;
}

function countKinds(boxes: readonly RedactionBox[]): { faces: number; plates: number } {
  let faces = 0;
  let plates = 0;
  for (const box of boxes) {
    if (box.kind === 'face') faces += 1;
    else if (box.kind === 'plate') plates += 1;
  }
  return { faces, plates };
}

/** How many detect passes ran out of how many were planned for this photo. */
interface PassCount {
  done: number;
  planned: number;
}

/** How one detect step ended, including the recovery it spent getting there. */
type DetectStepOutcome =
  | {
      kind: 'ok';
      boxes: RedactionBox[];
      attempts: number;
      passes: PassCount;
      /** True when the step's own bound stopped the plan before its last pass. */
      budgetLost: boolean;
    }
  | { kind: 'no_session'; attempts: number; passes: PassCount }
  | { kind: 'failed'; attempts: number; passes: PassCount; error: unknown };

/** One detector's plan, up to and including which pass it stopped on. */
type KindPlanOutcome = {
  boxes: RedactionBox[];
  passes: number;
  planned: number;
  stop: 'ok' | 'budget' | 'failed';
  error?: unknown;
};

/**
 * Runs one detector over its whole frame plan: the whole photo first, then native crops.
 *
 * The whole-photo pass is never skipped — it is the guarantee that a close-up face is still found
 * when the crops cannot fit the budget — and a crop only starts while
 * `REDACTION_TILE_MIN_BUDGET_MS` remains, so a slow phone stops after a whole, useful pass instead
 * of starting one it cannot finish. A budget loss keeps the boxes the earlier passes found and is
 * reported as such (`passes=k/n`), never as a silent success.
 */
async function runKindPlan(
  ort: OrtModule,
  drawable: DrawableSource,
  spec: Omit<DetectorSpec, 'budgetMs'>,
  deadlineAt: number
): Promise<KindPlanOutcome> {
  const frames = planDetectFrames(
    { width: drawable.width, height: drawable.height },
    {
      maxPx: spec.maxPx,
      mode: spec.mode,
      gridMax: REDACTION_TILE_ENABLED ? REDACTION_TILE_GRID_MAX : 1,
      overlapRatio: REDACTION_TILE_OVERLAP_RATIO,
    }
  );

  const boxes: RedactionBox[] = [];
  let passes = 0;

  for (const [index, frame] of frames.entries()) {
    const remaining = deadlineAt - now();
    const isCrop = index > 0;
    if (remaining <= 0 || (isCrop && remaining < REDACTION_TILE_MIN_BUDGET_MS)) {
      return { boxes, passes, planned: frames.length, stop: 'budget' };
    }
    passes += 1;
    try {
      // Crops run a lower floor: a crop covers a fraction of the photo, so the same score is a
      // smaller absolute false-positive area, and a crop is where the small faces are.
      const scoreThreshold = isCrop ? spec.tileScoreThreshold : spec.scoreThreshold;
      boxes.push(
        ...(await detectBoxes(
          ort,
          prepareDetectInput(drawable, frame),
          { ...spec, budgetMs: remaining },
          scoreThreshold
        ))
      );
    } catch (err) {
      if (err instanceof DetectBudgetExceededError) {
        // The earlier passes already produced usable boxes; keep them.
        return { boxes, passes, planned: frames.length, stop: 'budget' };
      }
      return { boxes, passes, planned: frames.length, stop: 'failed', error: err };
    }
  }

  return { boxes, passes, planned: frames.length, stop: 'ok' };
}

/**
 * Runs the face (and, when enabled, plate) plans, recovering one aborted inference.
 *
 * A rejected run is neither the photo's fault nor the budget's: on iOS it is usually the wasm heap
 * refusing to grow (the full-resolution decode just before this step leaves WebKit very little
 * room), and it settles in tens of milliseconds. Rebuilding the session from the weights already in
 * memory — after releasing the ended instance so its heap is actually returned — clears that state,
 * so the citizen gets a blurred photo instead of a "Retry Step" that repeats the same broken call.
 *
 * Every attempt draws from `deadlineAt`, so recovery can never extend the step's promise; a genuine
 * overrun is not retried at all, because the budget it would spend is already gone.
 */
async function detectWithRecovery(
  drawable: DrawableSource,
  options: { deadlineAt: number }
): Promise<DetectStepOutcome> {
  let attempts = 0;
  let lastError: unknown = null;
  const passes: PassCount = { done: 0, planned: 0 };
  // The shipped detector is a STATIC `1x3x640x640` export (its prior counts 6400/1600/400 are
  // exactly (640/stride)^2), so every pass — the whole photo and each crop — is letterboxed into
  // that exact square: a `fit` frame is a shape error, and even a 640x480 frame would misalign the
  // prior grid. The plate pass has always needed the same treatment.
  const faceSpec = {
    maxPx: REDACTION_DETECT_MAX_PX,
    mode: 'square' as const,
    kind: 'face' as const,
    scoreThreshold: REDACTION_FACE_SCORE_THRESHOLD,
    tileScoreThreshold: REDACTION_FACE_TILE_SCORE_THRESHOLD,
    minAspect: REDACTION_FACE_MIN_ASPECT,
    maxAspect: REDACTION_FACE_MAX_ASPECT,
  };
  const plateSpec = {
    maxPx: REDACTION_PLATE_DETECT_MAX_PX,
    mode: 'square' as const,
    kind: 'plate' as const,
    scoreThreshold: REDACTION_PLATE_SCORE_THRESHOLD,
    tileScoreThreshold: REDACTION_PLATE_SCORE_THRESHOLD,
    minAspect: REDACTION_PLATE_MIN_ASPECT,
    maxAspect: REDACTION_PLATE_MAX_ASPECT,
  };

  while (attempts < REDACTION_DETECT_ATTEMPTS) {
    const remaining = options.deadlineAt - now();
    if (remaining <= 0) break;
    const { ort, face, plate } = await resolveDetectors();
    if (!ort || !face) return { kind: 'no_session', attempts, passes };
    attempts += 1;

    // A retry replays the whole plan, so the counts start over with it.
    passes.done = 0;
    passes.planned = 0;
    const boxes: RedactionBox[] = [];
    let budgetLost = false;
    let failed: unknown = null;

    const runs: { spec: Omit<DetectorSpec, 'session' | 'budgetMs'>; session: OrtSession }[] = [
      { spec: faceSpec, session: face },
    ];
    if (plate) runs.push({ spec: plateSpec, session: plate });

    for (const run of runs) {
      const outcome = await runKindPlan(
        ort,
        drawable,
        { ...run.spec, session: run.session },
        options.deadlineAt
      );
      passes.done += outcome.passes;
      passes.planned += outcome.planned;
      boxes.push(...outcome.boxes);
      if (outcome.stop === 'failed') {
        failed = outcome.error;
        break;
      }
      // The deadline is shared by every kind, so a budget loss ends this step's passes.
      if (outcome.stop === 'budget') {
        budgetLost = true;
        break;
      }
    }

    if (failed) {
      lastError = failed;
      // Only an inference that was *refused* is worth repeating: an overrun has spent the shared
      // deadline, and a canvas/tensor fault would fail identically on a new session.
      if (!(failed instanceof DetectRunFailedError)) break;
      console.warn('[redaction] detect run rejected; rebuilding the session:', failed.cause);
      await releaseRedactionSessions();
      // Rebuild from the bytes already on the device — no preload loop, no network. `preload` sees
      // a live session again, so a later `startRedactionPreload()` stays a no-op.
      const rebuilt = await getFaceSession();
      if (!rebuilt) break;
      continue;
    }

    return {
      kind: 'ok',
      boxes: finalizeBoxes(boxes, { w: drawable.width, h: drawable.height }),
      attempts,
      passes,
      budgetLost,
    };
  }

  return { kind: 'failed', attempts, passes, error: lastError };
}

export async function redactPhoto(
  source: Blob | HTMLCanvasElement,
  style: RedactionStyle = REDACTION_STYLE
): Promise<RedactionOutcome> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return { applied: false, reason: 'unsupported' };
  }

  const cold = !isRedactionWarm();
  const budget = cold ? REDACTION_COLD_BUDGET_MS : REDACTION_WARM_BUDGET_MS;
  let detectMs = 0;
  let drawMs = 0;
  /** Detect attempts spent, so a silent recovery is still reported in the ledger. */
  let attempts = 0;
  /** Passes the coarse-to-fine plan actually ran, for the ledger line. */
  let passCount: PassCount = { done: 0, planned: 0 };
  /** Detect-pass clock; `null` until the detectors and the source are ready (see below). */
  let detectStartedAt: number | null = null;
  /** Why auto-detection produced nothing; `null` means it ran. */
  let skipReason: RedactionSkipReason | null = null;
  let autoBoxes: RedactionBox[] = [];
  let drawable: DrawableSource | null = null;
  /** Error class for the `[redaction]` ledger line and the copied report; never the message. */
  let failureDetail: string | undefined;

  try {
    const { ort, face } = await resolveDetectors();
    if (!ort || !face) {
      // Without a warm setup this is the download the citizen is still waiting on; with one it is
      // a broken client state whose rebuild already failed above, so the copy must not blame the
      // setup — the report names the missing session instead.
      skipReason = cold ? 'models_unavailable' : 'detect_failed';
      failureDetail = missingSessionDetail();
    } else {
      drawable = await loadDrawableSource(source);
      // The detect budget starts HERE. Building a session, importing the runtime and decoding the
      // source are setup costs this step does not own; charging them to detection is what turned a
      // slow first compile into `budget_exceeded` on a photo that was perfectly fine.
      detectStartedAt = now();
      const detected = await detectWithRecovery(drawable, {
        // One deadline for the whole step, shared by every attempt (see `detectWithRecovery`).
        deadlineAt: detectStartedAt + budget * 2,
      });
      attempts = detected.attempts;
      passCount = detected.passes;
      detectMs = now() - detectStartedAt;
      if (detected.kind === 'ok') {
        autoBoxes = detected.boxes;
        // Two ways this step did not finish its plan, both reported instead of quietly pretending
        // the photo was fully checked: the plan's own bound stopped it before the last pass, or
        // the whole pass overran by more than the step promises.
        if (detected.budgetLost || detectMs > budget * 2) skipReason = 'budget_exceeded';
      } else if (detected.kind === 'no_session') {
        skipReason = cold ? 'models_unavailable' : 'detect_failed';
        failureDetail = missingSessionDetail();
      } else if (detected.error) {
        throw detected.error;
      } else {
        // Not even one attempt fitted inside the deadline: an overrun, and the citizen hears it.
        skipReason = 'budget_exceeded';
      }
    }
  } catch (err) {
    console.warn('[redaction] detection failed (best effort):', err);
    failureDetail = describeRunFailure(err);
    // Still report the time the pass actually spent: a run cut short by the bound must show the
    // bound in the ledger line, not `detectMs=0`.
    if (detectStartedAt !== null) detectMs = now() - detectStartedAt;
    // An overrun is this photo's cost, not a broken detector: the run was cut short by the
    // bound rather than failing outright, so it is reported separately and retried as such.
    // A throw on a warm setup is this photo's inference, not the setup download: retrying is
    // worthwhile and the pipeline will offer exactly that instead of paying for Stage 2/3.
    skipReason = err instanceof DetectBudgetExceededError
      ? 'budget_exceeded'
      : cold
        ? 'models_unavailable'
        : 'detect_failed';
  }

  if (!drawable) {
    try {
      drawable = await loadDrawableSource(source);
    } catch (err) {
      console.warn('[redaction] could not decode this photo for redaction:', err);
      logRedaction({
        faces: 0,
        plates: 0,
        treatment: 'none',
        detectMs,
        drawMs,
        cold,
        attempts,
        passes: passCount,
        outcome: 'unsupported',
        error: describeRunFailure(err),
      });
      return { applied: false, reason: 'unsupported', detail: describeRunFailure(err) };
    }
  }

  const drawTarget: DrawableSource = drawable;
  try {
    const boxes = autoBoxes;

    if (boxes.length === 0) {
      const outcome = skipReason ?? 'no_detections';
      logRedaction({
        faces: 0,
        plates: 0,
        treatment: 'none',
        detectMs,
        drawMs: 0,
        cold,
        attempts,
        passes: passCount,
        outcome,
        error: failureDetail,
      });
      return {
        applied: false,
        reason: outcome,
        detail: failureDetail,
        // A rebuilt session that failed again is a device this step cannot serve, not a photo to
        // retry: the gate turns that into an advisory under `best_effort` and a block under
        // `require`, instead of a "Retry Step" that repeats the same call.
        recovered: attempts > 1,
      };
    }

    // Once detection has returned, the expensive half is already paid for: drawing at a
    // smaller ceiling is how an over-budget run still delivers a redacted photo.
    const drawMaxPx = detectMs > budget ? IMAGE_UPLOAD_MAX_PX : REDACTION_DRAW_MAX_PX;
    const drawStartedAt = now();
    const drawn = renderRedactedPhoto(drawTarget, boxes, style, { maxPx: drawMaxPx });
    drawMs = now() - drawStartedAt;

    logRedaction({
      ...countKinds(boxes),
      treatment: drawn.treatment,
      detectMs,
      drawMs,
      cold,
      attempts,
      passes: passCount,
      outcome: skipReason ? `applied_after_${skipReason}` : 'applied',
    });
    return {
      applied: true,
      detections: boxes,
      canvas: drawn.canvas,
      treatment: drawn.treatment,
    };
  } catch (err) {
    console.warn('[redaction] draw failed (best effort):', err);
    logRedaction({
      faces: 0,
      plates: 0,
      treatment: 'none',
      detectMs,
      drawMs,
      cold,
      attempts,
      passes: passCount,
      outcome: 'detect_failed',
      error: describeRunFailure(err),
    });
    return { applied: false, reason: 'detect_failed', detail: describeRunFailure(err) };
  } finally {
    drawTarget.release();
  }
}
