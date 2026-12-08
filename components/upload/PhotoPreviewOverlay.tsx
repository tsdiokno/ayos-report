'use client';

import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { useReducedMotion } from 'motion/react';
import type { PhotoOverlayState } from '@/lib/photoCheckPhase';
import { Button } from '../Button';
import { TechnicalDetailLine } from '../ModalPrimitives';

interface PhotoPreviewOverlayProps {
  overlay: PhotoOverlayState;
  /** Runs the overlay's single action: retry the step, or open the picker. */
  onAction: () => void;
}

/**
 * The only place a photo step speaks to the citizen. Both upload surfaces mount this through
 * `PhotoPreviewFrame`, so the report flow and the fix-proof flow can never drift apart again.
 *
 * Three shapes, one rule each:
 * - `busy` covers the photo for the length of one step (or the forced blur setup, which adds a
 *   real byte percentage instead of a hint).
 * - `error` covers the photo and always carries exactly one CTA button. A step that cannot be
 *   retried asks for a different photo; a retryable step re-runs on the retained one.
 * - `advisory` is a strip pinned inside the frame, never a scrim: the citizen still has to look
 *   at the pixels (a blur that did not run, a photo with no GPS tag), and there is nothing to
 *   block — the form stays usable underneath.
 *
 * Copy comes from `lib/photoCheckPhase.ts`, never from here.
 */
export const PhotoPreviewOverlay: React.FC<PhotoPreviewOverlayProps> = ({ overlay, onAction }) => {
  const prefersReducedMotion = useReducedMotion();

  if (overlay.kind === 'busy') {
    return (
      <div
        role="status"
        aria-live="polite"
        className="absolute inset-0 bg-stone-950/70 flex flex-col items-center justify-center gap-2 px-4 text-center text-stone-50"
      >
        <RefreshCw className={`w-6 h-6 text-yellow-400 ${prefersReducedMotion ? '' : 'animate-spin'}`} />
        <div className="text-xs font-bold leading-snug">{overlay.label}</div>
        {overlay.setupPercent !== null ? (
          <div className="w-full max-w-[180px] space-y-1">
            <div
              className="h-1.5 w-full rounded-full bg-stone-700 overflow-hidden"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={overlay.setupPercent}
              aria-label="Download progress"
            >
              <div
                className="h-full bg-yellow-400 transition-[width] duration-200 ease-out"
                style={{ width: `${overlay.setupPercent}%` }}
              />
            </div>
            <div className="text-[10px] font-bold text-stone-200 tabular-nums">
              {overlay.setupPercent}%
            </div>
          </div>
        ) : null}
      </div>
    );
  }

  if (overlay.kind === 'error') {
    return (
      <div
        role="alert"
        className="absolute inset-0 bg-stone-950/85 flex flex-col items-center justify-center gap-2 px-4 py-3 text-center text-stone-50"
      >
        <AlertTriangle className="w-6 h-6 text-yellow-400 shrink-0" />
        <p className="text-xs font-bold leading-snug max-w-[34ch]">{overlay.title}</p>
        {overlay.body && (
          <p className="text-[11px] font-medium leading-snug text-stone-300 max-w-[36ch]">
            {overlay.body}
          </p>
        )}
        {overlay.technicalDetail && (
          <div className="w-full max-w-[36ch] text-left">
            <TechnicalDetailLine detail={overlay.technicalDetail} className="text-stone-400" />
          </div>
        )}
        <Button
          variant="surface"
          size="sm"
          onClick={onAction}
          className="mt-1 min-h-[40px] px-3.5 text-stone-950 shrink-0"
        >
          {overlay.action.label}
        </Button>
      </div>
    );
  }

  return (
    <div
      role="status"
      className="absolute inset-x-0 bottom-0 flex items-start gap-2.5 p-2.5 bg-yellow-50/95 backdrop-blur-xs border-t border-yellow-300 text-yellow-950"
    >
      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-yellow-600" />
      <p className="text-[11px] font-semibold leading-snug min-w-0 flex-1">{overlay.message}</p>
      <Button
        variant="surface"
        size="xs"
        onClick={onAction}
        className="shrink-0 whitespace-nowrap"
      >
        {overlay.action.label}
      </Button>
    </div>
  );
};
