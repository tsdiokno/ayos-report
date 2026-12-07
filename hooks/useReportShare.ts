'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { resolvePublicAssetUrl } from '@/lib/assetUrl';
import { copyTextToClipboard } from '@/lib/clipboard';
import {
  SHARE_CAPTION_RESET_MS,
  SHARE_CARD_FONT_READY_TIMEOUT_MS,
  SHARE_CARD_IMAGE_TIMEOUT_MS,
  SHARE_CARD_MAX_SOURCE_BYTES,
  SHARE_CARD_MIME,
  SHARE_CARD_QUALITY,
  SHARE_STATUS_RESET_MS,
} from '@/lib/constants';
import { purgeCachedMediaIf451 } from '@/lib/r2ClientUpload';
import {
  buildReportShareMessage,
  buildReportSharePayload,
  buildShareFileName,
  canUseWebShare,
  isShareActivationError,
  isShareCancellation,
  resolveShareCardFileType,
  supportsFileShare,
  type ReportSharePayload,
  type ShareCapableNavigator,
} from '@/lib/reportShare';
import {
  buildShareDateLabel,
  computeShareCardLayout,
  drawShareCard,
  loadShareCardFonts,
  resolveCanvasFontFamily,
} from '@/lib/reportShareCard';
import type { UrbanReport } from '@/lib/types';

/**
 * Share orchestration for one report.
 *
 * Resource model: the card is rasterized at most once per report/photo, on intent
 * (`pointerdown`/`focus`/modal open) rather than on mount, so a citizen who never taps Share
 * pays nothing. The native sheet must open inside the tap gesture, so a ready card is reused
 * from a ref; when Safari drops the gesture after async work the label asks for a second tap
 * instead of falling back to a surprise download.
 */

export type ReportShareStatus =
  | 'idle'
  | 'preparing'
  | 'sharing'
  | 'shared'
  | 'caption_copied'
  | 'downloaded'
  | 'copied'
  | 'retry'
  | 'error';

export interface UseReportShareResult {
  status: ReportShareStatus;
  isBusy: boolean;
  /** Starts rasterisation without user feedback; safe to call on hover/focus. */
  warm: () => void;
  share: () => Promise<void>;
}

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

function isAbortError(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { name?: unknown }).name === 'AbortError';
}

function createAbortError(): Error {
  const error = new Error('Aborted');
  error.name = 'AbortError';
  return error;
}

function getShareNavigator(): ShareCapableNavigator | undefined {
  if (typeof navigator === 'undefined') return undefined;
  return navigator as ShareCapableNavigator;
}

type NetworkInformationLike = { saveData?: boolean; effectiveType?: string };

