import {
  IMAGE_UPLOAD_MAX_PX,
  IMAGE_UPLOAD_QUALITY,
  IMAGE_UPLOAD_TARGET_BYTES,
} from './constants';

/**
 * In-browser WebP image compressor optimized for low-data Philippine mobile networks
 * and long-term R2 zero-egress storage density.
 * Drawing onto <canvas> also strips embedded EXIF metadata after GPS extraction.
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

async function encodeCanvasWithTargetBytes(
  canvas: HTMLCanvasElement,
  initialQuality: number,
  targetBytes: number
): Promise<{ blob: Blob; dataUrl: string; contentType: 'image/webp' | 'image/jpeg' }> {
  const encode = async (
    mime: 'image/webp' | 'image/jpeg',
    q: number
  ): Promise<{ blob: Blob; dataUrl: string } | null> => {
    const dataUrl = canvas.toDataURL(mime, q);
    if (!dataUrl.startsWith(`data:${mime}`)) {
      return null;
    }
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), mime, q)
    );
    if (!blob) return null;
    return { blob, dataUrl };
  };

  const qualities = [initialQuality, Math.max(0.55, initialQuality - 0.1), 0.55];
  let best: { blob: Blob; dataUrl: string; contentType: 'image/webp' | 'image/jpeg' } | null = null;

  for (const q of qualities) {
    const attempt = await encode('image/webp', q);
    if (!attempt) break;
    best = { ...attempt, contentType: 'image/webp' };
    if (attempt.blob.size <= targetBytes) {
      return best;
    }
  }

  if (best) return best;

  // Fallback to JPEG if a headless/legacy canvas lacks WebP encoding
  const fallback = await encode('image/jpeg', initialQuality);
  if (!fallback) {
    throw new Error('Failed to encode compressed image.');
  }
  return { ...fallback, contentType: 'image/jpeg' };
}

export async function compressImage(
  file: File,
  maxDimension = IMAGE_UPLOAD_MAX_PX,
  quality = IMAGE_UPLOAD_QUALITY
): Promise<CompressionResult> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = reject;
    reader.onload = (e) => {
      const img = new Image();
      img.onerror = reject;
      img.onload = async () => {
        try {
          const primaryCanvas = drawResizedCanvas(img, maxDimension);
          const primary = await encodeCanvasWithTargetBytes(
            primaryCanvas,
            quality,
            IMAGE_UPLOAD_TARGET_BYTES
          );

          const moderationCanvas = drawResizedCanvas(img, Math.min(512, maxDimension));
          const moderationDataUrl = moderationCanvas.toDataURL('image/webp', 0.55);

          const compressedSizeBytes = primary.blob.size;
          const originalSizeBytes = file.size;
          const savedPercent =
            originalSizeBytes > 0
              ? Math.max(
                  0,
                  Math.round(((originalSizeBytes - compressedSizeBytes) / originalSizeBytes) * 100)
                )
              : 0;

          resolve({
            blob: primary.blob,
            dataUrl: primary.dataUrl,
            moderationDataUrl,
            contentType: primary.contentType,
            originalSizeBytes,
            compressedSizeBytes,
            savedPercent,
            width: primaryCanvas.width,
            height: primaryCanvas.height,
          });
        } catch (err) {
          reject(err);
        }
      };
      img.src = e.target?.result as string;
    };
    reader.readAsDataURL(file);
  });
}
