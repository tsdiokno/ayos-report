'use client';

import React, { useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import type * as LeafletType from 'leaflet';
import { ArrowRight, Eye, MapPin, X } from 'lucide-react';
import { NormalizedGeoFilter, UrbanReport } from '@/lib/types';
import { CATEGORY_LABELS } from '@/lib/agencies';
import { formatFullLocationReadout } from '@/lib/reportTitle';
import { getCoordinatesForReport } from '@/lib/photoMetadata';
import {
  addConfiguredTileLayer,
  attachCooperativeGestures,
  createAccentPinIcon,
  resolveMapGesturePolicy,
  toMapOptions,
} from '@/hooks/useLeafletMap';
import { useMapGestureHint } from '@/hooks/useMapGestureHint';
import { DEFAULT_PH_COORDS } from '@/lib/constants';
import { FixedStatusPill } from './FixedStatusPill';
import { Button } from './Button';
import { MapGestureHint } from './map/MapGestureHint';

const ReportDetailsModal = dynamic(
  () => import('./ReportDetailsModal').then((m) => m.ReportDetailsModal),
  { ssr: false }
);

interface ExploreMapViewProps {
  items: { report: UrbanReport; distanceKm?: number }[];
  geoFilter: NormalizedGeoFilter | null;
  onSelectAgency?: (agencyId: string) => void;
}

export const ExploreMapView: React.FC<ExploreMapViewProps> = ({
  items,
  geoFilter,
  onSelectAgency,
}) => {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  /** Wraps the Leaflet container: the cooperative wheel gate listens here (see useLeafletMap). */
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<LeafletType.Map | null>(null);
  const clusterGroupRef = useRef<LeafletType.LayerGroup | null>(null);

  // Mirrors mapInstanceRef in state so the marker effect re-runs once the async map init completes.
  const [mapInstance, setMapInstance] = useState<LeafletType.Map | null>(null);
  const [selectedReport, setSelectedReport] = useState<UrbanReport | null>(null);
  const [detailsReport, setDetailsReport] = useState<UrbanReport | null>(null);
  // Transient cooperative-gesture guidance: the map only shows it when it blocks a page scroll.
  const gestureHint = useMapGestureHint();

  useEffect(() => {
    let isCancelled = false;
    let detachGestures: (() => void) | null = null;

    async function initMap() {
      if (!mapContainerRef.current || mapInstanceRef.current) return;

      const LModule = await import('leaflet');
      const L = LModule.default;
      // Ensure global L exists for leaflet.markercluster UMD plugin attachment
      (globalThis as unknown as { L?: typeof L }).L = L;
      await import('leaflet.markercluster');

      if (isCancelled || !mapContainerRef.current) return;

      const startCenter: [number, number] = geoFilter
        ? [geoFilter.lat, geoFilter.lng]
        : [DEFAULT_PH_COORDS.lat, DEFAULT_PH_COORDS.lng];

      const gesturePolicy = resolveMapGesturePolicy('explore');
      const map = L.map(mapContainerRef.current, {
        // Carries the shared zoom ceiling plus the cooperative gesture gates.
        ...toMapOptions(gesturePolicy),
        center: startCenter,
        zoom: geoFilter ? 13 : 11,
        zoomControl: true,
        attributionControl: true,
      });

      await addConfiguredTileLayer(L, map);
      if (isCancelled) {
        map.remove();
        return;
      }

      // An unmodified wheel and a single finger belong to the page (see
      // `attachCooperativeGestures`). Attached after the cancel check so a torn-down init never
      // leaves listeners behind on the wrapper.
      detachGestures = attachCooperativeGestures(map, {
        wrapper: wrapperRef.current,
        policy: gesturePolicy,
        onBlocked: gestureHint.onBlocked,
      });

      mapInstanceRef.current = map;
      setMapInstance(map);

      setTimeout(() => {
        if (!isCancelled && mapInstanceRef.current) {
          mapInstanceRef.current.invalidateSize();
        }
      }, 150);
    }

    void initMap();

    return () => {
      isCancelled = true;
      detachGestures?.();
      detachGestures = null;
      if (mapInstanceRef.current) {
        mapInstanceRef.current.remove();
        mapInstanceRef.current = null;
        clusterGroupRef.current = null;
      }
      setMapInstance(null);
    };
  }, [geoFilter, gestureHint.onBlocked]);

  useEffect(() => {
    if (!mapInstance) return;
    let cancelled = false;

    async function syncMarkers() {
      const map = mapInstance;
      if (!map) return;

      const L = (await import('leaflet')).default;
      (globalThis as unknown as { L?: typeof L }).L = L;
      await import('leaflet.markercluster');
      if (cancelled || !mapInstanceRef.current) return;

      if (clusterGroupRef.current) {
        map.removeLayer(clusterGroupRef.current);
        clusterGroupRef.current = null;
      }

      const LeafletWithCluster = L as unknown as typeof L & {
        markerClusterGroup: (opts?: Record<string, unknown>) => LeafletType.LayerGroup;
      };

      const clusteredGroup =
        typeof LeafletWithCluster.markerClusterGroup === 'function'
          ? LeafletWithCluster.markerClusterGroup({
              chunkedLoading: true,
              maxClusterRadius: 48,
              spiderfyOnMaxZoom: true,
              showCoverageOnHover: false,
            })
          : L.layerGroup();

      const pinIcon = createAccentPinIcon(L, 'sm');
      const bounds = L.latLngBounds([]);
      const markers: LeafletType.Marker[] = [];

      for (const { report } of items) {
        const coords = getCoordinatesForReport(report);
        const marker = L.marker([coords.lat, coords.lng], { icon: pinIcon });
        marker.on('click', () => {
          setSelectedReport(report);
        });
        markers.push(marker);
        bounds.extend([coords.lat, coords.lng]);
      }

      for (const marker of markers) {
        clusteredGroup.addLayer(marker);
      }

      // Clustering is a progressive enhancement, never a gate on the pins: attaching the
      // group is the only step that can throw, so a failure degrades to plain markers.
      let clusterGroup = clusteredGroup;
      try {
        clusterGroup.addTo(map);
      } catch (err) {
        console.warn('[map] marker clustering unavailable; showing plain pins:', err);
        clusterGroup = L.layerGroup();
        for (const marker of markers) {
          clusterGroup.addLayer(marker);
        }
        clusterGroup.addTo(map);
      }
      clusterGroupRef.current = clusterGroup;

      if (items.length > 0 && bounds.isValid() && !geoFilter) {
        map.fitBounds(bounds.pad(0.15), { maxZoom: 14, animate: false });
      }
    }

    void syncMarkers();

    return () => {
      cancelled = true;
    };
  }, [mapInstance, items, geoFilter]);

  return (
    <div
      ref={wrapperRef}
      className="relative w-full bg-stone-50 rounded-none sm:rounded-xl overflow-hidden border-y sm:border border-stone-200 shadow-2xs"
    >
      <div ref={mapContainerRef} className="w-full h-[64vh] min-h-[420px] max-h-[680px] z-0" />

      <MapGestureHint message={gestureHint.message} className="inset-x-2 top-2" />

      {selectedReport && (
        <div className="absolute bottom-3 left-3 right-3 sm:left-4 sm:right-auto sm:w-96 z-[500] bg-stone-50/95 backdrop-blur-sm border border-stone-200 rounded-xl p-3 shadow-xl flex items-start gap-3">
          {selectedReport.imageUrl ? (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img
              src={selectedReport.imageUrl}
              alt={selectedReport.displayTitle}
              className="w-16 h-16 rounded-lg object-cover shrink-0 border border-stone-200 bg-stone-100"
              referrerPolicy="no-referrer"
            />
          ) : (
            <div className="w-16 h-16 rounded-lg bg-stone-200 flex items-center justify-center shrink-0">
              <MapPin className="w-5 h-5 text-stone-500" />
            </div>
          )}

          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-[11px] font-bold text-stone-500">
                <span>#{selectedReport.id}</span>
                {selectedReport.isLikelyFixed && <FixedStatusPill tone="muted" />}
              </div>
              <Button
                variant="ghost"
                size="icon-xs"
                shape="square"
                onClick={() => setSelectedReport(null)}
                aria-label="Close pin preview"
                className="w-6 h-6 -mr-1 -mt-1 text-stone-500"
              >
                <X className="w-3.5 h-3.5" />
              </Button>
            </div>

            <div className="text-xs font-black text-stone-950 line-clamp-2 leading-snug">
              {formatFullLocationReadout(selectedReport.location)}
            </div>

            <div className="flex items-center justify-between gap-2 pt-0.5">
              <span className="text-[11px] text-stone-600 font-semibold flex items-center gap-1">
                <Eye className="w-3 h-3" />
                <span className="tabular-nums">{selectedReport.verificationsCount}</span>
                <span>·</span>
                <span>{CATEGORY_LABELS[selectedReport.category]?.label || 'Issue'}</span>
              </span>

              <Button
                variant="link"
                size="inline"
                onClick={() => setDetailsReport(selectedReport)}
                className="text-xs font-bold text-stone-950 gap-1 shrink-0"
              >
                <span>Open</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </Button>
            </div>
          </div>
        </div>
      )}

      {detailsReport && (
        <ReportDetailsModal
          isOpen={Boolean(detailsReport)}
          onClose={() => setDetailsReport(null)}
          report={detailsReport}
          rankIndex={0}
          onSelectAgency={onSelectAgency}
        />
      )}
    </div>
  );
};
