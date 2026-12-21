'use client';

import { useEffect } from 'react';

/**
 * Speculative warm of the forced redaction setup.
 *
 * The upload surfaces still force the same download on mount and again at pick time
 * (`usePhotoUploadPipeline`), so the blur's guarantee does not depend on this component. What
 * this adds is *when* the ~14 MB arrives: on a return visit the assets come from Cache Storage,
 * but a first visit would otherwise start the transfer only when the citizen opens the sheet and
 * then sits through it before their photo can be processed. Painting first and warming on idle
 * moves that wait off the critical path.
 *
 * Two bounds, because this is speculative work the citizen did not ask for:
 * - it runs from an idle callback with a timeout, never inside the page's own task;
 * - it is skipped on `Save-Data` and 2G, where a 14 MB speculation would cost real money. The
 *   pick-time call is still unconditional, so those clients redact exactly as before — they just
 *   pay for it when they actually post.
 */
export function RedactionWarmup() {
  useEffect(() => {
    const conn = (
      navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }
    ).connection;
    if (conn?.saveData) return;
    if (conn?.effectiveType === 'slow-2g' || conn?.effectiveType === '2g') return;

    let cancelled = false;
    const start = () => {
      if (cancelled) return;
      // Imported here, not at module scope: the setup module (and the runtime it pulls in) must
      // never join the initial bundle of a page the citizen may only be reading.
      void import('@/lib/photoRedaction/preload')
        .then((mod) => {
          if (!cancelled) void mod.startRedactionPreload();
        })
        .catch(() => {
          // A missing chunk is not worth an error surface: the modal mount retries the same seam.
        });
      // Stage 0 (`lib/photoCaptureMeta.ts`) lazy-imports `exifr`; a cold fetch there sits directly
      // between the selection and the first preview pixel, so warm it with the same idle budget.
      void import('@/lib/photoCaptureMeta')
        .then((mod) => {
          if (!cancelled) mod.preloadExifr();
        })
        .catch(() => {
          // Stage 0 owns its own bounded wait and falls back to the JPEG reader.
        });
    };

    if (typeof window.requestIdleCallback === 'function') {
      const handle = window.requestIdleCallback(start, { timeout: 4_000 });
      return () => {
        cancelled = true;
        window.cancelIdleCallback(handle);
      };
    }

    const timer = setTimeout(start, 2_000);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, []);

  return null;
}
