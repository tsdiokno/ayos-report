'use client';

import React, { useEffect, useRef, useState, useCallback } from 'react';
import { MapPin, RefreshCw, RotateCcw, Plus, Minus, AlertTriangle, LocateFixed } from 'lucide-react';
import { GeocodedAddress, getDeviceCurrentPosition } from '@/lib/photoMetadata';
import { recordLocationConsent } from '@/lib/locationConsent';
import { resolvePinAddress } from '@/lib/geo/pinAddress';
import { isWithinPhilippines } from '@/lib/phBounds';
import { MAP_PIN_COLORS } from '@/lib/constants';
import {
  addConfiguredTileLayer,
  attachCooperativeGestures,
  createCurrentLocationLayer,
  resolveMapGesturePolicy,
  toMapOptions,
  type CurrentLocationLayer,
} from '@/hooks/useLeafletMap';
import { useMapGestureHint } from '@/hooks/useMapGestureHint';
import { useAddressSearch } from '@/hooks/useAddressSearch';
import type { AddressSearchSuggestion } from '@/lib/geo/addressSearch/addressSearchContract';
import { formatLandmarkProximity } from '@/lib/reportTitle';
import type * as LeafletType from 'leaflet';
import { Button } from './Button';
import { AddressSearchBar } from './map/AddressSearchBar';
import { MapGestureHint } from './map/MapGestureHint';
import { MapAttribution } from './map/MapAttribution';
import { StatusPill } from './StatusPill';

const REVERSE_GEOCODE_DEBOUNCE_MS = 450;
const INITIAL_GEOCODE_DEBOUNCE_MS = 120;
// A settled map view only re-pins when it actually moved: 1e-6° ≈ 11 cm, far below any phone fix
// and far above the jitter of a `moveend` that only zoomed.
const CENTER_MOVE_EPSILON = 1e-6;

function formatRoadClassLabel(roadClass?: GeocodedAddress['roadClass']): string | null {
  if (roadClass === 'national_highway') return 'National highway';
  if (roadClass === 'city_arterial') return 'City arterial';
  if (roadClass === 'local_street_or_alley') return 'Local street / alley';
  return null;
}

/** A search hit handed to the map: coordinates and a label, never an address. */
interface LocationSearchTarget {
  lat: number;
  lng: number;
  /** Display only: what the citizen typed or picked. */
  label: string;
  /** Monotonic marker, so picking the same hit twice still moves the map. */
  nonce: number;
}

/**
 * Location picker with a center-fixed lollipop pin.
 *
 * The pin never moves: it is painted at the exact centre of the map view and the citizen moves the
 * map beneath it. The stem tip and the contact dot sit on the precise centre pixel whose
 * coordinates are reverse geocoded, so the marker can never drift away from the address it is
 * confirming, and placing a pin is one gesture (move the map) instead of two (drag the pin, then
 * pan after it).
 *
 * The cooperative gesture seam is untouched (`resolveMapGesturePolicy('pin-picker')` +
 * `attachCooperativeGestures`): a bare wheel still scrolls the surrounding sheet, ⌘/Ctrl + wheel
 * (and trackpad pinch) zooms, a mouse drag pans, and a coarse pointer pans with two fingers. Only
 * `moveend` — never `move` — re-pins, so one settled view costs exactly one reverse-geocode
 * request. Programmatic moves (external coordinates, reset, the resize pan) are flagged so they
 * never masquerade as a citizen pin (`isUserAction`).
 *
 * `Use my location` is the one-tap shortcut out of the caller's starting viewport (`PH_DEFAULT_CENTER`
 * is a national-scale guess, not where the citizen is): it asks for one device fix and, on success,
 * moves the map there as a citizen pin, so the same reverse-geocode + PSGC pipeline names the street
 * and barangay. A refused or unavailable fix leaves the pin untouched and says so; it never nudges
 * the map to a place the device did not report.
 *
 * The street search sits at the top of the picker beside `Use my location`, so every surface that
 * mounts the picker carries the same autocomplete: a picked suggestion only moves the pin, and the
 * settled centre still re-derives the address through the reverse-geocode + PSGC pipeline.
 */
interface LocationMapPickerProps {
  initialCoordinates: { lat: number; lng: number };
  initialAddress?: GeocodedAddress | null;
  onLocationChange: (
    address: GeocodedAddress & { lat: number; lng: number },
    isUserAction: boolean,
    /** Set when the pin came from a street-search hit, so the caller can tag `search_pin`. */
    origin?: 'search'
  ) => void;
  originalPhotoCoordinates?: { lat: number; lng: number };
  requiresExplicitPin?: boolean;
  hasUserPinned?: boolean;
}

