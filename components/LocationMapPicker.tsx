'use client';

import React, { useEffect, useRef, useState, useCallback } from 'react';
import { MapPin, RefreshCw, RotateCcw, Check, Navigation, AlertTriangle } from 'lucide-react';
import { reverseGeocodePinWithProxy, GeocodedAddress } from '@/lib/photoMetadata';
import { isWithinPhilippines } from '@/lib/phBounds';
import {
  addConfiguredTileLayer,
  attachCooperativeGestures,
  createAccentPinIcon,
  resolveMapGesturePolicy,
  toMapOptions,
} from '@/hooks/useLeafletMap';
import { useMapGestureHint } from '@/hooks/useMapGestureHint';
import { formatLandmarkProximity } from '@/lib/reportTitle';
import type * as LeafletType from 'leaflet';
import { Button } from './Button';
import { MapGestureHint } from './map/MapGestureHint';

const REVERSE_GEOCODE_DEBOUNCE_MS = 450;
const INITIAL_GEOCODE_DEBOUNCE_MS = 120;

function formatRoadClassLabel(roadClass?: GeocodedAddress['roadClass']): string | null {
  if (roadClass === 'national_highway') return 'National highway';
  if (roadClass === 'city_arterial') return 'City arterial';
  if (roadClass === 'local_street_or_alley') return 'Local street / alley';
  return null;
}

