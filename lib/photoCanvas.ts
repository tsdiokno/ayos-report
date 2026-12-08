import { IMAGE_UPLOAD_MAX_PX } from './constants';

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
  maxPx: number = IMAGE_UPLOAD_MAX_PX
): Promise<WorkingCanvas> {
  const decoded = await decodeOriented(blob);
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
