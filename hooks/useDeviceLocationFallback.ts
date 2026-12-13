'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  getDeviceCurrentPosition,
  getGeolocationPermissionState,
  type DevicePositionFix,
} from '@/lib/photoMetadata';

export interface UseDeviceLocationFallbackOptions {
  /**
   * Receives a fresh device fix, including the accuracy radius when the browser reported one. Each
   * flow decides how to apply it: the report form shows it on the location card, the fix flow
   * ignores it (`lib/photoLocationSource.ts` step 2).
   */
  onResolved: (fix: DevicePositionFix) => void | Promise<void>;
  /** Mirrors the extraction spinner owned by the calling form. */
  onExtractingChange?: (isExtracting: boolean) => void;
}

export interface DeviceLocationFallback {
  /** Consent sheet state; the caller renders `LocationPermissionModal` from this. */
  isLocationPermissionOpen: boolean;
  /**
   * Asks for the device fix. Every camera capture without EXIF GPS opens the consent sheet,
   * including one whose browser permission is already granted (that tap then resolves with no
   * second prompt); denied/unsupported leaves the manual pin in place.
   */
  requestDeviceLocationFallback: (isCurrent: () => boolean) => Promise<void>;
  handleLocationPermissionAllow: () => Promise<void>;
  handleLocationPermissionDismiss: () => void;
}

/**
 * Shared "step 2" of the location cascade (`lib/photoLocationSource.ts`): a live camera
 * capture on a phone with no EXIF GPS falls back to the device position, after the
 * photo has passed verification. Report and fix flows both use it — do not re-inline
 * the permission dance in a form hook.
 */
export function useDeviceLocationFallback({
  onResolved,
  onExtractingChange,
}: UseDeviceLocationFallbackOptions): DeviceLocationFallback {
  const [isLocationPermissionOpen, setIsLocationPermissionOpen] = useState(false);
  const pendingIsCurrentRef = useRef<(() => boolean) | null>(null);

  // Latest callback without re-creating the permission helpers every render.
  const onResolvedRef = useRef(onResolved);
  useEffect(() => {
    onResolvedRef.current = onResolved;
  }, [onResolved]);

  const applyDeviceLocation = useCallback(
    async (isCurrent: () => boolean) => {
      onExtractingChange?.(true);
      try {
        const coords = await getDeviceCurrentPosition();
        if (!isCurrent() || !coords) return;
        await onResolvedRef.current(coords);
      } finally {
        onExtractingChange?.(false);
      }
    },
    [onExtractingChange]
  );

  const requestDeviceLocationFallback = useCallback(
    async (isCurrent: () => boolean) => {
      const permission = await getGeolocationPermissionState();
      if (!isCurrent()) return;
      // Ask on every camera capture that carries no EXIF GPS. The fix belongs to *this*
      // report, and a permission the browser already remembers is not consent for the next
      // photo — reading that state as "already answered" made the first capture of a session
      // the only one that ever prompted and left later ones on the manual pin. Permission the
      // browser reports as granted simply resolves once the citizen taps Allow; a blocked or
      // missing Geolocation API cannot be prompted for at all, so the manual pin stands.
      if (permission === 'denied' || permission === 'unsupported') return;
      pendingIsCurrentRef.current = isCurrent;
      setIsLocationPermissionOpen(true);
    },
    []
  );

  const handleLocationPermissionAllow = useCallback(async () => {
    setIsLocationPermissionOpen(false);
    const isCurrent = pendingIsCurrentRef.current;
    pendingIsCurrentRef.current = null;
    if (!isCurrent) return;
    await applyDeviceLocation(isCurrent);
  }, [applyDeviceLocation]);

  const handleLocationPermissionDismiss = useCallback(() => {
    setIsLocationPermissionOpen(false);
    pendingIsCurrentRef.current = null;
  }, []);

  return {
    isLocationPermissionOpen,
    requestDeviceLocationFallback,
    handleLocationPermissionAllow,
    handleLocationPermissionDismiss,
  };
}
