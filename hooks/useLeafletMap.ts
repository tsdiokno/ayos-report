import type * as LeafletType from 'leaflet';
import {
  CARTO_ATTRIBUTION,
  CARTO_VECTOR_STYLE_URL,
  MAP_MAX_ZOOM,
  MAP_PIN_COLORS,
  OSM_ATTRIBUTION,
  OSM_TILE_URL,
  PROTOMAPS_ATTRIBUTION,
} from '@/lib/constants';

/**
 * Adds the configured Leaflet map layer, in priority order:
 * 1. Optional Protomaps vector `.pmtiles` layer when `NEXT_PUBLIC_PMTILES_URL` is configured.
 * 2. Explicit raster `NEXT_PUBLIC_TILE_URL` override.
 * 3. Carto vector basemap (MapLibre GL style, keyed by `NEXT_PUBLIC_CARTO_API_KEY`) rendered through `@maplibre/maplibre-gl-leaflet`.
 * 4. OSM raster tiles when no key is configured (warned in production).
 */
export async function addConfiguredTileLayer(
  L: typeof LeafletType,
  map: LeafletType.Map
): Promise<LeafletType.Layer> {
  const pmtilesUrl = (process.env.NEXT_PUBLIC_PMTILES_URL || '').trim();
  if (pmtilesUrl) {
    try {
      const protomaps = await import('protomaps-leaflet');
      return protomaps
        .leafletLayer({
          url: pmtilesUrl,
          flavor: 'light',
          attribution: PROTOMAPS_ATTRIBUTION,
        })
        .addTo(map);
    } catch (err) {
      console.warn('PMTiles layer failed to initialize, falling back to raster tiles:', err);
    }
  }

  const customTileUrl = (process.env.NEXT_PUBLIC_TILE_URL || '').trim();
  if (customTileUrl) {
    const isCarto = customTileUrl.includes('basemaps.cartocdn.com');
    return L.tileLayer(customTileUrl, {
      maxZoom: MAP_MAX_ZOOM,
      attribution: isCarto ? CARTO_ATTRIBUTION : OSM_ATTRIBUTION,
    }).addTo(map);
  }

  if (CARTO_VECTOR_STYLE_URL) {
    try {
      const [maplibregl, { maplibreGL }] = await Promise.all([
        import('maplibre-gl'),
        import('@maplibre/maplibre-gl-leaflet'),
      ]);
      if (!maplibregl.getWorkerUrl()) {
        maplibregl.setWorkerUrl('/maplibre-gl-worker.mjs');
      }
      return maplibreGL({ style: CARTO_VECTOR_STYLE_URL }).addTo(map);
    } catch (err) {
      console.warn('Carto vector basemap failed to initialize, falling back to OSM raster tiles:', err);
    }
  } else if (process.env.NODE_ENV === 'production') {
    console.warn(
      'NEXT_PUBLIC_CARTO_API_KEY is empty at build time; falling back to OSM raster tiles. Set the key and rebuild.'
    );
  }

  return L.tileLayer(OSM_TILE_URL, {
    maxZoom: MAP_MAX_ZOOM,
    attribution: OSM_ATTRIBUTION,
  }).addTo(map);
}

export function createAccentPinIcon(L: typeof LeafletType, size: 'sm' | 'md' = 'md') {
  const outerPx = size === 'sm' ? 34 : 36;
  const pinPx = size === 'sm' ? 30 : 32;
  const dotPx = size === 'sm' ? 9 : 10;
  const anchorX = Math.round(outerPx / 2);
  const anchorY = outerPx - 2;

  return L.divIcon({
    className: 'custom-leaflet-pin',
    html: `
      <div style="position: relative; width: ${outerPx}px; height: ${outerPx}px; display: flex; align-items: center; justify-content: center;">
        <div style="
          width: ${pinPx}px;
          height: ${pinPx}px;
          background-color: ${MAP_PIN_COLORS.accent};
          border: 3px solid ${MAP_PIN_COLORS.neutralLight};
          border-radius: 50% 50% 50% 0;
          transform: rotate(-45deg);
          box-shadow: 0 4px 10px ${MAP_PIN_COLORS.neutralShadow};
          display: flex;
          align-items: center;
          justify-content: center;
        ">
          <div style="
            width: ${dotPx}px;
            height: ${dotPx}px;
            background-color: ${MAP_PIN_COLORS.neutralLight};
            border-radius: 50%;
            transform: rotate(45deg);
          "></div>
        </div>
      </div>
    `,
    iconSize: [outerPx, outerPx],
    iconAnchor: [anchorX, anchorY],
  });
}
