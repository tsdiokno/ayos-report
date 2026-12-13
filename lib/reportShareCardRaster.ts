import { resolvePublicAssetUrl } from './assetUrl';
import {
  SHARE_CARD_FONT_READY_TIMEOUT_MS,
  SHARE_CARD_IMAGE_TIMEOUT_MS,
  SHARE_CARD_MAX_PX,
  SHARE_CARD_MAX_SOURCE_BYTES,
  SHARE_CARD_MIME,
  SHARE_CARD_QUALITY,
} from './constants';
import { purgeCachedMediaIf451 } from './r2ClientUpload';
import {
  buildReportSharePayload,
  buildShareFileName,
  resolveShareCardFileType,
} from './reportShare';
import {
  buildShareDateLabel,
  computeShareCardLayout,
  drawShareCard,
  loadShareCardFonts,
  resolveCanvasFontFamily,
} from './reportShareCard';
import type { UrbanReport } from './types';

/**
 * The one canvas rasteriser behind both share paths: the citizen's Share button and the
 * automated agency dispatch attachment.
 *
 * Extracted from `hooks/useReportShare.ts` so the dispatch path reuses the exact card (same
 * layout, fonts, placeholder and 451 handling) instead of growing a second renderer. Still
 * client-only: it needs `<canvas>`, `document.fonts` and `URL.createObjectURL`, none of which
 * exist on the Worker.
 */

/** Fallback card size when the report photo cannot be loaded at all. */
const SHARE_PLACEHOLDER_SIZE = { width: 1440, height: 900 } as const;

type ShareCardImageFailure = 'missing' | 'fetch' | 'decode' | 'too-large';

class ShareCardImageError extends Error {
  readonly reason: ShareCardImageFailure;
  readonly status?: number;

  constructor(reason: ShareCardImageFailure, status?: number) {
    super(`Share card image unavailable (${reason}${status ? ` ${status}` : ''})`);
    this.name = 'ShareCardImageError';
    this.reason = reason;
    this.status = status;
  }
}

export function isAbortError(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { name?: unknown }).name === 'AbortError';
}

function createAbortError(): Error {
  const error = new Error('Aborted');
  error.name = 'AbortError';
  return error;
}

function loadImageElement(
  src: string,
  signal: AbortSignal,
  onFailure: () => ShareCardImageError
): Promise<HTMLImageElement> {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    // Harmless for same-origin/blob/data sources and required whenever the asset base is a
    // CORS-enabled custom origin; the loader below never draws a cross-origin URL directly.
    image.crossOrigin = 'anonymous';

    const handleAbort = () => {
      cleanup();
      image.src = '';
      reject(createAbortError());
    };
    const cleanup = () => signal.removeEventListener('abort', handleAbort);

    if (signal.aborted) {
      reject(createAbortError());
      return;
    }

    signal.addEventListener('abort', handleAbort, { once: true });
    image.onload = () => {
      cleanup();
      resolve(image);
    };
    image.onerror = () => {
      cleanup();
      reject(onFailure());
    };
    image.src = src;
  });
}

/**
 * Loads a photo URL as an untainted drawable.
 *
 * The bytes are fetched and re-mounted through a `blob:` object URL, which is same-origin by
 * definition, so the canvas can never taint regardless of the asset host's CORS headers — the
 * reason this does not simply point an `<img>` at `/cdn/...` or an R2 custom domain.
 */
async function loadShareImageFromUrl(
  rawUrl: string,
  signal: AbortSignal
): Promise<{ image: HTMLImageElement; release: () => void }> {
  const url = resolvePublicAssetUrl(rawUrl);
  if (!url) throw new ShareCardImageError('missing');

  if (url.startsWith('data:')) {
    const image = await loadImageElement(url, signal, () => new ShareCardImageError('decode'));
    return { image, release: () => {} };
  }

  const controller = new AbortController();
  const abortFromParent = () => controller.abort();
  signal.addEventListener('abort', abortFromParent, { once: true });
  const timeout = setTimeout(() => controller.abort(), SHARE_CARD_IMAGE_TIMEOUT_MS);

  try {
    const response = await fetch(url, { credentials: 'omit', signal: controller.signal });
    if (!response.ok) {
      throw new ShareCardImageError('fetch', response.status);
    }

    const blob = await response.blob();
    if (!blob.type.startsWith('image/') || blob.size === 0) {
      throw new ShareCardImageError('decode');
    }
    if (blob.size > SHARE_CARD_MAX_SOURCE_BYTES) {
      throw new ShareCardImageError('too-large');
    }

    const objectUrl = URL.createObjectURL(blob);
    try {
      const image = await loadImageElement(
        objectUrl,
        controller.signal,
        () => new ShareCardImageError('decode')
      );
      return { image, release: () => URL.revokeObjectURL(objectUrl) };
    } catch (err) {
      URL.revokeObjectURL(objectUrl);
      throw signal.aborted ? createAbortError() : err;
    }
  } catch (err) {
    // A cancelled fetch surfaces as AbortError; keep the caller's cancellation contract intact.
    throw controller.signal.aborted && signal.aborted ? createAbortError() : err;
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort', abortFromParent);
  }
}

