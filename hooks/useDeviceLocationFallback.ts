'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  getDeviceCurrentPosition,
  getGeolocationPermissionState,
  type DevicePositionFix,
} from '@/lib/photoMetadata';
import {
  hasLocationConsent,
  hydrateLocationConsent,
  recordLocationConsent,
} from '@/lib/locationConsent';
import { decideNearMeStartup } from '@/lib/nearMeStartup';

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
   * Asks for the device fix. The in-app consent sheet opens only while no consent is
   * recorded on this device (`lib/locationConsent.ts`, hydrated from its IndexedDB mirror when
   * localStorage lost it) and the browser permission is not already `granted`; either consent
   * proceeds straight to the browser's permission flow (which resolves silently when already
   * granted, and still prompts otherwise). Denied/unsupported leaves the manual pin in place.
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
      // The stored consent is the single record shared with Explore's Near Me flow
      // (`lib/locationConsent.ts`), so consent given once is not asked again here — while the
      // browser's own permission is still the gate on every fix. Hydration restores a consent
      // lost from localStorage, and the shared startup decision
      // (`lib/nearMeStartup.ts`) turns permission × consent into one action: blocked leaves the
      // manual pin, an already-granted browser permission heals the stored record, and only
      // `sheet` reopens the explanation.
      if (permission !== 'denied' && permission !== 'unsupported') {
        await hydrateLocationConsent();
        if (!isCurrent()) return;
      }
      const decision = decideNearMeStartup({ permission, hasConsent: hasLocationConsent() });
      if (decision.kind === 'blocked') return;
      if (decision.kind === 'sheet') {
        pendingIsCurrentRef.current = isCurrent;
        setIsLocationPermissionOpen(true);
        return;
      }
      // `locate` and `idle` both proceed: this call is already a user gesture.
      if (decision.kind === 'locate' && decision.healConsent) {
        recordLocationConsent();
      }
      await applyDeviceLocation(isCurrent);
    },
    [applyDeviceLocation]
  );

  const handleLocationPermissionAllow = useCallback(async () => {
    recordLocationConsent();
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
