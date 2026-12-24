'use client';

import React, { useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import type * as LeafletType from 'leaflet';
import { NormalizedGeoFilter, UrbanReport } from '@/lib/types';
import { getCoordinatesForReport } from '@/lib/photoMetadata';
import {
  addConfiguredTileLayer,
  attachCooperativeGestures,
  createCurrentLocationLayer,
  resolveMapGesturePolicy,
  toMapOptions,
  type CurrentLocationLayer,
} from '@/hooks/useLeafletMap';
import { DEFAULT_PH_COORDS } from '@/lib/constants';
import { isDeviceLocationAnchor } from '@/lib/nearMeAnchor';
import { createCivicPinIcon } from './map/civicIcons';

const ReportDetailsModal = dynamic(
  () => import('./ReportDetailsModal').then((m) => m.ReportDetailsModal),
  { ssr: false }
);

interface ExploreMapViewProps {
  items: { report: UrbanReport; distanceKm?: number }[];
  geoFilter: NormalizedGeoFilter | null;
  onSelectAgency?: (agencyId: string) => void;
  /**
   * Reports the active basemap's attribution (or `null` when the map unmounts) so the
   * navigation dock overlay can render the (i) under the Locate me control.
   */
  onAttributionChange?: (attribution: string | null) => void;
}

export const ExploreMapView: React.FC<ExploreMapViewProps> = ({
  items,
  geoFilter,
  onSelectAgency,
  onAttributionChange,
}) => {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<LeafletType.Map | null>(null);
  const clusterGroupRef = useRef<LeafletType.LayerGroup | null>(null);
  const currentLocationLayerRef = useRef<CurrentLocationLayer | null>(null);

  // Mirrors mapInstanceRef in state so the marker effect re-runs once the async map init completes.
  const [mapInstance, setMapInstance] = useState<LeafletType.Map | null>(null);
  const [detailsReport, setDetailsReport] = useState<UrbanReport | null>(null);
  // Latest attribution callback for the init effect, without re-running it on every render.
  const onAttributionChangeRef = useRef(onAttributionChange);
  useEffect(() => {
    onAttributionChangeRef.current = onAttributionChange;
  }, [onAttributionChange]);

  // A geo filter's presence (not its identity) decides whether the map instance exists: an anchor
  // move within the same filter recenters the live map below instead of tearing it down and
  // refetching every tile on each fresh fix.
  const hasGeoFilter = geoFilter !== null;
  const anchorLat = geoFilter?.lat;
  const anchorLng = geoFilter?.lng;
  const anchorCapturedAt = geoFilter?.capturedAt;
  const anchorAccuracyMeters = geoFilter?.accuracyMeters;
  const isDeviceAnchor = isDeviceLocationAnchor(geoFilter);

  // Latest filter for the init effect to read once per map creation, without re-running on every
  // anchor move.
  const geoFilterRef = useRef(geoFilter);
  useEffect(() => {
    geoFilterRef.current = geoFilter;
  }, [geoFilter]);

  useEffect(() => {
    let isCancelled = false;
    let detachGestures: (() => void) | null = null;

    async function initMap() {
      if (!mapContainerRef.current || mapInstanceRef.current) return;

      const LModule = await import('leaflet');
      const L = LModule.default;

      if (isCancelled || !mapContainerRef.current) return;

      const initialGeo = geoFilterRef.current;
      const startCenter: [number, number] = initialGeo
        ? [initialGeo.lat, initialGeo.lng]
        : [DEFAULT_PH_COORDS.lat, DEFAULT_PH_COORDS.lng];

      const gesturePolicy = resolveMapGesturePolicy('explore');
      const map = L.map(mapContainerRef.current, {
        // Carries the shared zoom ceiling plus the full-viewport gesture policy.
        ...toMapOptions(gesturePolicy),
        center: startCenter,
        zoom: initialGeo ? 13 : 11,
        // The explore map carries no +/- zoom buttons: pinch, double-click and wheel zoom are
        // the whole control surface, and `false` also suppresses Leaflet's default pair.
        zoomControl: false,
        attributionControl: false,
      });

      const { attribution: activeAttribution } = await addConfiguredTileLayer(L, map);
      if (isCancelled) {
        map.remove();
        return;
      }
      onAttributionChangeRef.current?.(activeAttribution);

      // The full-viewport explore surface owns its gestures, so this seam resolves to a no-op;
      // it stays wired so every map is created through the same path.
      detachGestures = attachCooperativeGestures(map, {
        wrapper: wrapperRef.current,
        policy: gesturePolicy,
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
        currentLocationLayerRef.current = null;
      }
      setMapInstance(null);
      onAttributionChangeRef.current?.(null);
    };
  }, [hasGeoFilter]);

  // Center on the anchor whenever it moves or is freshly retrieved. `anchorCapturedAt` is in the
  // dependency list on purpose: a fresh fix at the same coordinates must still recenter after the
  // citizen panned away (tapping "Locate me" returns the map to them).
  useEffect(() => {
    if (!mapInstance || !hasGeoFilter || anchorLat === undefined || anchorLng === undefined) return;
    mapInstance.setView([anchorLat, anchorLng], Math.max(mapInstance.getZoom(), 13), {
      animate: false,
    });
  }, [mapInstance, hasGeoFilter, anchorLat, anchorLng, anchorCapturedAt]);

  // The device's own position, shown whenever the anchor is a device fix (the live Near Me fix or
  // its restored cache, never a hand-dropped pin). It keeps its own layer so clustering never
  // swallows it, and updates in place as fresh fixes arrive.
  useEffect(() => {
    if (!mapInstance) return;
    const existing = currentLocationLayerRef.current;

    if (!isDeviceAnchor || anchorLat === undefined || anchorLng === undefined) {
      if (existing) {
        mapInstance.removeLayer(existing.layer);
        currentLocationLayerRef.current = null;
      }
      return;
    }

    const point = { lat: anchorLat, lng: anchorLng, accuracyMeters: anchorAccuracyMeters };
    if (existing) {
      existing.update(point);
      return;
    }

    let cancelled = false;
    void import('leaflet').then((LModule) => {
      if (cancelled || mapInstanceRef.current !== mapInstance) return;
      const created = createCurrentLocationLayer(LModule.default, mapInstance, point);
      created.layer.addTo(mapInstance);
      currentLocationLayerRef.current = created;
    });

    return () => {
      cancelled = true;
    };
  }, [mapInstance, isDeviceAnchor, anchorLat, anchorLng, anchorAccuracyMeters]);

  useEffect(() => {
    if (!mapInstance) return;
    let cancelled = false;

    async function syncMarkers() {
      const map = mapInstance;
      if (!map) return;

      const L = (await import('leaflet')).default;
      const { MarkerClusterGroup } = await import('leaflet.markercluster');
      // The map can be torn down while the imports resolve (a filter appearance or clear recreates
      // it, and an unmount removes it). `map.remove()` empties Leaflet's panes, so adding a layer
      // to that stale map throws inside Leaflet — the map must still be the live instance.
      if (cancelled || mapInstanceRef.current !== map) return;

      if (clusterGroupRef.current) {
        map.removeLayer(clusterGroupRef.current);
        clusterGroupRef.current = null;
      }

      // leaflet.markercluster 2.0 ships types generated against Leaflet 2's three-parameter
      // `FeatureGroup<M, P, E>`, which does not resolve against @types/leaflet 1.9's
      // `FeatureGroup<P>`; the runtime group is a Leaflet 1.9 layer, so it is typed through
      // the Leaflet 1.9 surface this file already uses.
      const clusteredGroup = new MarkerClusterGroup({
        chunkedLoading: true,
        maxClusterRadius: 48,
        spiderfyOnMaxZoom: true,
        showCoverageOnHover: false,
      }) as unknown as LeafletType.LayerGroup;

      const bounds = L.latLngBounds([]);
      const markers: LeafletType.Marker[] = [];

      for (const { report } of items) {
        const coords = getCoordinatesForReport(report);
        // One civic pin per report: the category icon inside the teardrop shell, with the
        // status accent carried on `--icon-accent` (cached per `category|status`).
        const marker = L.marker([coords.lat, coords.lng], { icon: createCivicPinIcon(L, report) });
        // A pin tap opens the details modal directly (no floating preview card in between).
        marker.on('click', () => {
          setDetailsReport(report);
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
        // A map that died during the await is not a clustering failure: skip instead of
        // falling back onto a map whose panes are gone.
        if (mapInstanceRef.current !== map) return;
        console.warn('[map] marker clustering unavailable; showing plain pins:', err);
        clusterGroup = L.layerGroup();
        for (const marker of markers) {
          clusterGroup.addLayer(marker);
        }
        clusterGroup.addTo(map);
      }
      clusterGroupRef.current = clusterGroup;

      if (items.length > 0 && bounds.isValid() && !hasGeoFilter) {
        map.fitBounds(bounds.pad(0.15), { maxZoom: 14, animate: false });
      }
    }

    void syncMarkers();

    return () => {
      cancelled = true;
    };
  }, [mapInstance, items, hasGeoFilter]);

  return (
    // `-z-10` inside the page's map-view stacking context keeps the map behind the filter bar,
    // tips and banners while still painting above the app background.
    <div ref={wrapperRef} className="fixed inset-0 -z-10 pointer-events-auto">
      <div ref={mapContainerRef} className="w-full h-full z-0" />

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