interface PinOverrideState {
  forKey: string;
  coords: { lat: number; lng: number };
  address: GeocodedAddress | null;
  isMovedByHand: boolean;
}

/** A device fix kept for the current-location marker: coordinates plus the platform's accuracy. */
interface LocateFix {
  lat: number;
  lng: number;
  accuracyMeters?: number;
}

export const LocationMapPicker: React.FC<LocationMapPickerProps> = ({
  initialCoordinates,
  initialAddress = null,
  onLocationChange,
  originalPhotoCoordinates,
  requiresExplicitPin = false,
  hasUserPinned = false,
}) => {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  /** Wraps the Leaflet container: the cooperative gesture gate listens here (see useLeafletMap). */
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<LeafletType.Map | null>(null);
  /** The last centre this picker reported: the map view the pin currently stands on. */
  const lastCenterRef = useRef<{ lat: number; lng: number }>({ ...initialCoordinates });
  /** Set while the map is jumped programmatically, so that `moveend` is not read as a citizen pin. */
  const programmaticCenterRef = useRef<{ lat: number; lng: number } | null>(null);
  /** Set while the synchronous `invalidateSize` pan runs, which must not count as a citizen pin. */
  const suppressMoveEndRef = useRef(false);
  /** A search hit already turned into a citizen pin; the nonce stops a re-render re-applying it. */
  const consumedSearchNonceRef = useRef<number | null>(null);
  /** A hit that arrived before the lazy Leaflet import finished, applied once the map exists. */
  const pendingSearchTargetRef = useRef<LocationSearchTarget | null>(null);
  /** Monotonic marker so picking the same suggestion twice still moves the map. */
  const searchNonceRef = useRef(0);
  /** A device fix that resolved before the map existed, applied once the map is created. */
  const pendingLocateRef = useRef<LocateFix | null>(null);
  /** The lazily imported Leaflet module, kept so a late fix can build the location layer. */
  const leafletRef = useRef<typeof LeafletType | null>(null);
  /** The device's current-location marker on the picker map, when a locate fix exists. */
  const currentLocationLayerRef = useRef<CurrentLocationLayer | null>(null);
  /** One in-flight fix at a time: a second tap must not stack two geolocation requests. */
  const isLocatingRef = useRef(false);

  const externalKey = `${initialCoordinates.lat.toFixed(6)},${initialCoordinates.lng.toFixed(6)}:${initialAddress?.formattedAddress || ''}`;
  const [overrideState, setOverrideState] = useState<PinOverrideState | null>(null);
  const [geocodingForKey, setGeocodingForKey] = useState<string | null>(null);
  const [isLocating, setIsLocating] = useState<boolean>(false);
  const [locateFailed, setLocateFailed] = useState<boolean>(false);
  /** A picked street-search hit that drives the map jump; the search bar clears once picked. */
  const [searchTarget, setSearchTarget] = useState<LocationSearchTarget | null>(null);
  // Transient cooperative-gesture guidance: shown only when the map blocks a page scroll.
  const gestureHint = useMapGestureHint();
  // The active basemap's attribution, from the tile-layer seam; the compact (i) renders it.
  const [attribution, setAttribution] = useState<string | null>(null);

  const activeOverride = overrideState?.forKey === externalKey ? overrideState : null;
  const currentCoords = activeOverride ? activeOverride.coords : initialCoordinates;
  const addressDetails = activeOverride ? activeOverride.address : initialAddress;
  const isMovedByHand = Boolean(activeOverride?.isMovedByHand);
  const isGeocoding = geocodingForKey === externalKey;

  // Street search lives on the picker so every surface that mounts it (the report drawer,
  // MarkFixedModal, DropPinFilterModal) carries the same autocomplete beside "Use my location".
  // The picker only mounts when its surface is open, so there is nothing to gate with `enabled`.
  const search = useAddressSearch({ bias: currentCoords, enabled: true });

  const handleSelectSearchSuggestion = (suggestion: AddressSearchSuggestion) => {
    searchNonceRef.current += 1;
    setSearchTarget({
      lat: suggestion.lat,
      lng: suggestion.lng,
      label: suggestion.label,
      nonce: searchNonceRef.current,
    });
    search.clear();
  };

  const geocodeDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const geocodeAbortRef = useRef<AbortController | null>(null);

  // Stable callback & latest external props refs for async map initialization
  const onLocationChangeRef = useRef(onLocationChange);
  const latestCoordinatesRef = useRef(initialCoordinates);
  const latestInitialAddressRef = useRef(initialAddress);
  const externalKeyRef = useRef(externalKey);
  const activeAddressRef = useRef<GeocodedAddress | null>(addressDetails);
  useEffect(() => {
    onLocationChangeRef.current = onLocationChange;
  }, [onLocationChange]);
  useEffect(() => {
    latestCoordinatesRef.current = initialCoordinates;
    latestInitialAddressRef.current = initialAddress;
    externalKeyRef.current = externalKey;
    activeAddressRef.current = addressDetails;
  }, [initialCoordinates, initialAddress, externalKey, addressDetails]);

  const cancelPendingGeocode = useCallback(() => {
    if (geocodeDebounceRef.current) {
      clearTimeout(geocodeDebounceRef.current);
      geocodeDebounceRef.current = null;
    }
    geocodeAbortRef.current?.abort();
    geocodeAbortRef.current = null;
  }, []);

  /**
   * Paints (or moves) the device's current-location marker for a fix. The center lollipop stays the
   * chosen pin; this marker is the device's own position, so panning the map leaves it in place.
   */
  const syncCurrentLocation = useCallback((fix: LocateFix) => {
    const map = mapInstanceRef.current;
    const L = leafletRef.current;
    if (!map || !L) return;
    if (currentLocationLayerRef.current) {
      currentLocationLayerRef.current.update(fix);
      return;
    }
    const created = createCurrentLocationLayer(L, map, fix);
    created.layer.addTo(map);
    currentLocationLayerRef.current = created;
  }, []);

  useEffect(() => {
    return () => {
      cancelPendingGeocode();
    };
  }, [cancelPendingGeocode]);

  // Handle position change and debounced server reverse geotagging
  const handlePositionChange = useCallback(
    (lat: number, lng: number, isUserAction = true, origin?: 'search') => {
      const targetKey = externalKeyRef.current;
      if (isUserAction) {
        setOverrideState({
          forKey: targetKey,
          coords: { lat, lng },
          address: activeAddressRef.current,
          isMovedByHand: true,
        });
        setGeocodingForKey(targetKey);
      }

      cancelPendingGeocode();

      const delay = isUserAction ? REVERSE_GEOCODE_DEBOUNCE_MS : INITIAL_GEOCODE_DEBOUNCE_MS;
      geocodeDebounceRef.current = setTimeout(async () => {
        setGeocodingForKey(targetKey);
        const controller = new AbortController();
        geocodeAbortRef.current = controller;

        try {
          // One seam for the whole composition (`lib/geo/pinAddress.ts`): PSGC polygons decide the
          // barangay, city, province and region while Nominatim supplies the street name, landmark
          // and road class. Neither can hold up the other, and a closed modal aborts both.
          const merged = await resolvePinAddress({ lat, lng }, controller.signal);
          if (controller.signal.aborted) return;

          setOverrideState({
            forKey: targetKey,
            coords: { lat, lng },
            address: merged,
            isMovedByHand: isUserAction,
          });
          onLocationChangeRef.current(
            {
              ...merged,
              lat,
              lng,
            },
            isUserAction,
            origin
          );
        } catch (err) {
          if ((err as { name?: string })?.name === 'AbortError') return;
        } finally {
          if (!controller.signal.aborted) {
            setGeocodingForKey((prev) => (prev === targetKey ? null : prev));
          }
        }
      }, delay);
    },
    [cancelPendingGeocode]
  );

  /**
   * The settled centre is the pin. `moveend` (not `move`) keeps this to one reverse-geocode request
   * per completed gesture, and a programmatic jump is consumed here instead of reported as a citizen
   * action.
   */
  const handleMoveEnd = useCallback(() => {
    const map = mapInstanceRef.current;
    if (!map) return;
    const center = map.getCenter();
    const programmatic = programmaticCenterRef.current;
    programmaticCenterRef.current = null;

    const moved =
      Math.abs(lastCenterRef.current.lat - center.lat) >= CENTER_MOVE_EPSILON ||
      Math.abs(lastCenterRef.current.lng - center.lng) >= CENTER_MOVE_EPSILON;
    lastCenterRef.current = { lat: center.lat, lng: center.lng };

    // A zoom-only `moveend` left the pin where it was: the address on screen is still right.
    if (!moved) return;

    // The citizen placed the pin by hand, so the locate failure line no longer describes the surface.
    setLocateFailed(false);

    // A resize pan moved the view without the citizen touching it: report the new centre, but never
    // as a confirmed pin (that flag gates `requiresExplicitPin`).
    if (suppressMoveEndRef.current) {
      suppressMoveEndRef.current = false;
      handlePositionChange(center.lat, center.lng, false);
      return;
    }

    if (
      programmatic &&
      Math.abs(programmatic.lat - center.lat) < CENTER_MOVE_EPSILON &&
      Math.abs(programmatic.lng - center.lng) < CENTER_MOVE_EPSILON
    ) {
      return;
    }
    handlePositionChange(center.lat, center.lng, true);
  }, [handlePositionChange]);

  /** Programmatic jump (external coordinates, reset): flagged so `moveend` never counts as a pin. */
  const moveMapTo = useCallback((lat: number, lng: number) => {
    const map = mapInstanceRef.current;
    if (!map) return;
    programmaticCenterRef.current = { lat, lng };
    lastCenterRef.current = { lat, lng };
    map.setView([lat, lng], map.getZoom(), { animate: true });
  }, []);

  /**
   * One tap out of the caller's starting viewport. The device fix becomes a citizen pin, so the
   * settled centre goes through the same reverse-geocode + PSGC pipeline as a hand-moved map. A
   * fix that never arrives (denied, unsupported, timed out) leaves the pin exactly where it was
   * and says so in the header row: a button that silently does nothing reads as broken.
   */
  const handleUseMyLocation = useCallback(async () => {
    if (isLocatingRef.current) return;
    isLocatingRef.current = true;
    setIsLocating(true);
    setLocateFailed(false);
    try {
      const fix = await getDeviceCurrentPosition();
      if (!fix) {
        setLocateFailed(true);
        return;
      }
      // An explicit "use my location" tap is consent to device location, shared with the
      // Near Me and photo-capture sheets (`lib/locationConsent.ts`).
      recordLocationConsent();
      const locateFix: LocateFix = {
        lat: fix.lat,
        lng: fix.lng,
        accuracyMeters: fix.accuracyMeters,
      };
      if (!mapInstanceRef.current) {
        // The lazy Leaflet chunk is still loading: applied once the map exists.
        pendingLocateRef.current = locateFix;
        return;
      }
      syncCurrentLocation(locateFix);
      moveMapTo(fix.lat, fix.lng);
      handlePositionChange(fix.lat, fix.lng, true);
    } finally {
      isLocatingRef.current = false;
      setIsLocating(false);
    }
  }, [handlePositionChange, moveMapTo, syncCurrentLocation]);

  /**
   * A chosen search hit is a citizen action carrying a *target* only. The map jumps there and the
   * settled centre then goes through the same reverse-geocode + PSGC pipeline as a hand-moved pin,
   * so the street and barangay are never taken from the search provider.
   */
  useEffect(() => {
    if (!searchTarget) return;
    if (consumedSearchNonceRef.current === searchTarget.nonce) return;
    if (!mapInstanceRef.current) {
      pendingSearchTargetRef.current = searchTarget;
      return;
    }
    consumedSearchNonceRef.current = searchTarget.nonce;
    pendingSearchTargetRef.current = null;
    moveMapTo(searchTarget.lat, searchTarget.lng);
    handlePositionChange(searchTarget.lat, searchTarget.lng, true, 'search');
  }, [searchTarget, moveMapTo, handlePositionChange]);

  // Initialize Leaflet Map once on mount
  useEffect(() => {
    let isCancelled = false;
    let detachGestures: (() => void) | null = null;

    async function initMap() {
      if (!mapContainerRef.current) return;
      if (mapInstanceRef.current) return;

      const L = (await import('leaflet')).default;
      if (isCancelled || !mapContainerRef.current) return;

      const startCoords = latestCoordinatesRef.current;

      // Create map
      const gesturePolicy = resolveMapGesturePolicy('pin-picker');
      const map = L.map(mapContainerRef.current, {
        // Carries the shared zoom ceiling plus the cooperative gesture gates: one finger scrolls
        // the sheet, two fingers move/zoom the map, ⌘/Ctrl + wheel zooms on a pointer device.
        ...toMapOptions(gesturePolicy),
        center: [startCoords.lat, startCoords.lng],
        zoom: 16,
        zoomControl: false,
        attributionControl: false,
      });

      // Add the configured tile layer (the pin itself is painted by the wrapper, not Leaflet)
      const { attribution: activeAttribution } = await addConfiguredTileLayer(L, map);
      if (isCancelled) {
        map.remove();
        return;
      }
      setAttribution(activeAttribution);

      // Attached after the cancel check so a torn-down init never leaves listeners on the wrapper.
      detachGestures = attachCooperativeGestures(map, {
        wrapper: wrapperRef.current,
        policy: gesturePolicy,
        onBlocked: gestureHint.onBlocked,
      });

      leafletRef.current = L;
      mapInstanceRef.current = map;
      lastCenterRef.current = { lat: startCoords.lat, lng: startCoords.lng };

      // The lollipop is painted at the centre of the view, so the settled centre *is* the location.
      map.on('moveend', handleMoveEnd);

      const resolvedCoords = latestCoordinatesRef.current;
      const resolvedInitialAddress = latestInitialAddressRef.current;

      if (resolvedCoords.lat !== startCoords.lat || resolvedCoords.lng !== startCoords.lng) {
        moveMapTo(resolvedCoords.lat, resolvedCoords.lng);
      }

      if (resolvedInitialAddress) {
        cancelPendingGeocode();
      } else {
        handlePositionChange(resolvedCoords.lat, resolvedCoords.lng, false);
      }

      // A hit that landed while the lazy Leaflet chunk was still loading is applied here, once,
      // instead of being dropped on the floor.
      const pendingSearch = pendingSearchTargetRef.current;
      if (pendingSearch) {
        pendingSearchTargetRef.current = null;
        consumedSearchNonceRef.current = pendingSearch.nonce;
        moveMapTo(pendingSearch.lat, pendingSearch.lng);
        handlePositionChange(pendingSearch.lat, pendingSearch.lng, true, 'search');
      }

      // Same for a device fix that arrived before the map existed: the citizen's tap is honoured
      // rather than asking them to press it again.
      const pendingLocate = pendingLocateRef.current;
      if (pendingLocate) {
        pendingLocateRef.current = null;
        syncCurrentLocation(pendingLocate);
        moveMapTo(pendingLocate.lat, pendingLocate.lng);
        handlePositionChange(pendingLocate.lat, pendingLocate.lng, true);
      }

      // Invalidate size to ensure crisp rendering inside modals. Leaflet pans by the size delta and
      // fires `moveend` synchronously, so the flag brackets the call exactly.
      setTimeout(() => {
        const currentMap = mapInstanceRef.current;
        if (isCancelled || !currentMap) return;
        suppressMoveEndRef.current = true;
        currentMap.invalidateSize();
        suppressMoveEndRef.current = false;
      }, 200);
    }

    initMap();

    return () => {
      isCancelled = true;
      detachGestures?.();
      detachGestures = null;
      if (mapInstanceRef.current) {
        mapInstanceRef.current.remove();
        mapInstanceRef.current = null;
      }
      leafletRef.current = null;
      currentLocationLayerRef.current = null;
      setAttribution(null);
    };
  }, [
    cancelPendingGeocode,
    handlePositionChange,
    handleMoveEnd,
    moveMapTo,
    syncCurrentLocation,
    gestureHint.onBlocked,
  ]);

  // Follow external coordinates (preset, device fix, reset) without counting as a citizen pin. When
  // the centre is already the one this picker just reported, the citizen's own move already asked
  // for the address, so re-geocoding here would be the same request twice.
  useEffect(() => {
    if (!mapInstanceRef.current) return;
    const alreadyCentered =
      Math.abs(lastCenterRef.current.lat - initialCoordinates.lat) < CENTER_MOVE_EPSILON &&
      Math.abs(lastCenterRef.current.lng - initialCoordinates.lng) < CENTER_MOVE_EPSILON;

    if (!alreadyCentered) moveMapTo(initialCoordinates.lat, initialCoordinates.lng);

    if (initialAddress) {
      cancelPendingGeocode();
      return;
    }
    if (alreadyCentered) return;
    handlePositionChange(initialCoordinates.lat, initialCoordinates.lng, false);
  }, [
    initialCoordinates.lat,
    initialCoordinates.lng,
    initialAddress,
    cancelPendingGeocode,
    handlePositionChange,
    moveMapTo,
  ]);

  // Move the map back to the original photo coordinates
  const handleResetToPhoto = () => {
    const target = originalPhotoCoordinates || initialCoordinates;
    if (!mapInstanceRef.current) return;
    moveMapTo(target.lat, target.lng);
    setOverrideState(null);
    setGeocodingForKey(null);

    if (initialAddress) {
      cancelPendingGeocode();
      onLocationChangeRef.current(
        {
          ...initialAddress,
          lat: target.lat,
          lng: target.lng,
        },
        false
      );
    } else {
      handlePositionChange(target.lat, target.lng, false);
    }
  };

  const handleZoomIn = () => mapInstanceRef.current?.zoomIn();
  const handleZoomOut = () => mapInstanceRef.current?.zoomOut();

  const latDms = `${Math.abs(currentCoords.lat).toFixed(4)}° ${currentCoords.lat >= 0 ? 'N' : 'S'}`;
  const lngDms = `${Math.abs(currentCoords.lng).toFixed(4)}° ${currentCoords.lng >= 0 ? 'E' : 'W'}`;
  const isPinInPh =
    isWithinPhilippines(currentCoords.lat, currentCoords.lng) &&
    addressDetails?.isInPhilippines !== false;

  return (
    <div className="space-y-2">
      {/* Street search: a hit only moves the pin; the address below is re-derived from PSGC + one
          reverse geocode, never taken from the search provider. */}
      <AddressSearchBar
        query={search.query}
        onQueryChange={search.setQuery}
        suggestions={search.suggestions}
        status={search.status}
        degraded={search.degraded}
        onSelect={handleSelectSearchSuggestion}
        onClear={search.clear}
      />

      {/* Label, pin status and the locate shortcut */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <label className="text-xs font-bold text-stone-950 flex items-center gap-1.5">
          <MapPin className="w-3.5 h-3.5 text-stone-950" />
          <span>
            Location Pin{requiresExplicitPin && <span className="text-danger"> *</span>}
          </span>
        </label>

        <div className="flex items-center gap-2">
          {!isPinInPh ? (
            <StatusPill
              tone="danger"
              size="sm"
              radius="md"
              weight="black"
              icon={<AlertTriangle className="w-3 h-3" />}
              className="flex items-center gap-1"
            >
              Outside Philippines
            </StatusPill>
          ) : requiresExplicitPin && !hasUserPinned ? (
            <StatusPill
              tone="warning"
              size="sm"
              radius="md"
              weight="bold"
            >
              Move map into PH
            </StatusPill>
          ) : null}

          {/* The caller's starting viewport is a national-scale guess, so one tap puts the map
              where the citizen actually is. It is a citizen pin, not a programmatic jump. */}
          <Button
            variant="subtle"
            size="xs"
            onClick={handleUseMyLocation}
            isLoading={isLocating}
            leftIcon={
              isLocating ? (
                <RefreshCw className="h-3 w-3 animate-spin" />
              ) : (
                <LocateFixed className="h-3 w-3" />
              )
            }
            title="Center the map on your current location"
            className="shrink-0"
          >
            Use my location
          </Button>

          {isMovedByHand && (
            <Button
              variant="link"
              size="inline"
              onClick={handleResetToPhoto}
              className="text-[11px] font-bold text-stone-600 gap-1 underline"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Reset Pin</span>
            </Button>
          )}
        </div>
      </div>

      {locateFailed && (
        <p className="text-[11px] font-semibold text-danger leading-snug">
          Couldn&apos;t get your location. Allow location access and try again, or move the map by
          hand.
        </p>
      )}

      {/* Interactive Map Container */}
      <div
        ref={wrapperRef}
        className={`relative w-full aspect-square rounded-modal-card squircle overflow-hidden border bg-stone-100 shadow-2xs transition-colors ${
          !isPinInPh
            ? 'border-danger ring-1 ring-danger/40'
            : requiresExplicitPin && !hasUserPinned
            ? 'border-yellow-400 ring-1 ring-yellow-400/50'
            : 'border-stone-200'
        }`}
      >
        <div ref={mapContainerRef} className="w-full h-full z-0" />

        {/* Center-fixed lollipop: the map moves under the pin, so the stem tip never drifts away
            from the coordinates in the readout below. */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute left-1/2 top-1/2 z-10 flex -translate-x-1/2 -translate-y-full flex-col items-center"
        >
          <div
            className="flex h-7 w-7 items-center justify-center rounded-full border-[3px] shadow-md"
            style={{
              backgroundColor: MAP_PIN_COLORS.accent,
              borderColor: MAP_PIN_COLORS.neutralLight,
            }}
          >
            <span
              className="block h-2.5 w-2.5 rounded-full"
              style={{ backgroundColor: MAP_PIN_COLORS.neutralLight }}
            />
          </div>
          <span
            className="block h-3.5 w-[3px] rounded-b-full"
            style={{ backgroundColor: MAP_PIN_COLORS.accent }}
          />
        </div>

        {/* Contact point: the exact centre pixel that gets reverse geocoded. */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute left-1/2 top-1/2 z-10 -translate-x-1/2 -translate-y-1/2"
        >
          <span
            className="block h-2 w-2 rounded-full ring-2 ring-stone-50/90 shadow-sm"
            style={{ backgroundColor: MAP_PIN_COLORS.accent }}
          />
        </div>

        <MapGestureHint message={gestureHint.message} className="left-2 right-12 top-2" />

        {attribution && (
          <MapAttribution attribution={attribution} className="bottom-10 left-2 z-10" />
        )}

        {/* Zoom controls: with the wheel gated, this is the pointer-free way to fine-tune a placement. */}
        <div className="absolute top-2.5 right-2.5 z-10 flex flex-col gap-1.5">
          <Button
            variant="surface"
            size="icon-xs"
            onClick={handleZoomIn}
            title="Zoom in"
            aria-label="Zoom in"
            className="w-8 h-8"
          >
            <Plus className="w-4 h-4 text-stone-800" />
          </Button>
          <Button
            variant="surface"
            size="icon-xs"
            onClick={handleZoomOut}
            title="Zoom out"
            aria-label="Zoom out"
            className="w-8 h-8"
          >
            <Minus className="w-4 h-4 text-stone-800" />
          </Button>
        </div>

        {/* Bottom Banner Hint */}
        <div className="absolute bottom-2 left-2 right-2 z-10 pointer-events-none">
          <div className="bg-stone-950/85 backdrop-blur-xs text-stone-50 text-[10px] font-medium px-2.5 py-1 rounded-lg flex items-center justify-between shadow-sm">
            <span>
              {!isPinInPh
                ? 'Move the map into the Philippines'
                : 'Move the map to place the pin'}
            </span>
          </div>
        </div>
      </div>

      {/* Readout Card: Detected Address & Coordinates */}
      <div className="p-3 bg-stone-100 border border-stone-200 rounded-modal-card squircle space-y-1.5 transition-all shadow-2xs">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <div className="text-[10px] font-bold uppercase tracking-wider text-stone-500 flex items-center gap-1.5 flex-wrap">
              <span>Detected Address</span>
              {isPinInPh && formatRoadClassLabel(addressDetails?.roadClass) && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="normal-case tracking-normal font-semibold text-stone-600">
                    {formatRoadClassLabel(addressDetails?.roadClass)}
                  </span>
                </>
              )}
              {isGeocoding && <RefreshCw className="w-2.5 h-2.5 animate-spin text-stone-600" />}
            </div>

            <p
              className={`text-xs font-bold leading-snug mt-0.5 ${
                !isPinInPh ? 'text-danger-700' : 'text-stone-950'
              }`}
            >
              {addressDetails?.formattedAddress || (
                <span className="text-stone-400 font-normal">Detecting address...</span>
              )}
            </p>

            {isPinInPh && addressDetails && !isGeocoding && addressDetails.adminSource !== 'psgc' && (
              <p className="text-[11px] font-semibold text-amber-700 mt-0.5 leading-snug">
                Barangay not confirmed from official boundaries. Adjust the pin, or post it with the
                barangay blank rather than a guessed one.
              </p>
            )}

            {addressDetails?.landmark && isPinInPh && (
              <p className="text-[11px] text-stone-600 mt-0.5 truncate">
                {formatLandmarkProximity(addressDetails.landmark)}
              </p>
            )}
          </div>

          <div className="shrink-0 text-right">
            <div className="text-[10px] font-bold uppercase tracking-wider text-stone-500">
              Coordinates
            </div>
            <div className="text-[11px] font-mono font-bold text-stone-900 mt-0.5">
              {latDms}, {lngDms}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