/** Skips pre-warming on a metered or 2G connection; the citizen can still tap Share. */
function shouldSkipWarm(): boolean {
  if (typeof navigator === 'undefined') return true;
  const connection = (navigator as Navigator & { connection?: NetworkInformationLike }).connection;
  if (!connection) return false;
  if (connection.saveData) return true;
  return /(^|\W)2g$/.test(connection.effectiveType || '');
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
 * Loads the photo as an untainted drawable.
 *
 * The bytes are fetched and re-mounted through a `blob:` object URL, which is same-origin by
 * definition, so the canvas can never taint regardless of the asset host's CORS headers — the
 * reason this does not simply point an `<img>` at `/cdn/...` or an R2 custom domain.
 */
async function loadShareImage(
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

function downloadShareFile(file: File): boolean {
  if (typeof document === 'undefined') return false;
  try {
    const objectUrl = URL.createObjectURL(file);
    const anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = file.name;
    anchor.rel = 'noopener';
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    // Safari needs the URL alive until the download has started.
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 10_000);
    return true;
  } catch {
    return false;
  }
}

interface RasterizeParams {
  report: UrbanReport;
  imageUrl: string;
  origin?: string;
  signal: AbortSignal;
}

/** Draws the card once and returns it as a shareable image file. */
async function rasterizeShareCard(params: RasterizeParams): Promise<File> {
  const { report, imageUrl, origin, signal } = params;
  let loaded: { image: HTMLImageElement; release: () => void } | null = null;

  try {
    loaded = await loadShareImage(imageUrl, signal);
  } catch (err) {
    if (isAbortError(err) && signal.aborted) throw createAbortError();
    // A missing, quarantined (451), or unreachable photo must never block sharing: the card
    // degrades to a labelled placeholder and still carries the report text.
    if (err instanceof ShareCardImageError && err.status === 451) {
      void purgeCachedMediaIf451({ url: resolvePublicAssetUrl(imageUrl), reportId: report.id });
    }
  }

  const layout = computeShareCardLayout(
    loaded
      ? { width: loaded.image.naturalWidth, height: loaded.image.naturalHeight }
      : SHARE_PLACEHOLDER_SIZE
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
    // mismatch (which a strict share target rejects) cannot happen.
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


export function useReportShare(report: UrbanReport, imageUrl?: string): UseReportShareResult {
  const fileRef = useRef<{ key: string; file: File } | null>(null);
  const pendingRef = useRef<{ key: string; promise: Promise<File> } | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const resetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const resolvedImageUrl = useMemo(
    () => resolvePublicAssetUrl(imageUrl || report.imageUrl),
    [imageUrl, report.imageUrl]
  );
  const shareKey = `${report.id}|${resolvedImageUrl}`;

  // The status is keyed by the report/photo, so switching reports reads as `idle` immediately
  // without a setState-in-effect reset.
  const [statusEntry, setStatusEntry] = useState<{ key: string; value: ReportShareStatus }>({
    key: shareKey,
    value: 'idle',
  });
  const status = statusEntry.key === shareKey ? statusEntry.value : 'idle';
  const setStatus = useCallback(
    (value: ReportShareStatus) => setStatusEntry({ key: shareKey, value }),
    [shareKey]
  );

  const clearResetTimer = useCallback(() => {
    if (resetTimerRef.current) {
      clearTimeout(resetTimerRef.current);
      resetTimerRef.current = null;
    }
  }, []);

  const flash = useCallback(
    (next: ReportShareStatus, delay: number = SHARE_STATUS_RESET_MS) => {
      clearResetTimer();
      setStatus(next);
      resetTimerRef.current = setTimeout(() => {
        resetTimerRef.current = null;
        setStatus('idle');
      }, delay);
    },
    [clearResetTimer, setStatus]
  );

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      if (resetTimerRef.current) clearTimeout(resetTimerRef.current);
    };
  }, []);

  // A different report or photo invalidates the cached card and any in-flight rasterisation.
  useEffect(() => {
    fileRef.current = null;
    pendingRef.current = null;
    abortRef.current?.abort();
    abortRef.current = null;
    if (resetTimerRef.current) clearTimeout(resetTimerRef.current);
    resetTimerRef.current = null;
  }, [shareKey]);

  const prepare = useCallback((): Promise<File> => {
    const cached = fileRef.current;
    if (cached && cached.key === shareKey) return Promise.resolve(cached.file);

    const pending = pendingRef.current;
    if (pending && pending.key === shareKey) return pending.promise;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    const origin = typeof window !== 'undefined' ? window.location.origin : undefined;

    let token: { key: string; promise: Promise<File> } | undefined;
    const promise = rasterizeShareCard({
      report,
      imageUrl: resolvedImageUrl,
      origin,
      signal: controller.signal,
    })
      .then((file) => {
        if (!controller.signal.aborted) fileRef.current = { key: shareKey, file };
        return file;
      })
      .catch((error) => {
        if (pendingRef.current === token) pendingRef.current = null;
        throw error;
      });

    token = { key: shareKey, promise };
    pendingRef.current = token;
    return promise;
  }, [report, resolvedImageUrl, shareKey]);

  const warm = useCallback(() => {
    if (!canUseWebShare(getShareNavigator()) || shouldSkipWarm()) return;
    if (fileRef.current?.key === shareKey || pendingRef.current?.key === shareKey) return;
    void prepare().catch(() => {});
  }, [prepare, shareKey]);

  const runFallback = useCallback(
    async (payload: ReportSharePayload, file: File | null) => {
      const downloaded = file ? downloadShareFile(file) : false;
      const copied = await copyTextToClipboard(buildReportShareMessage(payload));
      if (downloaded) {
        flash('downloaded');
        return;
      }
      if (copied) {
        flash('copied');
        return;
      }
      setStatus('error');
    },
    [flash, setStatus]
  );

  const share = useCallback(async () => {
    if (status === 'preparing' || status === 'sharing') return;

    const origin = typeof window !== 'undefined' ? window.location.origin : undefined;
    const payload = buildReportSharePayload(report, origin);
    const shareNavigator = getShareNavigator();
    const shareApi =
      shareNavigator && typeof shareNavigator.share === 'function'
        ? shareNavigator.share.bind(shareNavigator)
        : undefined;

    if (!shareApi) {
      // No Web Share at all (desktop Firefox, older Safari): save the card and copy the link.
      clearResetTimer();
      setStatus('preparing');
      const file = await prepare().catch(() => null);
      await runFallback(payload, file);
      return;
    }

    clearResetTimer();

    // Warm path: the card is already rasterized, so the sheet must open inside the tap's own
    // task. Awaiting even an already-resolved promise here moves the call into a later
    // microtask, which is enough for Safari to drop the activation and surface NotAllowedError.
    const cached = fileRef.current;
    let file: File | null = cached && cached.key === shareKey ? cached.file : null;

    // Cold path: the photo fetch, font load, and encode all happen inside the gesture. Chrome's
    // activation window absorbs that; Safari reports NotAllowedError and the button asks for a
    // second tap, which then takes the warm path above.
    if (!file) {
      setStatus('preparing');
      try {
        file = await prepare();
      } catch (err) {
        if (isAbortError(err)) {
          setStatus('idle');
          return;
        }
      }
    }

    try {
      setStatus('sharing');
      if (file && supportsFileShare(shareNavigator, [file])) {
        // `files` only — no `title`/`text`/`url`. Facebook's receiver converts any payload
        // containing a URL into a link-preview post and discards `files`, and a photo upload
        // ignores a pre-filled caption anyway, so the card travels alone. The caption and
        // permalink go to the clipboard instead, ready to paste into the post box.
        // Started but never awaited here: the write must stay inside the tap gesture, and
        // awaiting it before `shareApi` would spend the activation window this call needs.
        const messageCopied = copyTextToClipboard(buildReportShareMessage(payload)).catch(
          () => false
        );
        await shareApi({ files: [file] });
        // The sheet has closed, so the write has settled: report what really happened.
        flash((await messageCopied) ? 'caption_copied' : 'shared', SHARE_CAPTION_RESET_MS);
        return;
      } else if (!file) {
        // Rasterisation failed, but the report text and permalink are still worth sharing; the
        // permalink is the `url` member here because a link share renders a rich preview.
        await shareApi({
          title: payload.title,
          text: payload.text,
          url: payload.url,
        });
      } else {
        // The browser shares links but not files.
        await runFallback(payload, file);
        return;
      }
      flash('shared');
    } catch (err) {
      if (isShareCancellation(err)) {
        // The citizen dismissed the sheet: never fall back, that would be hostile.
        setStatus('idle');
        return;
      }
      if (isShareActivationError(err)) {
        // Safari drops the transient activation after async work. The card is cached now, so
        // the next tap opens the sheet inside the gesture instead of forcing a download.
        setStatus('retry');
        return;
      }
      if (file) {
        await runFallback(payload, file);
        return;
      }
      setStatus('error');
    }
  }, [clearResetTimer, flash, prepare, report, runFallback, setStatus, shareKey, status]);

  return {
    status,
    isBusy: status === 'preparing' || status === 'sharing',
    warm,
    share,
  };
}

