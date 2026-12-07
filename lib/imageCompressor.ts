import {
  IMAGE_ANALYSIS_CROP_ABOVE_ASPECT,
  IMAGE_ANALYSIS_HARD_MAX_BYTES,
  IMAGE_ANALYSIS_MAX_ASPECT_RATIO,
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
import {
  assertArtifactWithinBudget,
  buildEncodePlan,
  computeAnalysisFrame,
  decideBudgetedAttempt,
  ImageBudgetError,
  type AnalysisFrameOptions,
  type BudgetedAttempt,
  type ImageEncodeFormat,
} from './imageBudget';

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
  /**
   * Geometry of the bounded analysis frame. `cropped` records that the long axis was
   * trimmed to the aspect clamp (extreme panoramas only); nothing gates on it.
   */
  analysisFrame: { cropped: boolean };
}

/**
 * Draws one encode step. Geometry comes from `computeAnalysisFrame`, so a step can crop a
 * pathological panorama symmetrically before resizing: the crop window is expressed in
 * source pixels, which keeps the discarded pixels out of the resample.
 */
function drawResizedCanvas(
  source: DrawSource,
  maxDimension: number,
  frame?: AnalysisFrameOptions
): { canvas: HTMLCanvasElement; cropped: boolean } {
  const plan = computeAnalysisFrame(
    { width: source.width, height: source.height },
    maxDimension,
    frame
  );

  const canvas = document.createElement('canvas');
  canvas.width = plan.width;
  canvas.height = plan.height;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas context not available');
  }

  ctx.drawImage(
    source.draw,
    plan.sourceX,
    plan.sourceY,
    plan.sourceWidth,
    plan.sourceHeight,
    0,
    0,
    plan.width,
    plan.height
  );
  return { canvas, cropped: plan.cropped };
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
  /** Optional geometry clamp (analysis frames only; the stored photo keeps its full frame). */
  frame?: AnalysisFrameOptions;
}

interface BudgetedEncodeResult {
  blob: Blob;
  dataUrl: string;
  contentType: ImageEncodeFormat;
  width: number;
  height: number;
  withinTarget: boolean;
  cropped: boolean;
}

/**
 * Walks the scale/quality plan and returns the first encode that fits the hard ceiling
 * (best quality at or under target wins), otherwise the smallest attempt that still fits
 * it. Throws a typed budget error when the whole plan stays above the ceiling: the ladder
 * must always descend far enough to converge, and nothing over budget may leave the client
 * because the presign cap and the inline report body both assume that ceiling.
 */
async function encodeWithinBudget(
  source: DrawSource,
  options: BudgetedEncodeOptions
): Promise<BudgetedEncodeResult> {
  const plan = buildEncodePlan(options.scales, options.qualities);
  const hardBudget = { maxBytes: options.hardMaxBytes, maxChars: options.maxChars };
  let best: BudgetedEncodeResult | null = null;
  let smallest: BudgetedAttempt | null = null;
  let webpSupported = true;

  for (const step of plan) {
    const { canvas, cropped } = drawResizedCanvas(source, step.scale, options.frame);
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

      const measured: BudgetedAttempt = {
        bytes: attempt.blob.size,
        chars: attempt.dataUrl.length,
      };
      if (!smallest || measured.bytes < smallest.bytes) smallest = measured;

      const candidate: BudgetedEncodeResult = {
        blob: attempt.blob,
        dataUrl: attempt.dataUrl,
        contentType: format,
        width: canvas.width,
        height: canvas.height,
        withinTarget: attempt.blob.size <= options.targetBytes,
        cropped,
      };

      const decision = decideBudgetedAttempt(measured, hardBudget, options.targetBytes);
      if (decision === 'accept') return candidate;
      if (decision === 'keep' && (!best || attempt.blob.size < best.blob.size)) best = candidate;
    }

    // Release the canvas before the next attempt (mobile memory pressure).
    canvas.width = 0;
    canvas.height = 0;
  }

  // Over the preferred target but inside the ceiling is still shippable; over the ceiling is
  // not, so name the smallest artifact we could produce instead of a generic failure.
  if (best) return best;
  throw new ImageBudgetError('upload photo', smallest ?? { bytes: 0, chars: 0 }, hardBudget);
}

