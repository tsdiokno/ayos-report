import {
  IMAGE_ANALYSIS_HARD_MAX_BYTES,
  IMAGE_ANALYSIS_MAX_DATA_URL_CHARS,
  IMAGE_ANALYSIS_MAX_PX,
  IMAGE_ANALYSIS_QUALITY_LADDER,
  IMAGE_ANALYSIS_SCALE_LADDER,
  IMAGE_ANALYSIS_TARGET_BYTES,
  IMAGE_UPLOAD_HARD_MAX_BYTES,
  IMAGE_UPLOAD_MAX_PX,
  IMAGE_UPLOAD_QUALITY,
  IMAGE_UPLOAD_QUALITY_LADDER,
  IMAGE_UPLOAD_SCALE_LADDER,
  IMAGE_UPLOAD_TARGET_BYTES,
} from './constants';
import { buildEncodePlan, fitsBudget, type ImageEncodeFormat } from './imageBudget';

/**
 * In-browser WebP image compressor optimized for low-data Philippine mobile networks
 * and long-term R2 zero-egress storage density.
 *
 * Every output is size-bounded before it can reach a network boundary:
 * - `blob` / `dataUrl`  → uploaded photo (R2 object or inline report payload)
 * - `moderationDataUrl` → bounded vision-analysis + moderation frame
 *
 * Drawing onto <canvas> also strips embedded EXIF metadata, so EXIF/GPS must be
 * read from the original File *before* compression (stage 0 of the upload pipeline).
 */
export interface CompressionResult {
  blob: Blob;
  dataUrl: string;
  moderationDataUrl: string;
  contentType: 'image/webp' | 'image/jpeg';
  originalSizeBytes: number;
  compressedSizeBytes: number;
  savedPercent: number;
  width: number;
  height: number;
}

function drawResizedCanvas(
  img: HTMLImageElement,
  maxDimension: number
): HTMLCanvasElement {
  let width = img.width;
  let height = img.height;

  if (width > height) {
    if (width > maxDimension) {
      height = Math.round((height * maxDimension) / width);
      width = maxDimension;
    }
  } else {
    if (height > maxDimension) {
      width = Math.round((width * maxDimension) / height);
      height = maxDimension;
    }
  }

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, width);
  canvas.height = Math.max(1, height);

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas context not available');
  }

  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas;
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the encoded image.'));
    reader.onload = () => resolve(String(reader.result || ''));
    reader.readAsDataURL(blob);
  });
}

/** Encodes once (toBlob) and verifies the browser actually honoured the requested format. */
async function encodeCanvas(
  canvas: HTMLCanvasElement,
  format: ImageEncodeFormat,
  quality: number
): Promise<{ blob: Blob; dataUrl: string } | null> {
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob((b) => resolve(b), format, quality)
  );
  // A browser without WebP/JPEG encoding silently returns PNG. Reject it so the
  // caller can fall back to a supported format instead of shipping a huge PNG.
  if (!blob || blob.size === 0 || blob.type !== format) return null;
  const dataUrl = await blobToDataUrl(blob);
  if (!dataUrl.startsWith(`data:${format}`)) return null;
  return { blob, dataUrl };
}

interface BudgetedEncodeOptions {
  scales: readonly number[];
  qualities: readonly number[];
  /** Preferred size: the first attempt at or below this wins. */
  targetBytes: number;
  /** Hard ceiling: nothing larger than this is ever returned. */
  hardMaxBytes: number;
  /** Optional cap on the serialized data URL length. */
  maxChars?: number;
}

interface BudgetedEncodeResult {
  blob: Blob;
  dataUrl: string;
  contentType: ImageEncodeFormat;
  width: number;
  height: number;
  withinTarget: boolean;
}

/**
 * Walks the scale/quality plan and returns the first encode that fits the hard
 * ceiling (best quality at or under target wins), otherwise the smallest attempt.
 * Throws when the browser cannot produce a supported, in-budget encoding.
 */
