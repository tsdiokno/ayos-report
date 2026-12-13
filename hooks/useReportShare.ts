'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { resolvePublicAssetUrl } from '@/lib/assetUrl';
import { copyTextToClipboard } from '@/lib/clipboard';
import { SHARE_CAPTION_RESET_MS, SHARE_STATUS_RESET_MS } from '@/lib/constants';
import {
  buildReportShareMessage,
  buildReportSharePayload,
  canUseWebShare,
  isShareActivationError,
  isShareCancellation,
  supportsFileShare,
  type ReportSharePayload,
  type ShareCapableNavigator,
} from '@/lib/reportShare';
import { isAbortError, rasterizeShareCard } from '@/lib/reportShareCardRaster';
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