/** Draws the already-compressed report bytes, so the dispatch path never re-fetches the photo. */
async function loadShareImageFromBlob(
  blob: Blob,
  signal: AbortSignal
): Promise<{ image: HTMLImageElement; release: () => void }> {
  if (!blob.type.startsWith('image/') || blob.size === 0) {
    throw new ShareCardImageError('decode');
  }
  if (blob.size > SHARE_CARD_MAX_SOURCE_BYTES) {
    throw new ShareCardImageError('too-large');
  }

  const objectUrl = URL.createObjectURL(blob);
  try {
    const image = await loadImageElement(objectUrl, signal, () => new ShareCardImageError('decode'));
    return { image, release: () => URL.revokeObjectURL(objectUrl) };
  } catch (err) {
    URL.revokeObjectURL(objectUrl);
    throw err;
  }
}


function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => {
    try {
      canvas.toBlob(
        (blob) => {
          if (!blob || blob.size === 0) {
            reject(new Error('Could not encode the share card image.'));
            return;
          }
          resolve(blob);
        },
        type,
        quality
      );
    } catch (err) {
      // A tainted canvas throws here. The loader's `blob:` indirection prevents that, so this is
      // a hard failure rather than something to paper over with an unencoded card.
      reject(err instanceof Error ? err : new Error('Could not encode the share card image.'));
    }
  });
}

export interface RasterizeShareCardParams {
  report: UrbanReport;
  /** Photo URL; ignored when `imageBlob` is supplied. */
  imageUrl?: string;
  /** Already-compressed report bytes, so the dispatch path needs no second fetch. */
  imageBlob?: Blob | null;
  origin?: string;
  /** Long-side cap; defaults to the Share card size. */
  maxPx?: number;
  signal: AbortSignal;
}

/**
 * Draws the card once and returns it as a shareable image file.
 *
 * A missing, quarantined (451), or unreachable photo never blocks the card: it degrades to the
 * labelled placeholder plate and still carries the report text.
 */
export async function rasterizeShareCard(params: RasterizeShareCardParams): Promise<File> {
  const { report, imageBlob, imageUrl, origin, maxPx, signal } = params;
  if (signal.aborted) throw createAbortError();

  let loaded: { image: HTMLImageElement; release: () => void } | null = null;

  try {
    if (imageBlob) {
      loaded = await loadShareImageFromBlob(imageBlob, signal);
    } else {
      const sourceUrl = imageUrl ?? report.imageUrl;
      if (sourceUrl) loaded = await loadShareImageFromUrl(sourceUrl, signal);
    }
  } catch (err) {
    if (isAbortError(err) && signal.aborted) throw createAbortError();
    if (err instanceof ShareCardImageError && err.status === 451) {
      void purgeCachedMediaIf451({
        url: resolvePublicAssetUrl(imageUrl ?? report.imageUrl),
        reportId: report.id,
      });
    }
  }

  const layout = computeShareCardLayout(
    loaded
      ? { width: loaded.image.naturalWidth, height: loaded.image.naturalHeight }
      : SHARE_PLACEHOLDER_SIZE,
    maxPx ?? SHARE_CARD_MAX_PX
  );

  const canvas = document.createElement('canvas');
  canvas.width = layout.width;
  canvas.height = layout.height;

  try {
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Canvas 2D is unavailable in this browser.');

    const fontFamily = resolveCanvasFontFamily();
    await loadShareCardFonts(fontFamily, layout, SHARE_CARD_FONT_READY_TIMEOUT_MS);
    if (signal.aborted) throw createAbortError();

    drawShareCard({
      ctx,
      layout,
      fontFamily,
      title: report.displayTitle,
      dateLabel: buildShareDateLabel(report.createdAt),
      permalink: buildReportSharePayload(report, origin).url,
      image: loaded?.image ?? null,
    });

    const blob = await canvasToBlob(canvas, SHARE_CARD_MIME, SHARE_CARD_QUALITY);
    // The filename and the File MIME come from one resolved pair, so a `.png`/`image/png`
    // mismatch (which a strict target rejects) cannot happen.
    const fileType = resolveShareCardFileType(blob.type);
    return new File([blob], buildShareFileName(report, fileType.extension), {
      type: fileType.mime,
      lastModified: Date.now(),
    });
  } finally {
    loaded?.release();
    // Release the backing store immediately: a card is up to ~2 MP of RGBA.
    canvas.width = 0;
    canvas.height = 0;
  }
}
