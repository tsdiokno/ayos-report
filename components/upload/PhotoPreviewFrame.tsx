'use client';

import React from 'react';
import { Camera, RefreshCw } from 'lucide-react';
import { useReducedMotion } from 'motion/react';
import { REDACTION_SETUP_MESSAGE } from '@/lib/constants';
import type { PhotoCheckPhase } from '@/lib/photoCheckPhase';

interface PhotoPreviewFrameProps {
  /** Always a client-local URL: object URL first, then the compressed frame. */
  previewUrl: string;
  phase: PhotoCheckPhase;
  /** Optional single-line stage hint under the spinner (the spinner itself never unmounts). */
  stageLabel?: string;
  /**
   * Live download percentage of the forced redaction setup. When set, the overlay shows the
   * setup copy and this number instead of the stage hint — the automatic blur starts on its own
   * when it reaches 100.
   */
  setupPercent?: number | null;
  hasError?: boolean;
  alt?: string;
}

/**
 * Preview box shared by the report and fix flows: the photo mounts immediately from
 * a local object URL and a single continuous spinner overlay covers the whole
 * verification pipeline (setup download → compress → content check → security scan → AI check).
 */
export const PhotoPreviewFrame: React.FC<PhotoPreviewFrameProps> = ({
  previewUrl,
  phase,
  stageLabel,
  setupPercent = null,
  hasError = false,
  alt = 'Uploaded photo',
}) => {
  const prefersReducedMotion = useReducedMotion();
  const isSettingUp = setupPercent !== null;
  const isVerifying = phase === 'verifying' || isSettingUp;
  const busyLabel = isSettingUp ? REDACTION_SETUP_MESSAGE : 'Verifying photo…';

  return (
    <div
      aria-busy={isVerifying}
      className={`relative w-full aspect-[16/9] rounded-xl overflow-hidden bg-stone-50 flex items-center justify-center border ${
        hasError ? 'border-danger' : 'border-stone-200'
      }`}
    >
      {previewUrl ? (
        /* eslint-disable-next-line @next/next/no-img-element */
        <img
          src={previewUrl}
          alt={alt}
          className="w-full h-full object-contain"
          referrerPolicy="no-referrer"
          /* Decoding must never hold up the paint that follows a picker dismissal. */
          decoding="async"
        />
      ) : (
        <div className="text-stone-400 text-xs flex flex-col items-center">
          <Camera className="w-7 h-7 mb-1 text-stone-400" />
          <span>Upload a photo</span>
        </div>
      )}

      {isVerifying && (
        <div
          role="status"
          aria-live="polite"
          className="absolute inset-0 bg-stone-950/70 flex flex-col items-center justify-center gap-2 px-4 text-center text-stone-50"
        >
          <RefreshCw
            className={`w-6 h-6 text-yellow-400 ${prefersReducedMotion ? '' : 'animate-spin'}`}
          />
          <div className="text-xs font-bold leading-snug">{busyLabel}</div>
          {isSettingUp ? (
            <div className="w-full max-w-[180px] space-y-1">
              <div
                className="h-1.5 w-full rounded-full bg-stone-700 overflow-hidden"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={setupPercent ?? 0}
                aria-label="Download progress"
              >
                <div
                  className="h-full bg-yellow-400 transition-[width] duration-200 ease-out"
                  style={{ width: `${setupPercent ?? 0}%` }}
                />
              </div>
              <div className="text-[10px] font-bold text-stone-200 tabular-nums">
                {setupPercent ?? 0}%
              </div>
            </div>
          ) : (
            stageLabel && (
              <div className="text-[10px] font-medium text-stone-300 leading-snug">{stageLabel}</div>
            )
          )}
        </div>
      )}
    </div>
  );
};
