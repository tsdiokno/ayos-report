import type { RedactionBox, RedactionStyle } from './types';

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

interface Region {
  x: number;
  y: number;
  w: number;
  h: number;
}

function supportsCanvasFilter(ctx: CanvasRenderingContext2D): boolean {
  try {
    ctx.filter = 'blur(2px)';
    const supported = ctx.filter === 'blur(2px)';
    ctx.filter = 'none';
    return supported;
  } catch {
    return false;
  }
}

function blurRegion(
  ctx: CanvasRenderingContext2D,
  canvas: HTMLCanvasElement,
  region: Region
): void {
  const radius = Math.max(4, Math.round(Math.min(region.w, region.h) * 0.35));
  // Sampling a slightly larger window keeps sharp detail from leaking back in through the
  // filter kernel's clamp-to-edge behaviour at the region border.
  const pad = radius * 2;
  const sx = Math.max(0, region.x - pad);
  const sy = Math.max(0, region.y - pad);
  const sw = Math.min(canvas.width - sx, region.w + pad * 2);
  const sh = Math.min(canvas.height - sy, region.h + pad * 2);
  ctx.save();
  ctx.filter = `blur(${radius}px)`;
  ctx.drawImage(canvas, sx, sy, sw, sh, region.x, region.y, region.w, region.h);
  ctx.restore();
}

function mosaicRegion(
  ctx: CanvasRenderingContext2D,
  canvas: HTMLCanvasElement,
  region: Region,
  blockPx: number
): void {
  const block = Math.max(4, Math.round(blockPx));
  const tinyWidth = Math.max(1, Math.round(region.w / block));
  const tinyHeight = Math.max(1, Math.round(region.h / block));

  const tiny = document.createElement('canvas');
  tiny.width = tinyWidth;
  tiny.height = tinyHeight;
  const tinyCtx = tiny.getContext('2d');
  if (!tinyCtx) return;
  tinyCtx.imageSmoothingEnabled = true;
  tinyCtx.drawImage(canvas, region.x, region.y, region.w, region.h, 0, 0, tinyWidth, tinyHeight);

  ctx.save();
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(tiny, 0, 0, tinyWidth, tinyHeight, region.x, region.y, region.w, region.h);
  ctx.restore();
  tiny.width = 0;
  tiny.height = 0;
}

export interface RedactionDrawResult {
  canvas: HTMLCanvasElement;
  /** Which treatment was actually applied (`auto` resolves to `blur` or `mosaic`). */
  used: 'blur' | 'mosaic';
}

/**
 * Paints the stored photo with every detected region covered.
 *
 * `auto` prefers a real gaussian blur and falls back to mosaic where `ctx.filter` is
 * unimplemented (iOS Safari before 18), because a silently ignored filter would leave the
 * face readable in the uploaded artifact.
 */
export async function renderRedactedPhoto(
  source: DrawableSource,
  boxes: RedactionBox[],
  style: RedactionStyle,
  options: { maxPx: number; mosaicBlockPx: number }
): Promise<RedactionDrawResult> {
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

  const canBlur = style !== 'mosaic' && supportsCanvasFilter(ctx);
  const used: 'blur' | 'mosaic' = canBlur ? 'blur' : 'mosaic';

  for (const box of boxes) {
    const x = Math.max(0, Math.floor(box.x * scale));
    const y = Math.max(0, Math.floor(box.y * scale));
    const region: Region = {
      x,
      y,
      w: Math.min(Math.ceil(box.w * scale), width - x),
      h: Math.min(Math.ceil(box.h * scale), height - y),
    };
    if (region.w < 1 || region.h < 1) continue;
    if (used === 'blur') blurRegion(ctx, canvas, region);
    else mosaicRegion(ctx, canvas, region, options.mosaicBlockPx);
  }

  return { canvas, used };
}
