'use client';

import React from 'react';
import { Camera, RefreshCw } from 'lucide-react';
import { useReducedMotion } from 'motion/react';

export type PhotoCheckPhase = 'idle' | 'verifying' | 'ready' | 'unavailable' | 'rejected';

interface PhotoPreviewFrameProps {
  /** Always a client-local URL: object URL first, then the compressed frame. */
  previewUrl: string;
  phase: PhotoCheckPhase;
  /** Optional single-line stage hint under the spinner (the spinner itself never unmounts). */
  stageLabel?: string;
  hasError?: boolean;
  alt?: string;
}

/**
 * Preview box shared by the report and fix flows: the photo mounts immediately from
 * a local object URL and a single continuous spinner overlay covers the whole
 * verification pipeline (compress → content check → security scan → AI check).
 */
export const PhotoPreviewFrame: React.FC<PhotoPreviewFrameProps> = ({
  previewUrl,
  phase,
  stageLabel,
  hasError = false,
  alt = 'Uploaded photo',
}) => {
  const prefersReducedMotion = useReducedMotion();
  const isVerifying = phase === 'verifying';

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
          className="w-full h-full object-cover"
          referrerPolicy="no-referrer"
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
          <div className="text-xs font-bold">Verifying photo…</div>
          {stageLabel && (
            <div className="text-[10px] font-medium text-stone-300 leading-snug">{stageLabel}</div>
          )}
        </div>
      )}
    </div>
  );
};
