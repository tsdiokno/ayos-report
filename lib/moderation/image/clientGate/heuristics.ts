/**
 * Zero-download frame heuristics for the client gate (tier T0).
 *
 * Pure and DOM-free: the caller hands over RGBA bytes of an already-decoded, already-drawn grid,
 * exactly like `canvasBlankCheck.ts` does. The blank check keeps ownership of its own verdicts
 * (pitch black, solid white, uniform solid) — this module never re-declares those thresholds, it
 * only adds the one failure it can prove on its own: a frame with no high-frequency detail at all.
 *
 * The Laplacian variance is the classic focus measure, but it is only trustworthy as a *floor*:
 * real photos — including unlit night streets, where sensor noise is high-frequency energy —
 * measure far above it, while a pocket shot, a motion-smeared frame or a smudged lens measures
 * ~0. The white-fraction guard keeps a blank white screenshot out of this rule's copy, because
 * `canvasBlankCheck.ts` already owns it.
 */
import {
  CLIENT_GATE_BLUR_BLOCK,
  CLIENT_GATE_BLUR_MIN_VARIANCE,
  CLIENT_GATE_WHITE_BLOCK_FRACTION,
} from '@/lib/constants';
import type { GatekeeperResult } from '@/lib/moderation/types';

export interface FrameHeuristics {
  /** Variance of the 3x3 discrete Laplacian on 0-255 luma, per sampled pixel. */
  laplacianVariance: number;
  /** Share of sampled pixels that are near-solid white (screenshot/blank signal, never a block). */
  whiteFraction: number;
  meanLuminance: number;
}

/** Rec. 709 luma for one RGBA sample. */
function lumaAt(pixels: ArrayLike<number>, index: number): number {
  const source = index * 4;
  return (
    0.2126 * (pixels[source] ?? 0) +
    0.7152 * (pixels[source + 1] ?? 0) +
    0.0722 * (pixels[source + 2] ?? 0)
  );
}

/**
 * Variance of the 3x3 Laplacian response over the interior of a `size x size` luma grid.
 * Returns `Infinity` when the grid is too small to measure, so an unusable sample never blocks.
 */
export function laplacianVarianceFromLuma(luma: ArrayLike<number>, size: number): number {
  const grid = Math.trunc(size);
  if (grid < 3) return Number.POSITIVE_INFINITY;

  const responses = new Float64Array((grid - 2) * (grid - 2));
  let sum = 0;
  let count = 0;
  for (let y = 1; y < grid - 1; y += 1) {
    for (let x = 1; x < grid - 1; x += 1) {
      const center = y * grid + x;
      const response =
        8 * (luma[center] ?? 0) -
        ((luma[center - 1] ?? 0) +
          (luma[center + 1] ?? 0) +
          (luma[center - grid] ?? 0) +
          (luma[center + grid] ?? 0) +
          (luma[center - grid - 1] ?? 0) +
          (luma[center - grid + 1] ?? 0) +
          (luma[center + grid - 1] ?? 0) +
          (luma[center + grid + 1] ?? 0));
      responses[count] = response;
      sum += response;
      count += 1;
    }
  }
  if (count === 0) return Number.POSITIVE_INFINITY;

  const mean = sum / count;
  let variance = 0;
  for (let i = 0; i < count; i += 1) {
    const delta = responses[i] - mean;
    variance += delta * delta;
  }
  return variance / count;
}

/** Share of pixels at or above 245 on all three channels. */
function whiteFractionFromRgba(pixels: ArrayLike<number>): number {
  const total = Math.floor(pixels.length / 4);
  if (total <= 0) return 0;
  let white = 0;
  for (let i = 0; i < total; i += 1) {
    const source = i * 4;
    if (
      (pixels[source] ?? 0) >= 245 &&
      (pixels[source + 1] ?? 0) >= 245 &&
      (pixels[source + 2] ?? 0) >= 245
    ) {
      white += 1;
    }
  }
  return white / total;
}

/** Mean Rec. 709 luma of the sample. */
/** One pass over one RGBA sample: every statistic the ledger line and the rules need. */
export function parseFrameHeuristics(pixels: ArrayLike<number>, size: number): FrameHeuristics {
  const total = Math.floor(pixels.length / 4);
  const luma = new Float64Array(Math.max(0, total));
  for (let i = 0; i < total; i += 1) luma[i] = lumaAt(pixels, i);

  let sum = 0;
  for (let i = 0; i < total; i += 1) sum += luma[i];

  return {
    laplacianVariance: laplacianVarianceFromLuma(luma, size),
    whiteFraction: whiteFractionFromRgba(pixels),
    meanLuminance: total > 0 ? sum / total : 0,
  };
}

/**
 * The only heuristic verdict that blocks. Everything else is data for the ledger: aspect and
 * container are recorded but never rejected — a long thin crop of a kerb or a wall is a
 * legitimate report (`IMAGE_ANALYSIS_CROP_ABOVE_ASPECT` exists for exactly that case).
 */
export function evaluateFrameHeuristics(
  heuristics: FrameHeuristics,
  options: { blurBlock?: boolean; blurMinVariance?: number; whiteBlockFraction?: number } = {}
): GatekeeperResult {
  const blurBlock = options.blurBlock ?? CLIENT_GATE_BLUR_BLOCK;
  const blurMinVariance = options.blurMinVariance ?? CLIENT_GATE_BLUR_MIN_VARIANCE;
  const whiteBlockFraction = options.whiteBlockFraction ?? CLIENT_GATE_WHITE_BLOCK_FRACTION;

  if (!blurBlock) return { ok: true };
  // A near-solid-white frame is a blank/screenshot and has its own verdict + copy.
  if (heuristics.whiteFraction >= whiteBlockFraction) return { ok: true };
  if (!Number.isFinite(heuristics.laplacianVariance)) return { ok: true };
  if (heuristics.laplacianVariance >= blurMinVariance) return { ok: true };

  return {
    ok: false,
    field: 'photo',
    code: 'BLANK_OR_DUMMY_IMAGE',
    // Deliberately avoids the words the validation copy maps on ("dark", "covered", "blank",
    // "solid"), so `formatValidationGateError` keeps this blur-specific sentence intact.
    message:
      'This photo is too blurry to review. Hold your phone steady and take a clear photo of the issue.',
  };
}
