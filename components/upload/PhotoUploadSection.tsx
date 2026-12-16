'use client';

import React, { useRef } from 'react';
import { Camera, Image as ImageIcon } from 'lucide-react';
import { IS_DUMMY_MODE_ENABLED } from '@/lib/demoConfig';
import type { PhotoOverlayState } from '@/lib/photoCheckPhase';
import type { FailureFacts } from '@/lib/failureManifest';
import type { PhotoCaptureSource } from '@/lib/photoLocationData';
import { Button, buttonVariants } from '../Button';
import { FailureReferenceLine } from '../FailureReferenceLine';
import { PhotoPreviewFrame } from './PhotoPreviewFrame';

const SAMPLE_PHOTO_PRESETS = IS_DUMMY_MODE_ENABLED
  ? [
      { name: 'Pothole (Commonwealth)', url: '/images/ph_road_pothole_1793237331296.jpg', sizeKb: 48 },
      { name: 'Spaghetti Wires (Manila)', url: '/images/ph_spaghetti_wires_1793237330975.jpg', sizeKb: 52 },
      { name: 'Flooding (Taft Ave)', url: '/images/ph_flooded_street_1793237331597.jpg', sizeKb: 61 },
    ]
  : [];

interface PhotoUploadSectionProps {
  /** Local preview URL (object URL → compressed frame). Falls back to the submitted image. */
  previewUrl: string;
  /**
   * The single state the preview reports: the running step, the failed step with its remedy, or
   * a best-effort advisory. Resolved by the owning hook via `resolvePhotoOverlay`.
   */
  overlay: PhotoOverlayState | null;
  /**
   * Re-runs the failed step. "Choose Another Photo" is handled inside this section because the
   * file inputs live here, so the caller only has to own the retry.
   */
  onRetryStep: () => void;
  imageSizeKb?: number;
  /**
   * Support facts for the photo preview's current problem — a failed step, or a blur this client
   * had to skip. Rendered as one copyable line UNDER the preview, never inside the frame, so the
   * error copy in the overlay always fits.
   */
  failureReport?: FailureFacts | null;
  onFileChange: (e: React.ChangeEvent<HTMLInputElement>, captureSource: PhotoCaptureSource) => void;
  onPresetSelect: (url: string, sizeKb: number) => void;
  /** Hide the dev-only sample strip (e.g. the fix photo slot has no presets). */
  showSamples?: boolean;
  /** Optional remove affordance for an optional single-photo slot. */
  onRemove?: () => void;
  /** Optional parenthetical hint after "Photo" (e.g. `(optional)` in the fix slot). */
  labelHint?: string;
}

export const PhotoUploadSection: React.FC<PhotoUploadSectionProps> = ({
  previewUrl,
  overlay,
  onRetryStep,
  imageSizeKb = 0,
  failureReport,
  onFileChange,
  onPresetSelect,
  showSamples = true,
  onRemove,
  labelHint,
}) => {
  const galleryInputRef = useRef<HTMLInputElement>(null);
  const isBusy = overlay?.kind === 'busy';

  /** The overlay's single CTA: re-pick here, retry the step in the owning form. */
  const handleOverlayAction = () => {
    if (overlay && overlay.kind !== 'busy' && overlay.action?.kind === 'choose_another') {
      galleryInputRef.current?.click();
      return;
    }
    onRetryStep();
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <label className="block text-xs font-bold text-stone-950">
          Photo
          {labelHint && <span className="text-stone-500 font-semibold"> {labelHint}</span>}
        </label>
        <div className="flex items-center gap-2">
          {imageSizeKb > 0 && !isBusy && (
            <span className="text-[11px] font-mono text-stone-500 tabular-nums">
              {imageSizeKb} KB WebP
            </span>
          )}
          {onRemove && previewUrl && !isBusy && (
            <Button
              variant="surface"
              size="inline"
              shape="square"
              onClick={onRemove}
              className="text-[10px] px-2.5 py-1"
            >
              Remove
            </Button>
          )}
        </div>
      </div>

      <div className="border border-stone-200 rounded-xl bg-stone-100 p-2.5 space-y-2.5">
        <PhotoPreviewFrame
          previewUrl={previewUrl}
          overlay={overlay}
          onOverlayAction={handleOverlayAction}
          hasError={overlay?.kind === 'error'}
        />

        {/* Support reference: under the preview, never inside or over it. */}
        <FailureReferenceLine facts={failureReport} className="px-0.5" />

        {/* Upload Buttons: Environment Camera + Gallery Picker */}
        <div className="flex flex-wrap items-center gap-2.5">
          <label
            className={buttonVariants({
              variant: 'surface',
              size: 'sm',
              className: 'flex-1 min-h-[40px] px-3 gap-2',
            })}
          >
            <Camera className="w-4 h-4 text-stone-800" />
            <span>Take Photo</span>
            <input
              type="file"
              accept="image/*"
              capture="environment"
              onChange={(e) => onFileChange(e, 'camera')}
              className="hidden"
            />
          </label>

          <label
            className={buttonVariants({
              variant: 'surface',
              size: 'sm',
              className: 'flex-1 min-h-[40px] px-3 gap-2 text-stone-900',
            })}
          >
            <ImageIcon className="w-4 h-4 text-stone-700" />
            <span>Choose Photo</span>
            <input
              ref={galleryInputRef}
              type="file"
              accept="image/*"
              onChange={(e) => onFileChange(e, 'upload')}
              className="hidden"
            />
          </label>

          {/* Sample shortcuts (dev/preview only; offloaded in production) */}
          {showSamples && IS_DUMMY_MODE_ENABLED && SAMPLE_PHOTO_PRESETS.length > 0 && (
            <div className="w-full flex items-center gap-2 overflow-x-auto py-1.5 px-1">
              <span className="text-[10px] text-stone-500 shrink-0 font-medium">Sample:</span>
              {SAMPLE_PHOTO_PRESETS.map((p) => {
                const isActive = previewUrl === p.url;
                return (
                  <Button
                    key={p.name}
                    variant={isActive ? 'default' : 'surface'}
                    size="inline"
                    shape="square"
                    aria-pressed={isActive}
                    onClick={() => onPresetSelect(p.url, p.sizeKb)}
                    className={`text-[10px] px-2.5 py-1 whitespace-nowrap shrink-0 ${
                      isActive ? 'text-stone-950 font-bold' : 'text-stone-800 font-medium'
                    }`}
                  >
                    {p.name}
                  </Button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

