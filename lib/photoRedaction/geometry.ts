import type { BoxFrame, RedactionBox } from './types';

/**
 * Pure, DOM-free geometry for the redaction step.
 *
 * Detection runs on a letterboxed frame (aspect preserved, padded up to a stride multiple),
 * while drawing happens on the full stored photo. Every coordinate conversion and every
 * box adjustment lives here so the mapping is unit-tested instead of reasoned about inline.
 */

/** YuNet needs both input axes to be a multiple of 32 (the coarsest stride). */
const DETECT_FRAME_STRIDE = 32;

/**
 * `fit` letterboxes the photo into a stride-aligned frame, which only a *dynamic-input* export can
 * accept (its H/W axes are `dim_param`s). `square` pads the photo into an exact `maxPx` square,
 * which is what a *static-input* detector requires — the shipped YuNet face model
 * (`1x3x640x640`) and the planned plate export (`1x3x320x320`) are both static, so handing them a
 * 640x480 letterbox is a shape error, not a detection miss. Even when the runtime were to accept
 * it, the decoder derives its prior grid from the frame size, so a mismatched frame would map
 * boxes to the wrong pixels.
 */
export type DetectFrameMode = 'fit' | 'square';

export interface LetterboxPlan {
  /** Source pixels → detect-frame pixels. */
  scale: number;
  /** Padding applied on the left/top so the content is centred in the frame. */
  offsetX: number;
  offsetY: number;
  /** Scaled content size in detect-frame pixels (excludes padding). */
  contentWidth: number;
  contentHeight: number;
  /** Padded detect-frame size; both axes are multiples of `stride`. */
  frameWidth: number;
  frameHeight: number;
  sourceWidth: number;
  sourceHeight: number;
}

