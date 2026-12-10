import {
  IMAGE_UPLOAD_MAX_PX,
  REDACTION_COLD_BUDGET_MS,
  REDACTION_DETECT_ATTEMPTS,
  REDACTION_DETECT_MAX_PX,
  REDACTION_DRAW_MAX_PX,
  REDACTION_FACE_MIN_PX,
  REDACTION_FACE_NMS_IOU,
  REDACTION_FACE_PAD_RATIO,
  REDACTION_FACE_SCORE_THRESHOLD,
  REDACTION_MAX_BOXES,
  REDACTION_MOSAIC_BLOCK_PX,
  REDACTION_PLATE_DETECT_MAX_PX,
  REDACTION_PLATE_MAX_ASPECT,
  REDACTION_PLATE_MIN_ASPECT,
  REDACTION_PLATE_MIN_PX,
  REDACTION_PLATE_NMS_IOU,
  REDACTION_PLATE_PAD_RATIO,
  REDACTION_PLATE_SCORE_THRESHOLD,
  REDACTION_STYLE,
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
  planRedactionFrame,
  type DetectFrameMode,
  type LetterboxPlan,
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
import { decodeYuNetOutputs, type YuNetTensor } from './yunet';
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
  /** Hard bound on the inference itself; losing the race is `budget_exceeded`, not a failure. */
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
  style: string;
  detectMs: number;
  drawMs: number;
  cold: boolean;
  outcome: string;
  /** Detect attempts actually spent, so a silent recovery is still visible in the ledger. */
  attempts?: number;
  /** The thrown error's name, so a warm-setup failure is diagnosable from one line. */
  error?: string;
}): void {
  // One line per run, mirroring the `[vision]` ledger discipline: this is what tunes the
  // REDACTION_* budgets later instead of guesswork, and what measures how often a client has
  // to fall back. Client-side only, so it never touches the Worker CPU cap.
  console.info(
    `[redaction] faces=${input.faces} plates=${input.plates} style=${
      input.style
    } cold=${input.cold ? 1 : 0} detectMs=${Math.round(input.detectMs)} drawMs=${Math.round(
      input.drawMs
    )} attempts=${input.attempts ?? 1} outcome=${input.outcome}${
      input.error ? ` err=${input.error}` : ''
    }`
  );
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

/** One letterboxed detect frame, built once per photo so a retry never re-allocates it. */
interface PreparedDetectInput {
  plan: LetterboxPlan;
  data: Float32Array;
  dims: [number, number, number, number];
}

/**
 * Rasterises the detect frame for one detector, once.
 *
 * `getImageData` (1.6 MB) plus the planar float buffer (4.9 MB) is the most expensive JS-side work
 * in this step, and a recovery retry would otherwise pay it again for pixel-identical input: the
 * letterbox depends on the detector's frame size, never on the attempt.
 */
function prepareDetectInput(
  drawable: DrawableSource,
  spec: Pick<DetectorSpec, 'maxPx' | 'mode'>
): PreparedDetectInput {
  const plan = planRedactionFrame(
    { width: drawable.width, height: drawable.height },
    spec.maxPx,
    { mode: spec.mode }
  );

  const detectCanvas = buildLetterboxCanvas(drawable.image, plan);
  const data = canvasToNchw(detectCanvas);
  // Release the detect frame before inference (mobile memory pressure).
  detectCanvas.width = 0;
  detectCanvas.height = 0;

  return { plan, data, dims: [1, 3, plan.frameHeight, plan.frameWidth] };
}

/** One detector pass on its prepared letterbox frame, mapped back to source pixels. */
async function detectBoxes(
  ort: OrtModule,
  prepared: PreparedDetectInput,
  spec: DetectorSpec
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
  const frame = { width: prepared.plan.frameWidth, height: prepared.plan.frameHeight };

  const detected =
    spec.kind === 'face'
      ? decodeYuNetOutputs(tensors as YuNetTensor[], frame, {
          scoreThreshold: REDACTION_FACE_SCORE_THRESHOLD,
        })
      : decodePlateOutputs(tensors as PlateTensor[], frame, {
          scoreThreshold: REDACTION_PLATE_SCORE_THRESHOLD,
          minPx: REDACTION_PLATE_MIN_PX,
          minAspect: REDACTION_PLATE_MIN_ASPECT,
          maxAspect: REDACTION_PLATE_MAX_ASPECT,
        });

  const padding = spec.kind === 'face' ? REDACTION_FACE_PAD_RATIO : REDACTION_PLATE_PAD_RATIO;
  const minimum = spec.kind === 'face' ? REDACTION_FACE_MIN_PX : REDACTION_PLATE_MIN_PX;
  const iou = spec.kind === 'face' ? REDACTION_FACE_NMS_IOU : REDACTION_PLATE_NMS_IOU;
  const sourceFrame: BoxFrame = {
    w: prepared.plan.sourceWidth,
    h: prepared.plan.sourceHeight,
  };

  return nonMaxSuppress(
    detected.map((box) => mapDetectBoxToSource(box, prepared.plan)),
    iou,
    REDACTION_MAX_BOXES
  )
    .map((box) => padAndClampBox(box, padding, minimum, sourceFrame))
    .filter((box): box is RedactionBox => box !== null);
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

/** How one detect step ended, including the recovery it spent getting there. */
type DetectStepOutcome =
  | { kind: 'ok'; boxes: RedactionBox[]; attempts: number }
  | { kind: 'no_session'; attempts: number }
  | { kind: 'failed'; attempts: number; error: unknown };

/**
 * Runs the face (and, when enabled, plate) pass, recovering one aborted inference.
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
  // The shipped detector is a STATIC `1x3x640x640` export (its prior counts 6400/1600/400 are
  // exactly (640/stride)^2), so the frame must be that exact square: a `fit` letterbox is a shape
  // error, and even a 640x480 frame would misalign the prior grid. The plate pass has always
  // needed the same treatment.
  const faceSpec = {
    maxPx: REDACTION_DETECT_MAX_PX,
    mode: 'square' as const,
    kind: 'face' as const,
  };
  const plateSpec = {
    maxPx: REDACTION_PLATE_DETECT_MAX_PX,
    mode: 'square' as const,
    kind: 'plate' as const,
  };
  // Built once per detector, so a retry reuses pixel-identical input instead of rasterising it
  // again (see `prepareDetectInput`).
  const inputs = new Map<RedactionKind, PreparedDetectInput>();
  const inputFor = (spec: Pick<DetectorSpec, 'maxPx' | 'mode' | 'kind'>): PreparedDetectInput => {
    const cached = inputs.get(spec.kind);
    if (cached) return cached;
    const prepared = prepareDetectInput(drawable, spec);
    inputs.set(spec.kind, prepared);
    return prepared;
  };

  while (attempts < REDACTION_DETECT_ATTEMPTS) {
    const remaining = options.deadlineAt - now();
    if (remaining <= 0) break;
    const { ort, face, plate } = await resolveDetectors();
    if (!ort || !face) return { kind: 'no_session', attempts };
    attempts += 1;
    try {
      const boxes = await detectBoxes(ort, inputFor(faceSpec), {
        ...faceSpec,
        session: face,
        budgetMs: remaining,
      });
      if (plate) {
        const plateRemaining = options.deadlineAt - now();
        if (plateRemaining > 0) {
          boxes.push(
            ...(await detectBoxes(ort, inputFor(plateSpec), {
              ...plateSpec,
              session: plate,
              budgetMs: plateRemaining,
            }))
          );
        }
      }
      return { kind: 'ok', boxes, attempts };
    } catch (err) {
      lastError = err;
      // Only an inference that was *refused* is worth repeating: an overrun has spent the shared
      // deadline, and a canvas/tensor fault would fail identically on a new session.
      if (!(err instanceof DetectRunFailedError)) break;
      console.warn('[redaction] detect run rejected; rebuilding the session:', err.cause);
      await releaseRedactionSessions();
      // Rebuild from the bytes already on the device — no preload loop, no network. `preload` sees
      // a live session again, so a later `startRedactionPreload()` stays a no-op.
      const rebuilt = await getFaceSession();
      if (!rebuilt) break;
    }
  }

  return { kind: 'failed', attempts, error: lastError };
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
      const outcome = await detectWithRecovery(drawable, {
        // One deadline for the whole step, shared by every attempt (see `detectWithRecovery`).
        deadlineAt: detectStartedAt + budget * 2,
      });
      attempts = outcome.attempts;
      detectMs = now() - detectStartedAt;
      if (outcome.kind === 'ok') {
        autoBoxes = outcome.boxes;
        // Detection overran by more than the budget promises, so say so instead of quietly
        // pretending the photo was fully checked.
        if (detectMs > budget * 2) skipReason = 'budget_exceeded';
      } else if (outcome.kind === 'no_session') {
        skipReason = cold ? 'models_unavailable' : 'detect_failed';
        failureDetail = missingSessionDetail();
      } else if (outcome.error) {
        throw outcome.error;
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
        style,
        detectMs,
        drawMs,
        cold,
        attempts,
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
        style,
        detectMs,
        drawMs: 0,
        cold,
        attempts,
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
    const drawn = await renderRedactedPhoto(drawTarget, boxes, style, {
      maxPx: drawMaxPx,
      mosaicBlockPx: REDACTION_MOSAIC_BLOCK_PX,
    });
    drawMs = now() - drawStartedAt;

    logRedaction({
      ...countKinds(boxes),
      style,
      detectMs,
      drawMs,
      cold,
      attempts,
      outcome: skipReason ? `applied_after_${skipReason}` : 'applied',
    });
    return { applied: true, detections: boxes, canvas: drawn.canvas };
  } catch (err) {
    console.warn('[redaction] draw failed (best effort):', err);
    logRedaction({
      faces: 0,
      plates: 0,
      style,
      detectMs,
      drawMs,
      cold,
      attempts,
      outcome: 'detect_failed',
      error: describeRunFailure(err),
    });
    return { applied: false, reason: 'detect_failed', detail: describeRunFailure(err) };
  } finally {
    drawTarget.release();
  }
}
