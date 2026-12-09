import { IMAGE_PREVIEW_MAX_PX, IMAGE_PREVIEW_QUALITY, IMAGE_UPLOAD_MAX_PX } from './constants';

/**
 * One decode per selection.
 *
 * The upload waterfall used to decode the picked file three times (blank check, redaction,
 * compressor), which on a phone means three full bitmaps of a 12 MP photo before anything is
 * uploaded. This helper decodes once, applies EXIF orientation, and bounds the result to the
 * upload ceiling (`IMAGE_UPLOAD_MAX_PX`) — the same size the stored photo is compressed to — so
 * the redaction step and the compressor share one canvas and nothing is resampled twice.
 *
 * `createImageBitmap(blob, { imageOrientation: 'from-image' })` is the explicit way to ask for
 * orientation-corrected pixels; the `<img>` fallback covers browsers that reject the option.
 */
export interface WorkingCanvas {
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
  /** Releases the canvas memory; the pipeline calls it as soon as compression is done. */
  release: () => void;
}

export interface WorkingCanvasOptions {
  /**
   * A decode the caller already paid for (stage 0.5's native HEIC probe). Ownership moves to
   * the returned canvas: the bitmap is closed as soon as the bounded frame is drawn.
   */
  source?: ImageBitmap | null;
}


interface OrientedSource {
  source: CanvasImageSource;
  width: number;
  height: number;
  releaseSource: () => void;
}

function loadImageElement(blob: Blob): Promise<OrientedSource> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(blob);
    const image = new Image();
    image.onload = () =>
      resolve({
        source: image,
        width: image.naturalWidth || image.width,
        height: image.naturalHeight || image.height,
        releaseSource: () => {
          image.src = '';
          URL.revokeObjectURL(objectUrl);
        },
      });
    image.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Could not decode this image.'));
    };
    image.src = objectUrl;
  });
}

async function decodeOriented(blob: Blob): Promise<OrientedSource> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' });
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        releaseSource: () => bitmap.close(),
      };
    } catch {
      // Fall through: some Safari versions reject the options bag outright.
    }
  }
  return loadImageElement(blob);
}

export async function decodeWorkingCanvas(
  blob: Blob,
  maxPx: number = IMAGE_UPLOAD_MAX_PX,
  options: WorkingCanvasOptions = {}
): Promise<WorkingCanvas> {
  // Reusing a bitmap the caller already decoded (stage 0.5's native probe) keeps a 12 MP HEIC
  // at a single full-resolution decode instead of two.
  const decoded: OrientedSource = options.source
    ? {
        source: options.source,
        width: options.source.width,
        height: options.source.height,
        releaseSource: () => options.source?.close(),
      }
    : await decodeOriented(blob);
  try {
    const limit = Number.isFinite(maxPx) && maxPx > 0 ? maxPx : IMAGE_UPLOAD_MAX_PX;
    const scale = Math.min(1, limit / Math.max(decoded.width, decoded.height));
    const width = Math.max(1, Math.round(decoded.width * scale));
    const height = Math.max(1, Math.round(decoded.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas context not available');
    // Drawing here also applies EXIF orientation, so every later stage sees upright pixels.
    ctx.drawImage(decoded.source, 0, 0, width, height);

    return {
      canvas,
      width,
      height,
      release: () => {
        canvas.width = 0;
        canvas.height = 0;
      },
    };
  } finally {
    decoded.releaseSource();
  }
}

/**
 * Renders the bounded local preview from the shared working canvas.
 *
 * The upload surface used to bind the raw selection to an `<img>` the instant the picker closed,
 * which forced a full-resolution decode (a 12 MP frame is ~48 MB of decoded RGBA) on top of the
 * decodes the pipeline already needed. This draws one small JPEG from the canvas the waterfall
 * decoded anyway, so the citizen still sees their photo immediately without that extra decode.
 * Returns `null` when the browser cannot encode — the caller falls back to the raw object URL.
 */
export async function canvasToPreviewUrl(
  canvas: HTMLCanvasElement,
  maxPx: number = IMAGE_PREVIEW_MAX_PX,
  quality: number = IMAGE_PREVIEW_QUALITY
): Promise<string | null> {
  if (typeof document === 'undefined') return null;

  let target: HTMLCanvasElement | null = null;
  try {
    const limit = Number.isFinite(maxPx) && maxPx > 0 ? maxPx : IMAGE_PREVIEW_MAX_PX;
    const scale = Math.min(1, limit / Math.max(canvas.width, canvas.height));
    const width = Math.max(1, Math.round(canvas.width * scale));
    const height = Math.max(1, Math.round(canvas.height * scale));

    target = document.createElement('canvas');
    target.width = width;
    target.height = height;
    const ctx = target.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(canvas, 0, 0, width, height);

    const blob = await new Promise<Blob | null>((resolve) => {
      target!.toBlob((result) => resolve(result), 'image/jpeg', quality);
    });
    if (!blob || blob.size === 0) return null;
    return URL.createObjectURL(blob);
  } catch {
    return null;
  } finally {
    if (target) {
      target.width = 0;
      target.height = 0;
    }
  }
}
