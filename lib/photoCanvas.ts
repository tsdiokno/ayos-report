import { IMAGE_PREVIEW_MAX_PX, IMAGE_PREVIEW_QUALITY, IMAGE_UPLOAD_MAX_PX } from './constants';

/**
 * One decode per selection, bounded at the decoder.
 *
 * The upload waterfall used to decode the picked file three times (blank check, redaction,
 * compressor), which on a phone means three full bitmaps of a 12 MP photo before anything is
 * uploaded. This helper decodes once, applies EXIF orientation, and bounds the result to the
 * upload ceiling (`IMAGE_UPLOAD_MAX_PX`) — the same size the stored photo is compressed to — so
 * the redaction step and the compressor share one canvas and nothing is resampled twice.
 *
 * Bounding the *canvas* is not enough: an unbounded decode still materialises the whole frame
 * (12 MP ≈ 48 MB, 48 MP ≈ 192 MB of RGBA) before the draw can scale it, and that transient peak is
 * what starves the wasm heap the blur step needs moments later on iOS. So when the caller knows the
 * selection's displayed size (stage 0 reads it from the same EXIF parse as the GPS), the decoder
 * itself is given the target through `createImageBitmap`'s resize options; `decodeBounded` reports
 * whether that actually happened instead of assuming the platform honoured the request.
 *
 * `createImageBitmap(blob, { imageOrientation: 'from-image' })` is the explicit way to ask for
 * orientation-corrected pixels; the `<img>` fallback covers browsers that reject the options.
 */
export interface WorkingCanvas {
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
  /**
   * True when the pixels never existed at a larger size than the upload ceiling — the decode itself
   * was bounded, not merely the canvas it was drawn into. This is the fact the `[pick]` ledger line
   * reports, because it is the one that decides whether a 48 MP capture costs 192 MB of transient
   * RGBA (and starves the wasm heap the blur step needs) or ~10 MB.
   */
  decodeBounded: boolean;
  /** Releases the canvas memory; the pipeline calls it as soon as compression is done. */
  release: () => void;
}

export interface WorkingCanvasOptions {
  /**
   * A decode the caller already paid for (stage 0.5's native HEIC probe). Ownership moves to
   * the returned canvas: the bitmap is closed as soon as the bounded frame is drawn.
   */
  source?: ImageBitmap | null;
  /**
   * Displayed (EXIF-oriented) size of the selection, when stage 0 knows it. Passing it lets
   * `createImageBitmap` decode straight to the upload ceiling instead of materialising the whole
   * frame first; without it the decode stays correct but unbounded.
   */
  sourceSize?: { width: number; height: number } | null;
}


interface OrientedSource {
  source: CanvasImageSource;
  width: number;
  height: number;
  /** False when the browser had to decode the full frame before it could be scaled. */
  bounded: boolean;
  releaseSource: () => void;
}

/** Scales a size down to `limit` without ever upscaling; the decode target and the canvas share it. */
function fitWithin(
  size: { width: number; height: number },
  limit: number
): { width: number; height: number } {
  const width = Math.max(1, Math.round(size.width));
  const height = Math.max(1, Math.round(size.height));
  const scale = Math.min(1, limit / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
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
        // An <img> has no resize target: this path always materialises the whole frame.
        bounded: false,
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

/**
 * Decodes the selection once, bounded when the target size is known.
 *
 * `resizeWidth`/`resizeHeight` are what keep the peak honest: WebKit decodes a JPEG subsampled to
 * the requested size, so a 48 MP capture never becomes a 192 MB bitmap on the way to a 1200 px
 * canvas. A browser that ignores or rejects the options bag still gets the correct result — the
 * bitmap is simply full-resolution and the draw below scales it, which is why `bounded` is reported
 * instead of assumed.
 */
async function decodeOriented(
  blob: Blob,
  target: { width: number; height: number } | null
): Promise<OrientedSource> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = target
        ? await createImageBitmap(blob, {
            imageOrientation: 'from-image',
            resizeWidth: target.width,
            resizeHeight: target.height,
            resizeQuality: 'high',
          })
        : await createImageBitmap(blob, { imageOrientation: 'from-image' });
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        bounded: target !== null,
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
  const limit = Number.isFinite(maxPx) && maxPx > 0 ? maxPx : IMAGE_UPLOAD_MAX_PX;
  // Reusing a bitmap the caller already decoded (stage 0.5's native probe) keeps a 12 MP HEIC
  // at a single full-resolution decode instead of two.
  const decoded: OrientedSource = options.source
    ? {
        source: options.source,
        width: options.source.width,
        height: options.source.height,
        bounded: Math.max(options.source.width, options.source.height) <= limit,
        releaseSource: () => options.source?.close(),
      }
    : await decodeOriented(blob, options.sourceSize ? fitWithin(options.sourceSize, limit) : null);
  try {
    const scaled = fitWithin({ width: decoded.width, height: decoded.height }, limit);
    const { width, height } = scaled;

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
      decodeBounded: decoded.bounded,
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
