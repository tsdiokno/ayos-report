import {
  IMAGE_UPLOAD_MAX_PX,
  REDACTION_COLD_BUDGET_MS,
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
} from './geometry';
import { getFaceSession, getOrtRuntime, getPlateSession } from './models';
import { decodePlateOutputs, type PlateTensor } from './plates';
import { ensureRedactionReady, isRedactionWarm } from './preload';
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
export {
  ensureRedactionReady,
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
    )} outcome=${input.outcome}${input.error ? ` err=${input.error}` : ''}`
  );
}

/** Error class only: never the message, which can embed payload-ish detail. */
function errorName(err: unknown): string {
  const name = (err as { name?: unknown })?.name;
  return typeof name === 'string' && name ? name : 'Error';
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
    // One retry with a fresh session inside the same selection: a dropped weights fetch is the
    // usual cause, and retrying costs less than asking the citizen to re-pick the photo.
    await ensureRedactionReady();
    face = await getFaceSession();
  }
  const plate = face ? await getPlateSession() : null;
  return { ort, face, plate };
}

/** One detector pass on its own letterbox frame, mapped back to source pixels. */
async function detectBoxes(
  ort: OrtModule,
  drawable: DrawableSource,
  spec: DetectorSpec
): Promise<RedactionBox[]> {
  const plan = planRedactionFrame(
    { width: drawable.width, height: drawable.height },
    spec.maxPx,
    { mode: spec.mode }
  );

  const detectCanvas = buildLetterboxCanvas(drawable.image, plan);
  const input = new ort.Tensor('float32', canvasToNchw(detectCanvas), [
    1,
    3,
    plan.frameHeight,
    plan.frameWidth,
  ]);
  // Release the detect frame before inference (mobile memory pressure).
  detectCanvas.width = 0;
  detectCanvas.height = 0;

  const inputName = spec.session.inputNames[0] ?? 'input';
  const results = await spec.session.run({ [inputName]: input });
  const tensors = Object.entries(results).map(([name, tensor]) => ({
    name,
    dims: tensor.dims as readonly number[],
    data: tensor.data as Float32Array,
  }));
  const frame = { width: plan.frameWidth, height: plan.frameHeight };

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
  const sourceFrame: BoxFrame = { w: drawable.width, h: drawable.height };

  return nonMaxSuppress(
    detected.map((box) => mapDetectBoxToSource(box, plan)),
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

export async function redactPhoto(
  source: Blob | HTMLCanvasElement,
  style: RedactionStyle = REDACTION_STYLE
): Promise<RedactionOutcome> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return { applied: false, reason: 'unsupported' };
  }

  const cold = !isRedactionWarm();
  const budget = cold ? REDACTION_COLD_BUDGET_MS : REDACTION_WARM_BUDGET_MS;
  const startedAt = now();
  let detectMs = 0;
  let drawMs = 0;
  /** Why auto-detection produced nothing; `null` means it ran. */
  let skipReason: RedactionSkipReason | null = null;
  let autoBoxes: RedactionBox[] = [];
  let drawable: DrawableSource | null = null;
  /** Error class for the `[redaction]` ledger line; never the message. */
  let failureDetail: string | undefined;

  try {
    const { ort, face, plate } = await resolveDetectors();
    if (!ort || !face) {
      // Without a warm setup this is the download the citizen is still waiting on; with one it is
      // a broken client state a retry can rebuild, so the copy must not blame the setup.
      skipReason = cold ? 'models_unavailable' : 'detect_failed';
    } else {
      drawable = await loadDrawableSource(source);
      // The shipped detector is a STATIC `1x3x640x640` export (its prior counts 6400/1600/400 are
      // exactly (640/stride)^2), so the frame must be that exact square: a `fit` letterbox is a
      // shape error, and even a 640x480 frame would misalign the prior grid. The plate pass below
      // has always needed the same treatment.
      autoBoxes = await detectBoxes(ort, drawable, {
        session: face,
        maxPx: REDACTION_DETECT_MAX_PX,
        mode: 'square',
        kind: 'face',
      });
      if (plate) {
        const plateBoxes = await detectBoxes(ort, drawable, {
          session: plate,
          maxPx: REDACTION_PLATE_DETECT_MAX_PX,
          mode: 'square',
          kind: 'plate',
        });
        autoBoxes = [...autoBoxes, ...plateBoxes];
      }
      detectMs = now() - startedAt;
      // Detection overran by more than the budget promises, so say so instead of quietly
      // pretending the photo was fully checked.
      if (detectMs > budget * 2) {
        skipReason = 'budget_exceeded';
      }
    }
  } catch (err) {
    console.warn('[redaction] detection failed (best effort):', err);
    failureDetail = errorName(err);
    // A throw on a warm setup is this photo's inference, not the setup download: retrying is
    // worthwhile and the pipeline will offer exactly that instead of paying for Stage 2/3.
    skipReason = cold ? 'models_unavailable' : 'detect_failed';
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
        outcome: 'unsupported',
        error: errorName(err),
      });
      return { applied: false, reason: 'unsupported' };
    }
  }

  const drawTarget: DrawableSource = drawable;
  try {
    const boxes = autoBoxes;

    if (boxes.length === 0) {
      const outcome = skipReason ?? 'no_detections';
      logRedaction({ faces: 0, plates: 0, style, detectMs, drawMs: 0, cold, outcome, error: failureDetail });
      return { applied: false, reason: outcome };
    }

    // Once detection has returned, the expensive half is already paid for: drawing at a
    // smaller ceiling is how an over-budget run still delivers a redacted photo.
    const drawMaxPx = now() - startedAt > budget ? IMAGE_UPLOAD_MAX_PX : REDACTION_DRAW_MAX_PX;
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
      outcome: 'detect_failed',
      error: errorName(err),
    });
    return { applied: false, reason: 'detect_failed' };
  } finally {
    drawTarget.release();
  }
}