function loadImageFromFile(file: Blob): Promise<HTMLImageElement> {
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

/**
 * Anything the compressor can draw: the picked file (or its HEIC transcode) or an
 * already-redacted canvas produced by `lib/photoRedaction`. A canvas is used as-is — it has
 * no EXIF left to strip and no byte size to measure.
 */
export type CompressibleSource = Blob | HTMLCanvasElement;

interface DrawSource {
  draw: CanvasImageSource;
  width: number;
  height: number;
}

function isCanvasSource(source: CompressibleSource): source is HTMLCanvasElement {
  return typeof HTMLCanvasElement !== 'undefined' && source instanceof HTMLCanvasElement;
}

async function resolveDrawSource(source: CompressibleSource): Promise<DrawSource> {
  if (isCanvasSource(source)) {
    return { draw: source, width: source.width, height: source.height };
  }
  const img = await loadImageFromFile(source);
  return { draw: img, width: img.naturalWidth || img.width, height: img.naturalHeight || img.height };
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
  file: CompressibleSource,
  maxDimension = IMAGE_UPLOAD_MAX_PX,
  quality = IMAGE_UPLOAD_QUALITY,
  options: CompressImageOptions = {}
): Promise<CompressionResult> {
  const source = await resolveDrawSource(file);

  const primaryScales = IMAGE_UPLOAD_SCALE_LADDER.filter((scale) => scale <= maxDimension);
  const primaryQualities = [quality, ...IMAGE_UPLOAD_QUALITY_LADDER.filter((q) => q < quality)];

  const primary = await encodeWithinBudget(source, {
    scales: primaryScales.length > 0 ? primaryScales : [maxDimension],
    qualities: primaryQualities,
    targetBytes: IMAGE_UPLOAD_TARGET_BYTES,
    hardMaxBytes: IMAGE_UPLOAD_HARD_MAX_BYTES,
  });

  // Bounded analysis/moderation frame. Always non-empty: the upload pipeline and the
  // analyze-photo route rely on it instead of ever shipping the full-size photo.
  // The aspect clamp applies here only: the stored/displayed photo keeps its full frame.
  const analysisScales = IMAGE_ANALYSIS_SCALE_LADDER.filter(
    (scale) => scale <= IMAGE_ANALYSIS_MAX_PX
  );
  const moderation = await encodeWithinBudget(source, {
    scales: analysisScales.length > 0 ? analysisScales : [IMAGE_ANALYSIS_MAX_PX],
    qualities: IMAGE_ANALYSIS_QUALITY_LADDER,
    targetBytes: IMAGE_ANALYSIS_TARGET_BYTES,
    hardMaxBytes: IMAGE_ANALYSIS_HARD_MAX_BYTES,
    maxChars: IMAGE_ANALYSIS_MAX_DATA_URL_CHARS,
    frame: {
      maxAspectRatio: IMAGE_ANALYSIS_MAX_ASPECT_RATIO,
      cropAboveAspectRatio: IMAGE_ANALYSIS_CROP_ABOVE_ASPECT,
    },
  });

  // Enforcement point for the flat-token invariant the geometry relies on: Gemini tiles
  // anything above 384 px on either axis (258 tokens per tile), so an over-cap frame is
  // billed 4-40x. The compressor bounds it by construction; this turns a future resize
  // regression into a loud, testable failure instead of a silent token bill.
  assertArtifactWithinBudget(
    'analysis frame',
    { width: moderation.width, height: moderation.height },
    { maxDimension: IMAGE_ANALYSIS_MAX_PX }
  );

  const compressedSizeBytes = primary.blob.size;
  const originalSizeBytes =
    options.originalSizeBytes ?? (file instanceof Blob ? file.size : 0);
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
    analysisFrame: { cropped: moderation.cropped },
  };
}

