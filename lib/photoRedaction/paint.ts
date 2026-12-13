import {
  REDACTION_PATCH_FACTOR,
  REDACTION_PATCH_MAX_RESIDUAL_RATIO,
  REDACTION_PATCH_MIN_EDGE_ENERGY,
  REDACTION_PATCH_MIN_PX,
  REDACTION_PATCH_PROBE_PX,
} from '@/lib/constants';
import type { RedactionStyle, RedactionTreatment } from './types';

/**
 * Paints one detected region so its detail is gone, and proves it.
 *
 * **Why not `ctx.filter`.** A canvas filter is the obvious primitive, and it is the one that failed:
 * `filter` is not Baseline, and on an engine that does not implement it the assignment creates an
 * ordinary property that the getter then echoes — so an attribute probe answers "supported" while
 * the draw is unfiltered. A patched-but-sharp face reached R2 that way. This module therefore uses
 * only `drawImage`: copy the region into a scratch canvas, halve it down to `REDACTION_PATCH_FACTOR`,
 * and draw the coarse level back with smoothing on (a mosaic when the style asks for it).
 *
 * **Why a post-condition.** The pyramid is still a claim about the browser, so the function measures
 * the region before and after through one bounded probe and, when the edge energy has not fallen to
 * `REDACTION_PATCH_MAX_RESIDUAL_RATIO` of the original (or the readback is blocked entirely), it
 * covers the region with an opaque flat mean colour and reports `fill`. That is the fail-closed
 * branch: a redaction step may lose quality, never detail.
 *
 * **Why the probe is bounded.** `getImageData` is a synchronous GPU readback, so the measurement is
 * a 48 px render of the region rather than its full pixels: one artifact answers both the energy
 * question and the mean colour the fallback needs (see `probeRegion`).
 */

/** A region in destination-canvas pixels. */
export interface RedactionRegion {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Injected so the decision is testable without a DOM (see `lib/__tests__/photoRedaction.test.ts`). */
export interface RedactionPaintDeps {
  createCanvas: (width: number, height: number) => HTMLCanvasElement;
}

/**
 * Edge energy of an RGBA buffer: the mean absolute luminance step between adjacent interior pixels
 * on both axes, in 0-255 units. 0 is a flat fill; a sharp, detailed patch is tens.
 *
 * One definition, used by the runtime post-condition and by the tests/spec that assert the
 * treatment — a second metric would let the two disagree about whether a patch is covered.
 */
export function measureEdgeEnergy(
  data: Uint8ClampedArray,
  width: number,
  height: number
): number {
  if (width < 3 || height < 3) return 0;
  const lum = (index: number) =>
    0.299 * data[index] + 0.587 * data[index + 1] + 0.114 * data[index + 2];
  let total = 0;
  let samples = 0;
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const here = (y * width + x) * 4;
      const right = (y * width + x + 1) * 4;
      const below = ((y + 1) * width + x) * 4;
      total +=
        (Math.abs(lum(here) - lum(right)) + Math.abs(lum(here) - lum(below))) / 2;
      samples += 1;
    }
  }
  return samples === 0 ? 0 : total / samples;
}

interface RegionStats {
  energy: number;
  /** Opaque flat colour for the fail-closed cover, from the same readback. */
  color: string;
}

function meanColor(data: Uint8ClampedArray): string {
  let r = 0;
  let g = 0;
  let b = 0;
  const pixels = Math.max(1, data.length / 4);
  for (let i = 0; i < data.length; i += 4) {
    r += data[i];
    g += data[i + 1];
    b += data[i + 2];
  }
  const round = (value: number) =>
    Math.max(0, Math.min(255, Math.round(value / pixels)));
  return `rgb(${round(r)}, ${round(g)}, ${round(b)})`;
}

/**
 * Renders `region` into a bounded probe canvas and reads it back.
 *
 * Returns `null` when the readback is unavailable (a tainted canvas, a context without pixel
 * access). The caller treats that as a failed verification and covers the region: a redaction that
 * cannot be checked is not a redaction.
 */
function probeRegion(
  ctx: CanvasRenderingContext2D,
  region: RedactionRegion,
  deps: RedactionPaintDeps
): RegionStats | null {
  const scale = Math.min(1, REDACTION_PATCH_PROBE_PX / Math.max(region.w, region.h, 1));
  const width = Math.max(2, Math.round(region.w * scale));
  const height = Math.max(2, Math.round(region.h * scale));
  const probe = deps.createCanvas(width, height);
  const probeCtx = probe.getContext('2d');
  if (!probeCtx) return null;
  try {
    probeCtx.imageSmoothingEnabled = true;
    probeCtx.drawImage(
      ctx.canvas,
      region.x,
      region.y,
      region.w,
      region.h,
      0,
      0,
      width,
      height
    );
    const { data } = probeCtx.getImageData(0, 0, width, height);
    return { energy: measureEdgeEnergy(data, width, height), color: meanColor(data) };
  } catch {
    return null;
  } finally {
    probe.width = 0;
    probe.height = 0;
  }
}

