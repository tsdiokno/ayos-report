/**
 * Order in which a validated photo acquires its location (single source of truth).
 *
 * 1. EXIF GPS from stage 0 — the fastest automatic path, no prompt, no network.
 * 2. A live capture on a phone: ask for the device fix (the camera is where the
 *    issue is, so the current position is the best available answer).
 * 3. Everything else (gallery pick, desktop, out-of-PH EXIF): the citizen pins the
 *    location on the map themselves.
 *
 * Every branch runs only AFTER the photo passed verification; callers never ask for
 * a location while an image is still being validated.
 */
import type { PhotoCaptureSource, PhotoMetadataStatus } from './photoLocationData';

export type LocationAcquisition = 'exif' | 'device_consent' | 'manual_pin';

export interface LocationAcquisitionInput {
  /** True when stage 0 recovered usable EXIF GPS (in or out of the Philippines). */
  hasExifGps: boolean;
  metadataStatus: PhotoMetadataStatus | null | undefined;
  /** Which input produced the file: a live "Take Photo" or a gallery pick. */
  captureSource: PhotoCaptureSource;
  /** True on a phone/tablet, where "Take Photo" opens the real camera. */
  isMobileCameraDevice: boolean;
}

/** Pure decision function: no DOM, no I/O, unit-testable. */
export function resolveLocationAcquisition(
  input: LocationAcquisitionInput
): LocationAcquisition {
  const { hasExifGps, metadataStatus, captureSource, isMobileCameraDevice } = input;

  // Out-of-PH EXIF never resolves automatically: jurisdiction must be pinned by hand.
  if (metadataStatus === 'outside_ph') return 'manual_pin';
  if (hasExifGps && metadataStatus === 'valid_ph') return 'exif';
  if (captureSource === 'camera' && isMobileCameraDevice) return 'device_consent';
  return 'manual_pin';
}
