'use client';

import React from 'react';
import { AlertTriangle, Camera, Image as ImageIcon } from 'lucide-react';
import { IS_DUMMY_MODE_ENABLED } from '@/lib/demoConfig';
import { formatCoordPair } from '@/lib/phBounds';
import { PhotoLocationMetadata } from '@/lib/photoMetadata';
import type { PhotoCaptureSource } from '@/lib/photoLocationData';
import { Button, buttonVariants } from '../Button';
import { TechnicalDetailLine } from '../ModalPrimitives';
import { getPhotoRetryCopy, type PhotoCheckPhase } from '@/lib/photoCheckPhase';
import type { RedactionNotice } from '@/lib/photoRedaction/notices';
import type { ManualRedactionController } from '@/hooks/useManualRedaction';
import { ManualRedactionEditor } from './ManualRedactionEditor';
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
  /** Single verification phase driving the continuous spinner overlay. */
  phase: PhotoCheckPhase;
  /** Optional stage hint shown under the spinner while verifying. */
  verifyStageLabel?: string;
  imageSizeKb?: number;
  isExtractingLocation: boolean;
  requiresExplicitPhPin: boolean;
  hasUserPinnedInPh: boolean;
  isMapPinInPh: boolean;
  detectedLocationMeta: PhotoLocationMetadata | null;
  photoError?: string;
  photoErrorStage?: string;
  photoErrorDetail?: string;
  /** Advisory copy when the automatic face/plate blur did not run (see lib/photoRedaction). */
  redactionNotice?: RedactionNotice | null;
  /** Re-runs the pipeline on the retained photo; only offered for retryable outcomes. */
  onRetryRedaction?: () => void;
  /**
   * Citizen-drawn blur ("Blur it myself"). When present, the notice offers it and the editor
   * replaces the preview while open. It is the only redaction path that needs no model.
   */
  manualRedaction?: ManualRedactionController;
  /** Offered after a retryable failure ("Retry upload" / "Check photo again"). */
  onRetryPhoto?: () => void;
  onFileChange: (e: React.ChangeEvent<HTMLInputElement>, captureSource: PhotoCaptureSource) => void;
  onPresetSelect: (url: string, sizeKb: number) => void;
}