interface LocationMapPickerProps {
  initialCoordinates: { lat: number; lng: number };
  initialAddress?: GeocodedAddress | null;
  onLocationChange: (
    address: GeocodedAddress & { lat: number; lng: number },
    isUserAction: boolean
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
  const markerRef = useRef<LeafletType.Marker | null>(null);

  const externalKey = `${initialCoordinates.lat.toFixed(6)},${initialCoordinates.lng.toFixed(6)}:${initialAddress?.formattedAddress || ''}`;
  const [overrideState, setOverrideState] = useState<PinOverrideState | null>(null);
  const [geocodingForKey, setGeocodingForKey] = useState<string | null>(null);
  const [justSaved, setJustSaved] = useState<boolean>(false);
  // Transient cooperative-gesture guidance: shown only when the map blocks a page scroll.
  const gestureHint = useMapGestureHint();

  const activeOverride = overrideState?.forKey === externalKey ? overrideState : null;
  const currentCoords = activeOverride ? activeOverride.coords : initialCoordinates;
  const addressDetails = activeOverride ? activeOverride.address : initialAddress;
  const isMovedByHand = Boolean(activeOverride?.isMovedByHand);
  const isGeocoding = geocodingForKey === externalKey;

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

  useEffect(() => {
    return () => {
      cancelPendingGeocode();
    };
  }, [cancelPendingGeocode]);

  // Handle position change and debounced server reverse geotagging
  const handlePositionChange = useCallback(
    (lat: number, lng: number, isUserAction = true) => {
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
          const geocoded = await reverseGeocodePinWithProxy(lat, lng, controller.signal);
          if (controller.signal.aborted) return;

          setOverrideState({
            forKey: targetKey,
            coords: { lat, lng },
            address: geocoded,
            isMovedByHand: isUserAction,
          });
          onLocationChangeRef.current(
            {
              ...geocoded,
              lat,
              lng,
            },
            isUserAction
          );

          if (isUserAction) {
            setJustSaved(true);
            setTimeout(() => setJustSaved(false), 2200);
          }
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

      // Add configured tile layer & high-contrast accent pin icon
      await addConfiguredTileLayer(L, map);
      if (isCancelled) {
        map.remove();
        return;
      }

      // Attached after the cancel check so a torn-down init never leaves listeners on the wrapper.
      detachGestures = attachCooperativeGestures(map, {
        wrapper: wrapperRef.current,
        policy: gesturePolicy,
        onBlocked: gestureHint.onBlocked,
      });
      const customPinIcon = createAccentPinIcon(L, 'md');

      const resolvedCoords = latestCoordinatesRef.current;
      const resolvedInitialAddress = latestInitialAddressRef.current;

      // Add draggable Marker
      const marker = L.marker([resolvedCoords.lat, resolvedCoords.lng], {
        draggable: true,
        icon: customPinIcon,
      }).addTo(map);

      if (
        resolvedCoords.lat !== startCoords.lat ||
        resolvedCoords.lng !== startCoords.lng
      ) {
        map.setView([resolvedCoords.lat, resolvedCoords.lng], 16);
      }

      // Handle marker drag
      marker.on('dragend', () => {
        const pos = marker.getLatLng();
        handlePositionChange(pos.lat, pos.lng, true);
      });

      // Handle map click to reposition pin
      map.on('click', (e: LeafletType.LeafletMouseEvent) => {
        marker.setLatLng(e.latlng);
        map.panTo(e.latlng, { animate: true, duration: 0.4 });
        handlePositionChange(e.latlng.lat, e.latlng.lng, true);
      });

      mapInstanceRef.current = map;
      markerRef.current = marker;

      if (resolvedInitialAddress) {
        cancelPendingGeocode();
      } else {
        handlePositionChange(resolvedCoords.lat, resolvedCoords.lng, false);
      }

      // Invalidate size to ensure crisp rendering inside modals
      setTimeout(() => {
        if (!isCancelled && mapInstanceRef.current) {
          mapInstanceRef.current.invalidateSize();
        }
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
        markerRef.current = null;
      }
    };
  }, [cancelPendingGeocode, handlePositionChange, gestureHint.onBlocked]);

  // Synchronize Leaflet marker & map pan when external coords or address change
  useEffect(() => {
    if (!markerRef.current || !mapInstanceRef.current) return;
    markerRef.current.setLatLng([initialCoordinates.lat, initialCoordinates.lng]);
    mapInstanceRef.current.panTo([initialCoordinates.lat, initialCoordinates.lng], { animate: true });

    if (initialAddress) {
      cancelPendingGeocode();
    } else {
      handlePositionChange(initialCoordinates.lat, initialCoordinates.lng, false);
    }
  }, [
    initialCoordinates.lat,
    initialCoordinates.lng,
    initialAddress,
    cancelPendingGeocode,
    handlePositionChange,
  ]);

  // Reset marker to original photo coordinates
  const handleResetToPhoto = () => {
    const target = originalPhotoCoordinates || initialCoordinates;
    if (markerRef.current && mapInstanceRef.current) {
      markerRef.current.setLatLng([target.lat, target.lng]);
      mapInstanceRef.current.panTo([target.lat, target.lng], { animate: true });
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
    }
  };

  // Recenter on pin
  const handleRecenter = () => {
    if (mapInstanceRef.current && markerRef.current) {
      mapInstanceRef.current.panTo(markerRef.current.getLatLng(), { animate: true });
    }
  };

  const latDms = `${Math.abs(currentCoords.lat).toFixed(4)}° ${currentCoords.lat >= 0 ? 'N' : 'S'}`;
  const lngDms = `${Math.abs(currentCoords.lng).toFixed(4)}° ${currentCoords.lng >= 0 ? 'E' : 'W'}`;
  const isPinInPh =
    isWithinPhilippines(currentCoords.lat, currentCoords.lng) &&
    addressDetails?.isInPhilippines !== false;

  return (
    <div className="space-y-2">
      {/* Label and Auto-Save Status */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <label className="text-xs font-bold text-stone-950 flex items-center gap-1.5">
          <MapPin className="w-3.5 h-3.5 text-stone-950" />
          <span>
            Location Pin{requiresExplicitPin && <span className="text-danger"> *</span>}
          </span>
        </label>

        <div className="flex items-center gap-2">
          {!isPinInPh ? (
            <span className="text-[11px] font-black text-white bg-danger px-2 py-0.5 rounded-md flex items-center gap-1">
              <AlertTriangle className="w-3 h-3" />
              Outside Philippines
            </span>
          ) : requiresExplicitPin && !hasUserPinned ? (
            <span className="text-[11px] font-bold text-yellow-900 bg-yellow-100 border border-yellow-300 px-2 py-0.5 rounded-md">
              Tap or drag pin in PH
            </span>
          ) : justSaved ? (
            <span className="text-[11px] font-black text-white bg-positive px-2 py-0.5 rounded-md flex items-center gap-1 animate-in fade-in duration-150">
              <Check className="w-3 h-3 stroke-[3]" />
              Pinned in PH
            </span>
          ) : null}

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

      {/* Interactive Map Container */}
      <div
        ref={wrapperRef}
        className={`relative w-full aspect-square rounded-xl overflow-hidden border bg-stone-100 shadow-2xs transition-colors ${
          !isPinInPh
            ? 'border-danger ring-1 ring-danger/40'
            : requiresExplicitPin && !hasUserPinned
            ? 'border-yellow-400 ring-1 ring-yellow-400/50'
            : 'border-stone-200'
        }`}
      >
        <div ref={mapContainerRef} className="w-full h-full z-0" />

        <MapGestureHint message={gestureHint.message} className="left-2 right-12 top-2" />

        {/* Floating Controls Overlay */}
        <div className="absolute top-2.5 right-2.5 z-10 flex flex-col gap-1.5">
          <Button
            variant="surface"
            size="icon-xs"
            onClick={handleRecenter}
            title="Center on pin"
            aria-label="Center on pin"
            className="w-8 h-8"
          >
            <Navigation className="w-4 h-4 text-stone-800" />
          </Button>
        </div>

        {/* Bottom Banner Hint */}
        <div className="absolute bottom-2 left-2 right-2 z-10 pointer-events-none">
          <div className="bg-stone-950/85 backdrop-blur-xs text-stone-50 text-[10px] font-medium px-2.5 py-1 rounded-lg flex items-center justify-between shadow-sm">
            <span>
              {!isPinInPh
                ? 'Move pin inside the Philippines'
                : 'Tap anywhere or drag the pin inside the Philippines'}
            </span>
            <span className="text-yellow-400 font-bold ml-1 shrink-0">© OSM</span>
          </div>
        </div>
      </div>

      {/* Readout Card: Detected Address & Coordinates */}
      <div className="p-3 bg-stone-100 border border-stone-200 rounded-xl space-y-1.5 transition-all shadow-2xs">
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
