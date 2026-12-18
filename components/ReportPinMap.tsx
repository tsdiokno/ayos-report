'use client';

import React, { useEffect, useRef } from 'react';
import { ExternalLink } from 'lucide-react';
import type * as LeafletType from 'leaflet';
import { DEFAULT_PH_COORDS } from '@/lib/constants';
import {
  addConfiguredTileLayer,
  attachCooperativeGestures,
  createAccentPinIcon,
  resolveMapGesturePolicy,
  toMapOptions,
} from '@/hooks/useLeafletMap';
import { useMapGestureHint } from '@/hooks/useMapGestureHint';
import { MapGestureHint } from './map/MapGestureHint';

interface ReportPinMapProps {
  coordinates: { lat: number; lng: number };
  /**
   * Makes the pin map pannable/zoomable through the cooperative gesture seam: ⌘/Ctrl + wheel
   * (and trackpad pinch) zooms, mouse drag pans, two fingers pan on touch, and a bare wheel still
   * scrolls the report sheet. Off by default so the permalink map stays a passive locator.
   */
  interactive?: boolean;
}

export const ReportPinMap: React.FC<ReportPinMapProps> = ({
  coordinates,
  interactive = false,
}) => {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  /** Wraps the Leaflet container: the cooperative gesture gate listens here (see useLeafletMap). */
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<LeafletType.Map | null>(null);
  // Transient cooperative-gesture guidance: shown only when the map blocks a page scroll.
  const gestureHint = useMapGestureHint();

  useEffect(() => {
    let isCancelled = false;
    let detachGestures: (() => void) | null = null;

    async function initMap() {
      if (!mapContainerRef.current) return;
      if (mapInstanceRef.current) return;

      const L = (await import('leaflet')).default;
      if (isCancelled || !mapContainerRef.current) return;

      // Passive locator by default; `interactive` borrows the explore policy, which still gates
      // the scroll-stealing gestures so the report sheet keeps its own scroll.
      const gesturePolicy = resolveMapGesturePolicy(interactive ? 'explore' : 'read-only');
      const map = L.map(mapContainerRef.current, {
        ...toMapOptions(gesturePolicy),
        center: [coordinates.lat, coordinates.lng],
        zoom: 16,
        zoomControl: interactive,
        attributionControl: false,
      });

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

      const customPinIcon = createAccentPinIcon(L, 'sm');

      L.marker([coordinates.lat, coordinates.lng], {
        icon: customPinIcon,
        interactive: false,
      }).addTo(map);

      mapInstanceRef.current = map;

      // Invalidate size to ensure full tile rendering after modal transitions
      const timer = setTimeout(() => {
        if (mapInstanceRef.current) {
          mapInstanceRef.current.invalidateSize();
        }
      }, 250);

      return () => clearTimeout(timer);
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
    };
  }, [coordinates.lat, coordinates.lng, interactive, gestureHint.onBlocked]);

  const safeLat = Number.isFinite(coordinates.lat)
    ? Math.max(-90, Math.min(90, coordinates.lat))
    : DEFAULT_PH_COORDS.lat;
  const safeLng = Number.isFinite(coordinates.lng)
    ? Math.max(-180, Math.min(180, coordinates.lng))
    : DEFAULT_PH_COORDS.lng;
  const osmUrl = `https://www.openstreetmap.org/?mlat=${encodeURIComponent(safeLat)}&mlon=${encodeURIComponent(safeLng)}#map=17/${encodeURIComponent(safeLat)}/${encodeURIComponent(safeLng)}`;

  return (
    <div
      ref={wrapperRef}
      className="w-full aspect-square rounded-modal-card squircle overflow-hidden border border-stone-200 relative shadow-2xs bg-stone-100"
    >
      <div ref={mapContainerRef} className="w-full h-full z-0" />

      <MapGestureHint message={gestureHint.message} className="left-12 right-2 top-2" />

      {/* Attribution & OpenStreetMap Link */}
      <a
        href={osmUrl}
        target="_blank"
        rel="noopener noreferrer"
        className="absolute bottom-2.5 right-2.5 z-[400] px-2 py-1 bg-stone-50/90 text-stone-700 rounded-lg text-[10px] font-bold backdrop-blur-xs flex items-center gap-1 border border-stone-200 shadow-2xs transition-colors"
        title="View on OpenStreetMap"
      >
        <span>OpenStreetMap</span>
        <ExternalLink className="w-2.5 h-2.5" />
      </a>
    </div>
  );
};