export const PhotoUploadSection: React.FC<PhotoUploadSectionProps> = ({
  previewUrl,
  phase,
  verifyStageLabel,
  imageSizeKb = 0,
  isExtractingLocation,
  requiresExplicitPhPin,
  hasUserPinnedInPh,
  isMapPinInPh,
  detectedLocationMeta,
  photoError,
  photoErrorStage,
  photoErrorDetail,
  redactionNotice,
  onRetryRedaction,
  manualRedaction,
  onRetryPhoto,
  onFileChange,
  onPresetSelect,
}) => {
  const isVerifying = phase === 'verifying';
  const retryCopy = getPhotoRetryCopy(phase);
  const isManualEditorOpen = Boolean(manualRedaction?.isOpen && previewUrl);
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <label className="block text-xs font-bold text-stone-950">
          Photo <span className="text-stone-500 font-semibold">(1 max, WebP)</span>
        </label>
        <div className="flex items-center gap-2">
          {imageSizeKb > 0 && !isVerifying && (
            <span className="text-[11px] font-mono text-stone-500 tabular-nums">
              {imageSizeKb} KB WebP
            </span>
          )}
        </div>
      </div>

      <div className="border border-stone-200 rounded-xl bg-stone-100 p-2.5 space-y-2.5">
        {isManualEditorOpen && manualRedaction ? (
          <ManualRedactionEditor
            previewUrl={previewUrl}
            boxes={manualRedaction.boxes}
            busy={isVerifying}
            onAdd={manualRedaction.add}
            onUndo={manualRedaction.undo}
            onClear={manualRedaction.clear}
            onApply={manualRedaction.apply}
            onCancel={manualRedaction.cancel}
          />
        ) : (
          <PhotoPreviewFrame
            previewUrl={previewUrl}
            phase={phase}
            stageLabel={verifyStageLabel}
            hasError={Boolean(photoError)}
          />
        )}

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
              type="file"
              accept="image/*"
              onChange={(e) => onFileChange(e, 'upload')}
              className="hidden"
            />
          </label>

          {/* Sample shortcuts (dev/preview only; offloaded in production) */}
          {IS_DUMMY_MODE_ENABLED && SAMPLE_PHOTO_PRESETS.length > 0 && (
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

      {photoError && (
        <div
          role="alert"
          className="p-2.5 rounded-xl border border-stone-200 bg-stone-100 text-stone-800 space-y-0.5"
        >
          {photoErrorStage && (
            <div className="text-[10px] font-black uppercase tracking-wider text-stone-500">
              {photoErrorStage}
            </div>
          )}
          <p className="text-[11px] font-semibold leading-snug">{photoError}</p>
          {photoErrorDetail && <TechnicalDetailLine detail={photoErrorDetail} />}
        </div>
      )}

      {!photoError && redactionNotice && (
        <div
          role="status"
          className="p-3 rounded-xl border border-yellow-300 bg-yellow-50 text-yellow-950 text-xs flex items-start justify-between gap-2.5"
        >
          <div className="flex items-start gap-2.5 min-w-0 flex-1">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-yellow-600" />
            <p className="text-[11px] font-semibold leading-snug">{redactionNotice.message}</p>
          </div>
          <div className="flex flex-col items-stretch gap-1.5 shrink-0">
            {redactionNotice.manual && manualRedaction && !manualRedaction.isOpen && (
              <Button
                variant="default"
                size="xs"
                onClick={manualRedaction.begin}
                className="whitespace-nowrap"
              >
                Blur it myself
              </Button>
            )}
            {redactionNotice.retryable && onRetryRedaction && (
              <Button
                variant="surface"
                size="xs"
                onClick={onRetryRedaction}
                className="shrink-0 whitespace-nowrap"
              >
                Try again
              </Button>
            )}
          </div>
        </div>
      )}

      {retryCopy && (
        <div
          role="status"
          className="p-3 rounded-xl border border-stone-200 bg-stone-100 text-stone-800 text-xs flex items-start justify-between gap-2.5"
        >
          <div className="flex items-start gap-2.5 min-w-0 flex-1">
            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="font-bold">{retryCopy.title}</div>
              <p className="text-[11px] leading-snug opacity-90">{retryCopy.body}</p>
            </div>
          </div>
          {onRetryPhoto && (
            <Button
              variant="surface"
              size="xs"
              onClick={onRetryPhoto}
              className="shrink-0 whitespace-nowrap"
            >
              {retryCopy.action}
            </Button>
          )}
        </div>
      )}

      {/* Metadata verification flag for outside-PH or missing EXIF photos */}
      {previewUrl &&
        !isVerifying &&
        !isExtractingLocation &&
        requiresExplicitPhPin && (
        <div
          className={`p-3 rounded-xl border text-xs flex items-start gap-2.5 transition-colors ${
            hasUserPinnedInPh && isMapPinInPh
              ? 'bg-positive-50 border-positive-300 text-positive-900'
              : detectedLocationMeta?.metadataStatus === 'outside_ph'
              ? 'bg-danger-50 border-danger-200 text-danger-900'
              : 'bg-yellow-50 border-yellow-300 text-yellow-950'
          }`}
        >
          <AlertTriangle
            className={`w-4 h-4 shrink-0 mt-0.5 ${
              hasUserPinnedInPh && isMapPinInPh
                ? 'text-positive'
                : detectedLocationMeta?.metadataStatus === 'outside_ph'
                ? 'text-danger'
                : 'text-yellow-600'
            }`}
          />
          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="font-bold">
              {detectedLocationMeta?.metadataStatus === 'outside_ph'
                ? `Photo metadata is outside the Philippines${
                    detectedLocationMeta.exifCoordinates
                      ? ` (${formatCoordPair(
                          detectedLocationMeta.exifCoordinates.lat,
                          detectedLocationMeta.exifCoordinates.lng
                        )})`
                      : ''
                  }`
                : 'No location metadata found in this photo'}
            </div>
            <p className="text-[11px] leading-snug opacity-90">
              {hasUserPinnedInPh && isMapPinInPh
                ? 'Location confirmed inside the Philippines on the map below.'
                : 'If this is a legitimate Philippine photo, tap or drag the map pin below inside the Philippines before posting.'}
            </p>
          </div>
        </div>
      )}
    </div>
  );
};