async function encodeWithinBudget(
  img: HTMLImageElement,
  options: BudgetedEncodeOptions
): Promise<BudgetedEncodeResult> {
  const plan = buildEncodePlan(options.scales, options.qualities);
  let best: BudgetedEncodeResult | null = null;
  let webpSupported = true;

  for (const step of plan) {
    const canvas = drawResizedCanvas(img, step.scale);
    const formats: ImageEncodeFormat[] = webpSupported
      ? ['image/webp', 'image/jpeg']
      : ['image/jpeg'];


    for (const format of formats) {
      const attempt = await encodeCanvas(canvas, format, step.quality);
      if (!attempt) {
        // Remember that WebP is unavailable so later steps skip straight to JPEG.
        if (format === 'image/webp') webpSupported = false;
        continue;
      }

      const candidate: BudgetedEncodeResult = {
        blob: attempt.blob,
        dataUrl: attempt.dataUrl,
        contentType: format,
        width: canvas.width,
        height: canvas.height,
        withinTarget: attempt.blob.size <= options.targetBytes,
      };

      const fitsHard = fitsBudget(
        { bytes: attempt.blob.size, chars: attempt.dataUrl.length },
        { maxBytes: options.hardMaxBytes, maxChars: options.maxChars }
      );

      if (fitsHard && candidate.withinTarget) return candidate;
      if (fitsHard && (!best || attempt.blob.size < best.blob.size)) best = candidate;
    }

    // Release the canvas before the next attempt (mobile memory pressure).
    canvas.width = 0;
    canvas.height = 0;
  }

  if (best) return best;
  throw new Error('This browser could not compress the photo. Please try a different image.');
}

function loadImageFromFile(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Could not decode this image. Please try a JPG, PNG, or WebP photo.'));
    };
    img.src = objectUrl;
  });
}

export interface CompressImageOptions {
  /**
   * Size of the file the citizen actually picked, when `file` is a transcode of it
   * (HEIC → JPEG). Keeps `originalSizeBytes`/`savedPercent` measured against the
   * selection instead of the intermediate encoding.
   */
  originalSizeBytes?: number;
}

export async function compressImage(
  file: File,
  maxDimension = IMAGE_UPLOAD_MAX_PX,
  quality = IMAGE_UPLOAD_QUALITY,
  options: CompressImageOptions = {}
): Promise<CompressionResult> {
  const img = await loadImageFromFile(file);

  const primaryScales = IMAGE_UPLOAD_SCALE_LADDER.filter((scale) => scale <= maxDimension);
  const primaryQualities = [quality, ...IMAGE_UPLOAD_QUALITY_LADDER.filter((q) => q < quality)];

  const primary = await encodeWithinBudget(img, {
    scales: primaryScales.length > 0 ? primaryScales : [maxDimension],
    qualities: primaryQualities,
    targetBytes: IMAGE_UPLOAD_TARGET_BYTES,
    hardMaxBytes: IMAGE_UPLOAD_HARD_MAX_BYTES,
  });

  // Bounded analysis/moderation frame. Always non-empty: the upload pipeline and the
  // analyze-photo route rely on it instead of ever shipping the full-size photo.
  const analysisScales = IMAGE_ANALYSIS_SCALE_LADDER.filter(
    (scale) => scale <= IMAGE_ANALYSIS_MAX_PX
  );
  const moderation = await encodeWithinBudget(img, {
    scales: analysisScales.length > 0 ? analysisScales : [IMAGE_ANALYSIS_MAX_PX],
    qualities: IMAGE_ANALYSIS_QUALITY_LADDER,
    targetBytes: IMAGE_ANALYSIS_TARGET_BYTES,
    hardMaxBytes: IMAGE_ANALYSIS_HARD_MAX_BYTES,
    maxChars: IMAGE_ANALYSIS_MAX_DATA_URL_CHARS,
  });

  const compressedSizeBytes = primary.blob.size;
  const originalSizeBytes = options.originalSizeBytes ?? file.size;
  const savedPercent =
    originalSizeBytes > 0
      ? Math.max(
          0,
          Math.round(((originalSizeBytes - compressedSizeBytes) / originalSizeBytes) * 100)
        )
      : 0;

  return {
    blob: primary.blob,
    dataUrl: primary.dataUrl,
    moderationDataUrl: moderation.dataUrl,
    contentType: primary.contentType,
    originalSizeBytes,
    compressedSizeBytes,
    savedPercent,
    width: primary.width,
    height: primary.height,
  };
}

