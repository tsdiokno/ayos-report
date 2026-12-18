'use client';

import React from 'react';
import { Camera } from 'lucide-react';
import type { PhotoOverlayState } from '@/lib/photoCheckPhase';
import { PhotoPreviewOverlay } from './PhotoPreviewOverlay';

interface PhotoPreviewFrameProps {
  /** Always a client-local URL: object URL first, then the compressed frame. */
  previewUrl: string;
  /**
   * The one state the preview is reporting (loading step, step failure, or a best-effort
   * advisory). Resolved by `resolvePhotoOverlay` in the owning hook — this component never
   * decides copy or precedence.
   */
  overlay: PhotoOverlayState | null;
  /** Runs the overlay's CTA: retry the step, or open the picker for another photo. */
  onOverlayAction: () => void;
  hasError?: boolean;
  alt?: string;
}

/**
 * Preview box shared by the report and fix flows: the photo mounts immediately from a local
 * URL, and a single continuous overlay covers the whole verification pipeline. The overlay's
 * action stays inside the frame, so a failed step offers its remedy where the citizen is
 * already looking instead of in a banner underneath the photo.
 */
export const PhotoPreviewFrame: React.FC<PhotoPreviewFrameProps> = ({
  previewUrl,
  overlay,
  onOverlayAction,
  hasError = false,
  alt = 'Uploaded photo',
}) => {
  const isBusy = overlay?.kind === 'busy';

  return (
    <div
      aria-busy={isBusy}
      className={`relative w-full aspect-square rounded-modal-card squircle overflow-hidden bg-stone-50 flex items-center justify-center border ${
        hasError && !isBusy ? 'border-danger' : 'border-stone-200'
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

      {overlay && <PhotoPreviewOverlay overlay={overlay} onAction={onOverlayAction} />}
    </div>
  );
};

