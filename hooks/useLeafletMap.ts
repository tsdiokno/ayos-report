import type * as LeafletType from 'leaflet';
import {
  CARTO_ATTRIBUTION,
  CARTO_LIGHT_TILE_URL,
  MAP_PIN_COLORS,
  OSM_ATTRIBUTION,
  OSM_TILE_URL,
  PROTOMAPS_ATTRIBUTION,
} from '@/lib/constants';

/**
 * Adds the configured Leaflet map layer:
 * 1. Optional Protomaps vector `.pmtiles` layer when `NEXT_PUBLIC_PMTILES_URL` is configured (recommended once custom R2 domain is attached).
 * 2. Production-safe Carto raster tiles (`CARTO_LIGHT_TILE_URL`) or explicit `NEXT_PUBLIC_TILE_URL` override (with OSM fallback in local dev).
 */
export async function addConfiguredTileLayer(L: typeof LeafletType, map: LeafletType.Map) {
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
  const tileUrl =
    customTileUrl ||
    (process.env.NODE_ENV === 'production' ? CARTO_LIGHT_TILE_URL : OSM_TILE_URL);

  const isCarto = tileUrl.includes('basemaps.cartocdn.com');
  return L.tileLayer(tileUrl, {
    maxZoom: 19,
    attribution: isCarto ? CARTO_ATTRIBUTION : OSM_ATTRIBUTION,
  }).addTo(map);
}

/**
 * Preserved export alias for existing Leaflet map consumers.
 */
export const addOsmTileLayer = addConfiguredTileLayer;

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
