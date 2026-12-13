import { clampRegion, paintRegion, type RedactionPaintDeps } from './paint';
import type { RedactionBox, RedactionStyle, RedactionTreatment } from './types';

/**
 * Canvas work for the redaction step: letterboxing the detect frame, loading the source
 * photo once, and painting the redaction. DOM-only, so nothing here is imported by tests.
 */

export interface DrawableSource {
  image: CanvasImageSource;
  width: number;
  height: number;
  release: () => void;
}

function isCanvasSource(source: Blob | HTMLCanvasElement): source is HTMLCanvasElement {
  return typeof HTMLCanvasElement !== 'undefined' && source instanceof HTMLCanvasElement;
}

function loadImage(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(blob);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Could not decode this image for redaction.'));
    };
    image.src = objectUrl;
  });
}

/**
 * Decodes the selection once. `width`/`height` are the displayed (EXIF-oriented) dimensions,
 * so boxes detected on this frame map straight onto what the citizen sees and uploads.
 */
export async function loadDrawableSource(source: Blob | HTMLCanvasElement): Promise<DrawableSource> {
  // The pipeline already decoded the selection into a working canvas (EXIF applied, bounded),
  // so a canvas source costs nothing and keeps the waterfall at one decode.
  if (isCanvasSource(source)) {
    return {
      image: source,
      width: source.width,
      height: source.height,
      release: () => {},
    };
  }

  const image = await loadImage(source);
  return {
    image,
    width: image.naturalWidth || image.width,
    height: image.naturalHeight || image.height,
    release: () => {
      image.src = '';
    },
  };
}

/** Wraps an already-loaded `<img>` (the manual-redaction editor) without decoding it again. */

/**
 * Draws one detect pass into a black letterboxed frame of the planned size.
 *
 * `crop` selects the region of the source to rasterise: omitted for the whole-photo pass, set for
 * a coarse-to-fine crop. The crop is taken from the SAME already-decoded drawable, so a pass never
 * costs a decode and the source pixels are the photo's own at up to 1:1.
 */
export function buildLetterboxCanvas(
  image: CanvasImageSource,
  plan: {
    frameWidth: number;
    frameHeight: number;
    contentWidth: number;
    contentHeight: number;
    offsetX: number;
    offsetY: number;
  },
  crop?: { x: number; y: number; w: number; h: number }
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = plan.frameWidth;
  canvas.height = plan.frameHeight;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas context not available');
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  if (crop) {
    ctx.drawImage(
      image,
      crop.x,
      crop.y,
      crop.w,
      crop.h,
      plan.offsetX,
      plan.offsetY,
      plan.contentWidth,
      plan.contentHeight
    );
  } else {
    ctx.drawImage(image, plan.offsetX, plan.offsetY, plan.contentWidth, plan.contentHeight);
  }
  return canvas;
}

/** Reads a canvas into a planar NCHW float32 buffer (RGB, 0-255, no normalisation). */
export function canvasToNchw(canvas: HTMLCanvasElement): Float32Array {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas context not available');
  const { width, height } = canvas;
  const { data } = ctx.getImageData(0, 0, width, height);
  const plane = width * height;
  const out = new Float32Array(plane * 3);
  for (let i = 0; i < plane; i += 1) {
    const source = i * 4;
    out[i] = data[source];
    out[plane + i] = data[source + 1];
    out[plane * 2 + i] = data[source + 2];
  }
  return out;
}

export interface RedactionDrawResult {
  canvas: HTMLCanvasElement;
  /** What actually landed on the boxes; `fill` means at least one region was covered flat. */
  treatment: RedactionTreatment;
}

function createCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

/**
 * Paints the stored photo with every detected region covered.
 *
 * `paintRegion` owns the treatment and its verification (see `paint.ts`); this function only owns
 * the one full-photo draw, the box→canvas mapping and the aggregate answer. No branch here depends
 * on `ctx.filter`, so the result is the same on every engine.
 */
export function renderRedactedPhoto(
  source: DrawableSource,
  boxes: RedactionBox[],
  style: RedactionStyle,
  options: { maxPx: number }
): RedactionDrawResult {
  const scale = Math.min(1, options.maxPx / Math.max(source.width, source.height));
  const width = Math.max(1, Math.round(source.width * scale));
  const height = Math.max(1, Math.round(source.height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas context not available');

  // One draw of the full photo; this is also what strips EXIF from the upload artifact.
  ctx.drawImage(source.image, 0, 0, width, height);

  const deps: RedactionPaintDeps = { createCanvas };
  let treatment: RedactionTreatment = style === 'mosaic' ? 'mosaic' : 'blur';
  for (const box of boxes) {
    const region = clampRegion(
      { x: box.x * scale, y: box.y * scale, w: box.w * scale, h: box.h * scale },
      { width, height }
    );
    if (!region) continue;
    if (paintRegion(ctx, region, style, deps) === 'fill') treatment = 'fill';
  }

  return { canvas, treatment };
}