/**
 * Halves the scratch copy until its long side reaches the factor's target, releasing each
 * intermediate. Returns the coarsest level; the caller owns it and must release it.
 */
function reduceToLevel(
  scratch: HTMLCanvasElement,
  region: RedactionRegion,
  deps: RedactionPaintDeps
): HTMLCanvasElement {
  const target = Math.max(
    REDACTION_PATCH_MIN_PX,
    Math.round(Math.max(region.w, region.h) / REDACTION_PATCH_FACTOR)
  );
  let level = scratch;
  while (Math.max(level.width, level.height) > target) {
    const next = deps.createCanvas(
      Math.max(1, Math.round(level.width / 2)),
      Math.max(1, Math.round(level.height / 2))
    );
    const nextCtx = next.getContext('2d');
    if (!nextCtx) break;
    nextCtx.imageSmoothingEnabled = true;
    nextCtx.imageSmoothingQuality = 'high';
    nextCtx.drawImage(level, 0, 0, level.width, level.height, 0, 0, next.width, next.height);
    if (level !== scratch) {
      level.width = 0;
      level.height = 0;
    }
    level = next;
  }
  return level;
}

/** True when the post-paint readback proves the region lost its edge detail. */
function isVerified(before: RegionStats | null, after: RegionStats | null): boolean {
  if (!before || !after) return false;
  // A flat region has no detail to prove; the share of an energy of zero is meaningless.
  if (before.energy <= REDACTION_PATCH_MIN_EDGE_ENERGY) return true;
  return (
    after.energy <=
    Math.max(
      REDACTION_PATCH_MIN_EDGE_ENERGY,
      before.energy * REDACTION_PATCH_MAX_RESIDUAL_RATIO
    )
  );
}

/** Covers the region with an opaque flat colour: no filter, no resample, nothing readable. */
function coverRegion(
  ctx: CanvasRenderingContext2D,
  region: RedactionRegion,
  before: RegionStats | null
): RedactionTreatment {
  ctx.save();
  ctx.fillStyle = before?.color ?? '#000';
  ctx.fillRect(region.x, region.y, region.w, region.h);
  ctx.restore();
  return 'fill';
}

/**
 * Clamps a region to the canvas. Detector boxes are already clamped to the photo, so this is a
 * guard rather than a geometry step; it never invents pixels outside the canvas.
 */
export function clampRegion(
  region: RedactionRegion,
  frame: { width: number; height: number }
): RedactionRegion | null {
  const x1 = Math.max(0, Math.floor(region.x));
  const y1 = Math.max(0, Math.floor(region.y));
  const x2 = Math.min(frame.width, Math.ceil(region.x + region.w));
  const y2 = Math.min(frame.height, Math.ceil(region.y + region.h));
  if (x2 - x1 < 1 || y2 - y1 < 1) return null;
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}

/**
 * Paints one region and returns the treatment that actually landed.
 *
 * Reads the region from the destination canvas into a scratch copy (never a window larger than the
 * box, so there is no clamp-to-edge shift and no second crop), reduces it, draws it back, then
 * verifies. Every scratch canvas is released on every exit path.
 */
export function paintRegion(
  ctx: CanvasRenderingContext2D,
  region: RedactionRegion,
  style: RedactionStyle,
  deps: RedactionPaintDeps
): RedactionTreatment {
  const mosaic = style === 'mosaic';
  const before = probeRegion(ctx, region, deps);
  // A box at or below the pyramid's floor cannot be reduced below its own size, so there is
  // nothing to verify: cover it instead of drawing it back unchanged.
  if (Math.max(region.w, region.h) <= REDACTION_PATCH_MIN_PX) {
    return coverRegion(ctx, region, before);
  }

  const scratch = deps.createCanvas(region.w, region.h);
  const scratchCtx = scratch.getContext('2d');
  if (!scratchCtx) return coverRegion(ctx, region, before);

  try {
    scratchCtx.drawImage(
      ctx.canvas,
      region.x,
      region.y,
      region.w,
      region.h,
      0,
      0,
      region.w,
      region.h
    );

    const level = reduceToLevel(scratch, region, deps);
    ctx.save();
    ctx.imageSmoothingEnabled = !mosaic;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(
      level,
      0,
      0,
      level.width,
      level.height,
      region.x,
      region.y,
      region.w,
      region.h
    );
    ctx.restore();
    if (level !== scratch) {
      level.width = 0;
      level.height = 0;
    }
  } finally {
    scratch.width = 0;
    scratch.height = 0;
  }

  const after = probeRegion(ctx, region, deps);
  if (isVerified(before, after)) return mosaic ? 'mosaic' : 'blur';
  return coverRegion(ctx, region, before);
}
