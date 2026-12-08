'use client';

import React, { useEffect, useRef } from 'react';
import { ExternalLink } from 'lucide-react';
import type * as LeafletType from 'leaflet';
import { DEFAULT_PH_COORDS } from '@/lib/constants';
import { addConfiguredTileLayer, createAccentPinIcon, resolveMapGesturePolicy, toMapOptions } from '@/hooks/useLeafletMap';

interface ReportPinMapProps {
  coordinates: { lat: number; lng: number };
}

export const ReportPinMap: React.FC<ReportPinMapProps> = ({
  coordinates,
}) => {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<LeafletType.Map | null>(null);

  useEffect(() => {
    let isCancelled = false;

    async function initMap() {
      if (!mapContainerRef.current) return;
      if (mapInstanceRef.current) return;

      const L = (await import('leaflet')).default;
      if (isCancelled || !mapContainerRef.current) return;

      const map = L.map(mapContainerRef.current, {
        // Read-only preview: it sits inside a scrolling report sheet, so it takes no gesture at
        // all. The OpenStreetMap link below is the way out to a full, interactive map.
        ...toMapOptions(resolveMapGesturePolicy('read-only')),
        center: [coordinates.lat, coordinates.lng],
        zoom: 16,
        zoomControl: false,
        attributionControl: false,
      });

      await addConfiguredTileLayer(L, map);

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
      if (mapInstanceRef.current) {
        mapInstanceRef.current.remove();
        mapInstanceRef.current = null;
      }
    };
  }, [coordinates.lat, coordinates.lng]);

  const safeLat = Number.isFinite(coordinates.lat)
    ? Math.max(-90, Math.min(90, coordinates.lat))
    : DEFAULT_PH_COORDS.lat;
  const safeLng = Number.isFinite(coordinates.lng)
    ? Math.max(-180, Math.min(180, coordinates.lng))
    : DEFAULT_PH_COORDS.lng;
  const osmUrl = `https://www.openstreetmap.org/?mlat=${encodeURIComponent(safeLat)}&mlon=${encodeURIComponent(safeLng)}#map=17/${encodeURIComponent(safeLat)}/${encodeURIComponent(safeLng)}`;

  return (
    <div className="w-full h-44 sm:h-52 rounded-xl overflow-hidden border border-stone-200 relative shadow-2xs bg-stone-100">
      <div ref={mapContainerRef} className="w-full h-full z-0" />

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
