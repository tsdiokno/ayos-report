'use client';

import React from 'react';
import { AlertTriangle, Camera, Image as ImageIcon, RefreshCw } from 'lucide-react';
import { IS_DUMMY_MODE_ENABLED } from '@/lib/demoConfig';
import { formatCoordPair } from '@/lib/phBounds';
import { PhotoLocationMetadata } from '@/lib/photoMetadata';
import type { PhotoCaptureSource } from '@/lib/photoLocationData';
import { Button, buttonVariants } from '../Button';
import { TechnicalDetailLine } from '../ModalPrimitives';

const SAMPLE_PHOTO_PRESETS = IS_DUMMY_MODE_ENABLED
  ? [
      { name: 'Pothole (Commonwealth)', url: '/images/ph_road_pothole_1793237331296.jpg', sizeKb: 48 },
      { name: 'Spaghetti Wires (Manila)', url: '/images/ph_spaghetti_wires_1793237330975.jpg', sizeKb: 52 },
      { name: 'Flooding (Taft Ave)', url: '/images/ph_flooded_street_1793237331597.jpg', sizeKb: 61 },
    ]
  : [];

interface PhotoUploadSectionProps {
  imageDataUrl: string;
  imageSizeKb?: number;
  isCompressing: boolean;
  isModeratingPhoto: boolean;
  isAnalyzingPhoto?: boolean;
  aiAnalysisSkipped?: boolean;
  isExtractingLocation: boolean;
  requiresExplicitPhPin: boolean;
  hasUserPinnedInPh: boolean;
  isMapPinInPh: boolean;
  detectedLocationMeta: PhotoLocationMetadata | null;
  photoError?: string;
  photoErrorStage?: string;
  photoErrorDetail?: string;
  onFileChange: (e: React.ChangeEvent<HTMLInputElement>, captureSource: PhotoCaptureSource) => void;
  onPresetSelect: (url: string, sizeKb: number) => void;
}

export const PhotoUploadSection: React.FC<PhotoUploadSectionProps> = ({
  imageDataUrl,
  imageSizeKb = 0,
  isCompressing,
  isModeratingPhoto,
  isAnalyzingPhoto = false,
  aiAnalysisSkipped = false,
  isExtractingLocation,
  requiresExplicitPhPin,
  hasUserPinnedInPh,
  isMapPinInPh,
  detectedLocationMeta,
  photoError,
  photoErrorStage,
  photoErrorDetail,
  onFileChange,
  onPresetSelect,
}) => {
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <label className="block text-xs font-bold text-stone-950">
          Photo <span className="text-stone-500 font-semibold">(1 max, WebP)</span>
        </label>
        <div className="flex items-center gap-2">
          {imageSizeKb > 0 && !isModeratingPhoto && !isAnalyzingPhoto && (
            <span className="text-[11px] font-mono text-stone-500 tabular-nums">
              {imageSizeKb} KB WebP
            </span>
          )}
          {isModeratingPhoto && (
            <span className="text-[11px] font-medium text-stone-500">
              Checking photo...
            </span>
          )}
          {!isModeratingPhoto && isAnalyzingPhoto && (
            <span className="text-[11px] font-medium text-stone-500">
              Checking photo with AI...
            </span>
          )}
        </div>
      </div>

      <div
        className={`border rounded-xl bg-stone-100 p-2.5 space-y-2.5 ${
          photoError ? 'border-danger bg-danger-50/40' : 'border-stone-200'
        }`}
      >
        <div className="relative w-full aspect-[16/9] rounded-xl overflow-hidden bg-stone-50 flex items-center justify-center border border-stone-200">
          {imageDataUrl ? (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img
              src={imageDataUrl}
              alt="Uploaded proof"
              className="w-full h-full object-cover"
              referrerPolicy="no-referrer"
            />
          ) : (
            <div className="text-stone-400 text-xs flex flex-col items-center">
              <Camera className="w-7 h-7 mb-1 text-stone-400" />
              <span>Upload a photo</span>
            </div>
          )}

          {isCompressing && (
            <div className="absolute inset-0 bg-stone-950/80 flex items-center justify-center text-xs text-stone-50 gap-2">
              <RefreshCw className="w-4 h-4 animate-spin text-yellow-400" />
              <span>Compressing WebP...</span>
            </div>
          )}
        </div>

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
                const isActive = imageDataUrl === p.url;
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
          className="p-2.5 rounded-xl border border-danger-200 bg-danger-50 text-danger-800 space-y-0.5"
        >
          {photoErrorStage && (
            <div className="text-[10px] font-black uppercase tracking-wider text-danger">
              Stopped at: {photoErrorStage}
            </div>
          )}
          <p className="text-[11px] font-semibold leading-snug">{photoError}</p>
          {photoErrorDetail && <TechnicalDetailLine detail={photoErrorDetail} />}
        </div>
      )}

      {imageDataUrl && !isCompressing && !isModeratingPhoto && !isAnalyzingPhoto && aiAnalysisSkipped && (
        <div
          role="status"
          className="p-3 rounded-xl border border-yellow-300 bg-yellow-50 text-yellow-950 text-xs flex items-start gap-2.5"
        >
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-yellow-600" />
          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="font-bold">AI infrastructure check could not run</div>
            <p className="text-[11px] leading-snug opacity-90">
              The photo could not be confirmed as an infrastructure photo right now. Make sure it
              shows the street issue clearly, then review the description and category before
              posting.
            </p>
          </div>
        </div>
      )}

      {/* Metadata verification flag for outside-PH or missing EXIF photos */}
      {imageDataUrl &&
        !isCompressing &&
        !isModeratingPhoto &&
        !isAnalyzingPhoto &&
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