function positive(value: number, fallback: number): number {
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

/**
 * Fits `source` inside a `maxPx` square without distorting it, then pads the result up to
 * the nearest stride multiple (or to an exact square in `square` mode). Small photos are never
 * upscaled past their own size: a 200 px thumbnail stays 200 px of real detail instead of a
 * blurry 640 px interpolation.
 */
export function planRedactionFrame(
  source: { width: number; height: number },
  maxPx: number,
  options: { stride?: number; mode?: DetectFrameMode } = {}
): LetterboxPlan {
  const sourceWidth = positive(source.width, 1);
  const sourceHeight = positive(source.height, 1);
  const limit = positive(maxPx, DETECT_FRAME_STRIDE);
  const step = Math.max(1, Math.round(positive(options.stride ?? DETECT_FRAME_STRIDE, DETECT_FRAME_STRIDE)));
  const mode = options.mode ?? 'fit';

  if (mode === 'square') {
    const side = Math.max(step, Math.ceil(limit / step) * step);
    const scale = Math.min(side / sourceWidth, side / sourceHeight, 1);
    const contentWidth = Math.max(1, Math.round(sourceWidth * scale));
    const contentHeight = Math.max(1, Math.round(sourceHeight * scale));
    return {
      scale,
      offsetX: Math.floor((side - contentWidth) / 2),
      offsetY: Math.floor((side - contentHeight) / 2),
      contentWidth,
      contentHeight,
      frameWidth: side,
      frameHeight: side,
      sourceWidth,
      sourceHeight,
    };
  }

  const scale = Math.min(limit / sourceWidth, limit / sourceHeight, 1);
  const contentWidth = Math.max(1, Math.round(sourceWidth * scale));
  const contentHeight = Math.max(1, Math.round(sourceHeight * scale));
  const frameWidth = Math.max(step, Math.ceil(contentWidth / step) * step);
  const frameHeight = Math.max(step, Math.ceil(contentHeight / step) * step);

  return {
    scale,
    offsetX: Math.floor((frameWidth - contentWidth) / 2),
    offsetY: Math.floor((frameHeight - contentHeight) / 2),
    contentWidth,
    contentHeight,
    frameWidth,
    frameHeight,
    sourceWidth,
    sourceHeight,
  };
}

/** Detect-frame box → source-pixel box (inverse of the letterbox transform). */
export function mapDetectBoxToSource(box: RedactionBox, plan: LetterboxPlan): RedactionBox {
  return {
    ...box,
    x: (box.x - plan.offsetX) / plan.scale,
    y: (box.y - plan.offsetY) / plan.scale,
    w: box.w / plan.scale,
    h: box.h / plan.scale,
  };
}

/**
 * Moves a source-crop box into whole-photo pixels.
 *
 * A crop's letterbox plan is built from the CROP's dimensions, so `mapDetectBoxToSource` already
 * answers "where in this crop"; this is the one remaining translation back to the photo the
 * citizen sees and uploads. Kept separate from the inverse letterbox so a tile can never be
 * mapped with the photo's plan (which would blur a box next to the face on every quadrant).
 */
export function translateBox(
  box: RedactionBox,
  offset: { x: number; y: number }
): RedactionBox {
  return { ...box, x: box.x + offset.x, y: box.y + offset.y };
}

/** One detect pass: the letterbox its frame needs, and the crop of the photo it is fed. */
export interface DetectFrameSpec {
  plan: LetterboxPlan;
  crop: { x: number; y: number; w: number; h: number };
}

export interface DetectFramePlanOptions {
  /** The detector's own static input side (or longest side in `fit` mode). */
  maxPx: number;
  mode?: DetectFrameMode;
  /** Largest crop grid per axis. `1` disables crops, leaving exactly the whole-photo pass. */
  gridMax?: number;
  /** Fraction of a tile's base size added per axis so a seam is never a hard cut. */
  overlapRatio?: number;
}

/**
 * The coarse-to-fine frame plan: the whole photo first, then overlapping native crops.
 *
 * Why a plan and not one bigger frame: the detector's input is static (640) while the photo is
 * decoded to `IMAGE_UPLOAD_MAX_PX` (1200), so a single full-frame pass resamples the photo to
 * 0.53x and a 20 px face reaches the model as 10.7 px. Crops of the same already-decoded canvas
 * deliver it at ~1:1. The whole-photo pass stays first because YuNet's usable face range tops out
 * around 300 px in-frame: it is what keeps a close-up portrait detectable, and it is cheap.
 *
 * Every crop covers a real region of the photo — the axis maths never invents pixels, never
 * upscales past 1.0, and the union of crops always covers the full source. A photo at or below
 * `maxPx` returns exactly one whole-photo spec, i.e. the pre-plan behaviour.
 */
export function planDetectFrames(
  source: { width: number; height: number },
  options: DetectFramePlanOptions
): DetectFrameSpec[] {
  const sourceWidth = positive(source.width, 1);
  const sourceHeight = positive(source.height, 1);
  const maxPx = positive(options.maxPx, DETECT_FRAME_STRIDE);
  const mode = options.mode ?? 'fit';
  const gridMax = Math.max(1, Math.floor(positive(options.gridMax ?? 1, 1)));
  const rawOverlap = options.overlapRatio;
  const overlap = Number.isFinite(rawOverlap)
    ? Math.min(1, Math.max(0, rawOverlap as number))
    : 0;

  const wholePhoto: DetectFrameSpec = {
    plan: planRedactionFrame(
      { width: sourceWidth, height: sourceHeight },
      maxPx,
      { mode }
    ),
    crop: { x: 0, y: 0, w: sourceWidth, h: sourceHeight },
  };
  if (gridMax <= 1) return [wholePhoto];

  /** Tiles needed on one axis, their shared size, and every origin that covers the axis. */
  const axis = (length: number): { tiles: number; size: number; origins: number[] } => {
    const tiles = Math.max(1, Math.min(gridMax, Math.ceil(length / maxPx)));
    if (tiles <= 1) return { tiles: 1, size: length, origins: [0] };
    const base = length / tiles;
    const size = Math.min(length, Math.max(Math.ceil(base), Math.round(base * (1 + overlap))));
    const span = length - size;
    const origins = Array.from({ length: tiles }, (_, index) =>
      Math.round((span * index) / (tiles - 1))
    );
    return { tiles, size, origins };
  };

  const horizontal = axis(sourceWidth);
  const vertical = axis(sourceHeight);
  // The photo already fits the detector's frame: the whole-photo pass IS the native pass.
  if (horizontal.tiles === 1 && vertical.tiles === 1) return [wholePhoto];

  const frames: DetectFrameSpec[] = [wholePhoto];
  for (const y of vertical.origins) {
    for (const x of horizontal.origins) {
      const crop = { x, y, w: horizontal.size, h: vertical.size };
      frames.push({
        plan: planRedactionFrame(
          { width: crop.w, height: crop.h },
          maxPx,
          { mode }
        ),
        crop,
      });
    }
  }
  return frames;
}

/**
 * Grows a detected box so a plate's edges or a chin are covered, guarantees a minimum
 * on-screen size (a 15 px plate is still a plate), and clips it to the frame. Returns
 * `null` when nothing visible survives the clamp.
 */
export function padAndClampBox(
  box: RedactionBox,
  padRatio: number,
  minPx: number,
  frame: BoxFrame
): RedactionBox | null {
  const frameWidth = positive(frame.w, 1);
  const frameHeight = positive(frame.h, 1);
  const ratio = Number.isFinite(padRatio) && padRatio > 0 ? padRatio : 0;
  const minimum = Number.isFinite(minPx) && minPx > 0 ? minPx : 0;

  let x = box.x - box.w * ratio;
  let y = box.y - box.h * ratio;
  let w = box.w + box.w * ratio * 2;
  let h = box.h + box.h * ratio * 2;

  if (w < minimum) {
    x -= (minimum - w) / 2;
    w = minimum;
  }
  if (h < minimum) {
    y -= (minimum - h) / 2;
    h = minimum;
  }

  const x1 = Math.max(0, x);
  const y1 = Math.max(0, y);
  const x2 = Math.min(frameWidth, x + w);
  const y2 = Math.min(frameHeight, y + h);
  if (x2 - x1 < 1 || y2 - y1 < 1) return null;

  return { ...box, x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}

/** Intersection-over-union, 0 when either box is degenerate. */
export function boxIou(a: RedactionBox, b: RedactionBox): number {
  const ax2 = a.x + a.w;
  const ay2 = a.y + a.h;
  const bx2 = b.x + b.w;
  const by2 = b.y + b.h;
  const overlapW = Math.min(ax2, bx2) - Math.max(a.x, b.x);
  const overlapH = Math.min(ay2, by2) - Math.max(a.y, b.y);
  if (overlapW <= 0 || overlapH <= 0) return 0;
  const overlap = overlapW * overlapH;
  const union = a.w * a.h + b.w * b.h - overlap;
  return union > 0 ? overlap / union : 0;
}

/**
 * Greedy non-maximum suppression. YuNet's per-stride heads fire several boxes per face;
 * keeping only the strongest overlapping ones bounds the draw cost on a crowded street.
 */
export function nonMaxSuppress(
  boxes: RedactionBox[],
  iouThreshold: number,
  maxBoxes: number
): RedactionBox[] {
  const limit = Number.isFinite(maxBoxes) && maxBoxes > 0 ? Math.floor(maxBoxes) : boxes.length;
  const threshold = Number.isFinite(iouThreshold) ? iouThreshold : 0.5;
  const ordered = [...boxes].sort((a, b) => b.score - a.score);
  const kept: RedactionBox[] = [];

  for (const candidate of ordered) {
    if (kept.length >= limit) break;
    const overlapsKept = kept.some((accepted) => boxIou(candidate, accepted) > threshold);
    if (!overlapsKept) kept.push(candidate);
  }

  return kept;
}
