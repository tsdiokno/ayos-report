import {
  REDACTION_DETECT_MAX_PX,
  REDACTION_DRAW_MAX_PX,
  REDACTION_FACE_MIN_PX,
  REDACTION_FACE_NMS_IOU,
  REDACTION_FACE_PAD_RATIO,
  REDACTION_FACE_SCORE_THRESHOLD,
  REDACTION_MAX_BOXES,
  REDACTION_MOSAIC_BLOCK_PX,
  REDACTION_STYLE,
  REDACTION_TOTAL_BUDGET_MS,
} from '@/lib/constants';
import {
  buildLetterboxCanvas,
  canvasToNchw,
  loadDrawableSource,
  renderRedactedPhoto,
} from './draw';
import { mapDetectBoxToSource, nonMaxSuppress, padAndClampBox, planRedactionFrame } from './geometry';
import { getFaceSession, getOrtRuntime } from './models';
import { decodeYuNetOutputs, type YuNetTensor } from './yunet';
import type { RedactionBox, RedactionOutcome, RedactionStyle } from './types';

export type {
  RedactionBox,
  RedactionKind,
  RedactionOutcome,
  RedactionSkipReason,
  RedactionStatus,
  RedactionStyle,
} from './types';
export { isRedactionConfigured } from './models';

/**
 * Client-only face (and, once a license-clean model exists, plate) redaction.
 *
 * Runs between the blank check and compression, so the R2 object, the local preview, the
 * vision-analysis frame, and the CSAM probe all receive already-redacted pixels — the
 * unredacted frame never reaches a network boundary.
 *
 * Fail-open by contract: every failure returns `{ applied: false }` and the pipeline keeps
 * the photo. `no_detections` deliberately returns no canvas, so a photo with no faces pays
 * nothing beyond the detect pass (no canvas copy, no extra encode).
 *
 * Deliberately not exhaustive: a face in a windscreen reflection or a plate at 15 px will be
 * missed. The notice plus the citizen's own judgement is the honest fallback.
 */

interface NetworkInformationLike {
  saveData?: boolean;
  effectiveType?: string;
}

function now(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function isSlowOrOffline(): boolean {
  if (typeof navigator === 'undefined') return false;
  if (navigator.onLine === false) return true;
  const connection = (navigator as Navigator & { connection?: NetworkInformationLike }).connection;
  if (!connection) return false;
  if (connection.saveData) return true;
  return connection.effectiveType === 'slow-2g' || connection.effectiveType === '2g';
}

function logRedaction(
  faces: number,
  style: string,
  detectMs: number,
  drawMs: number,
  outcome: string
): void {
  // One line per run, mirroring the `[vision]` ledger discipline: this is what tunes the
  // REDACTION_* budgets later instead of guesswork. Client-side only, so it never touches
  // the Worker CPU cap.
  console.info(
    `[redaction] faces=${faces} plates=0 style=${style} detectMs=${Math.round(
      detectMs
    )} drawMs=${Math.round(drawMs)} outcome=${outcome}`
  );
}

export async function redactPhoto(
  source: Blob,
  style: RedactionStyle = REDACTION_STYLE
): Promise<RedactionOutcome> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return { applied: false, reason: 'unsupported' };
  }
  if (isSlowOrOffline()) {
    logRedaction(0, style, 0, 0, 'skipped_connection');
    return { applied: false, reason: 'skipped_connection' };
  }

  const startedAt = now();
  try {
    const [ort, session] = await Promise.all([getOrtRuntime(), getFaceSession()]);
    if (!ort || !session) {
      logRedaction(0, style, 0, 0, 'models_unavailable');
      return { applied: false, reason: 'models_unavailable' };
    }

    const drawable = await loadDrawableSource(source);
    let detectMs = 0;
    let drawMs = 0;

    try {
      const plan = planRedactionFrame(
        { width: drawable.width, height: drawable.height },
        REDACTION_DETECT_MAX_PX
      );

      const detectStartedAt = now();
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

      const inputName = session.inputNames[0] ?? 'input';
      const results = await session.run({ [inputName]: input });
      detectMs = now() - detectStartedAt;

      const tensors: YuNetTensor[] = Object.entries(results).map(([name, tensor]) => ({
        name,
        dims: tensor.dims as readonly number[],
        data: tensor.data as Float32Array,
      }));

      const detected = decodeYuNetOutputs(
        tensors,
        { width: plan.frameWidth, height: plan.frameHeight },
        { scoreThreshold: REDACTION_FACE_SCORE_THRESHOLD }
      );

      const frame = { w: drawable.width, h: drawable.height };
      const boxes: RedactionBox[] = nonMaxSuppress(
        detected.map((box) => mapDetectBoxToSource(box, plan)),
        REDACTION_FACE_NMS_IOU,
        REDACTION_MAX_BOXES
      )
        .map((box) => padAndClampBox(box, REDACTION_FACE_PAD_RATIO, REDACTION_FACE_MIN_PX, frame))
        .filter((box): box is RedactionBox => box !== null);

      if (now() - startedAt > REDACTION_TOTAL_BUDGET_MS) {
        logRedaction(boxes.length, style, detectMs, 0, 'budget_exceeded');
        return { applied: false, reason: 'budget_exceeded' };
      }

      if (boxes.length === 0) {
        logRedaction(0, style, detectMs, 0, 'no_detections');
        return { applied: false, reason: 'no_detections' };
      }

      const drawStartedAt = now();
      const drawn = await renderRedactedPhoto(drawable, boxes, style, {
        maxPx: REDACTION_DRAW_MAX_PX,
        mosaicBlockPx: REDACTION_MOSAIC_BLOCK_PX,
      });
      drawMs = now() - drawStartedAt;

      logRedaction(boxes.length, drawn.used, detectMs, drawMs, 'applied');
      return { applied: true, detections: boxes, canvas: drawn.canvas };
    } finally {
      drawable.release();
    }
  } catch (err) {
    console.warn('[redaction] failed (fail-open):', err);
    logRedaction(0, style, 0, 0, 'models_unavailable');
    return { applied: false, reason: 'models_unavailable' };
  }
}
