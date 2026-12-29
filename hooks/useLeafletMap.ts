import type * as LeafletType from 'leaflet';
import {
  CARTO_ATTRIBUTION,
  CARTO_VECTOR_STYLE_URL,
  CURRENT_LOCATION_HALO_FALLBACK_METERS,
  CURRENT_LOCATION_HALO_MAX_METERS,
  CURRENT_LOCATION_HALO_MIN_METERS,
  CURRENT_LOCATION_PANE_Z_INDEX,
  MAP_GESTURE_TOUCH_PAN_TOLERANCE_PX,
  MAP_MAX_ZOOM,
  MAP_PIN_COLORS,
  OSM_ATTRIBUTION,
  OSM_TILE_URL,
  PROTOMAPS_ATTRIBUTION,
} from '@/lib/constants';
import { detectClientPlatform } from '@/lib/installPlatform';

/**
 * The configured basemap and the attribution that legally belongs with it. Handed over as one
 * value so map chrome renders the active provider's credits without re-deciding the priority
 * order: the Carto vector basemap is a MapLibre `L.Layer` and registers no `getAttribution()` for
 * Leaflet's own attribution control, so Leaflet cannot answer this question.
 */
export interface ConfiguredTileLayer {
  /** The layer, already added to the map. */
  layer: LeafletType.Layer;
  /** The attribution text for whichever basemap won. */
  attribution: string;
}

/**
 * True when a tile URL template genuinely targets Carto's basemap CDN. Leaflet expands `{s}`
 * into a subdomain label, which is not a parsable host, so the placeholder is swapped for a
 * synthetic label before parsing; the hostname is then compared exactly (or as a true
 * subdomain), never by substring, so `evil-basemaps.cartocdn.com.example` is not mistaken for Carto.
 */
function isCartoBasemapUrl(rawUrl: string): boolean {
  try {
    const candidate = rawUrl.startsWith('//') ? `https:${rawUrl}` : rawUrl;
    const { hostname } = new URL(candidate.replace(/\{s\}/gi, 'a'));
    return hostname === 'basemaps.cartocdn.com' || hostname.endsWith('.basemaps.cartocdn.com');
  } catch {
    return false;
  }
}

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
): Promise<ConfiguredTileLayer> {
  const pmtilesUrl = (process.env.NEXT_PUBLIC_PMTILES_URL || '').trim();
  if (pmtilesUrl) {
    try {
      const protomaps = await import('protomaps-leaflet');
      const layer = protomaps
        .leafletLayer({
          url: pmtilesUrl,
          flavor: 'light',
          attribution: PROTOMAPS_ATTRIBUTION,
        })
        .addTo(map);
      return { layer, attribution: PROTOMAPS_ATTRIBUTION };
    } catch (err) {
      console.warn('PMTiles layer failed to initialize, falling back to raster tiles:', err);
    }
  }

  const customTileUrl = (process.env.NEXT_PUBLIC_TILE_URL || '').trim();
  if (customTileUrl) {
    const isCarto = isCartoBasemapUrl(customTileUrl);
    const attribution = isCarto ? CARTO_ATTRIBUTION : OSM_ATTRIBUTION;
    const layer = L.tileLayer(customTileUrl, {
      maxZoom: MAP_MAX_ZOOM,
      attribution,
    }).addTo(map);
    return { layer, attribution };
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
      const layer = maplibreGL({ style: CARTO_VECTOR_STYLE_URL }).addTo(map);
      return { layer, attribution: CARTO_ATTRIBUTION };
    } catch (err) {
      console.warn('Carto vector basemap failed to initialize, falling back to OSM raster tiles:', err);
    }
  } else if (process.env.NODE_ENV === 'production') {
    console.warn(
      'NEXT_PUBLIC_CARTO_API_KEY is empty at build time; falling back to OSM raster tiles. Set the key and rebuild.'
    );
  }

  const layer = L.tileLayer(OSM_TILE_URL, {
    maxZoom: MAP_MAX_ZOOM,
    attribution: OSM_ATTRIBUTION,
  }).addTo(map);
  return { layer, attribution: OSM_ATTRIBUTION };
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

/** Applies an alpha to a `#rgb` / `#rrggbb` hex colour so the accent has one home. */
function hexToRgba(hex: string, alpha: number): string {
  const normalized = hex.replace('#', '');
  const expanded =
    normalized.length === 3
      ? normalized
          .split('')
          .map((char) => char + char)
          .join('')
      : normalized;
  const value = Number.parseInt(expanded, 16);
  const red = (value >> 16) & 255;
  const green = (value >> 8) & 255;
  const blue = value & 255;
  return `rgba(${red}, ${green}, ${blue}, ${alpha})`;
}

/** A device-reported position: coordinates plus the horizontal accuracy the platform broadcast. */
export interface CurrentLocationPoint {
  lat: number;
  lng: number;
  /** `Position.coords.accuracy`: halo radius in metres. Absent → the bounded fallback. */
  accuracyMeters?: number;
}

/**
 * The current-location marker every map surface shares: an app-orange dot with a theme-surface
 * outline and soft shadow (styled in `app/globals.css`) over a translucent app-orange halo sized
 * from the device's broadcasted accuracy. Both layers live in their own pane above the report
 * pins (see `CURRENT_LOCATION_PANE_Z_INDEX`), so no pin or cluster can cover the device dot. The
 * returned handle keeps both layers alive so a fresh fix moves them in place instead of rebuilding
 * the marker.
 */
export interface CurrentLocationLayer {
  /** Add this group to the map, and remove it when the location no longer applies. */
  layer: LeafletType.LayerGroup;
  /** Moves the pin and resizes the halo in place. */
  update(point: CurrentLocationPoint): void;
}

const CURRENT_LOCATION_PIN_PX = 16;
const CURRENT_LOCATION_PANE_NAME = 'current-location';

/**
 * The pane the device marker and its halo are drawn in: created once per map above the report-pin
 * pane (600) and the tooltip pane (650), below popups (700), so pins passing over the citizen never
 * hide where they are. Leaflet's own panes are created at map init, this one on first use.
 */
function resolveCurrentLocationPane(map: LeafletType.Map): string {
  const pane =
    map.getPane(CURRENT_LOCATION_PANE_NAME) ?? map.createPane(CURRENT_LOCATION_PANE_NAME);
  pane.style.zIndex = String(CURRENT_LOCATION_PANE_Z_INDEX);
  return CURRENT_LOCATION_PANE_NAME;
}

/** Clamps the broadcasted accuracy into the halo bounds; a missing reading gets the fallback. */
function resolveCurrentLocationHaloMeters(accuracyMeters?: number): number {
  if (
    typeof accuracyMeters !== 'number' ||
    !Number.isFinite(accuracyMeters) ||
    accuracyMeters <= 0
  ) {
    return CURRENT_LOCATION_HALO_FALLBACK_METERS;
  }
  return Math.min(
    CURRENT_LOCATION_HALO_MAX_METERS,
    Math.max(CURRENT_LOCATION_HALO_MIN_METERS, accuracyMeters)
  );
}

export function createCurrentLocationLayer(
  L: typeof LeafletType,
  map: LeafletType.Map,
  point: CurrentLocationPoint
): CurrentLocationLayer {
  const group = L.layerGroup();
  const latLng: LeafletType.LatLngExpression = [point.lat, point.lng];
  const pane = resolveCurrentLocationPane(map);

  const halo = L.circle(latLng, {
    radius: resolveCurrentLocationHaloMeters(point.accuracyMeters),
    stroke: true,
    color: hexToRgba(MAP_PIN_COLORS.accent, 0.32),
    weight: 1,
    fillColor: MAP_PIN_COLORS.accent,
    fillOpacity: 0.16,
    pane,
    interactive: false,
  });

  const marker = L.marker(latLng, {
    icon: L.divIcon({
      className: 'current-location-pin-icon',
      html: '<span class="current-location-pin"></span>',
      iconSize: [CURRENT_LOCATION_PIN_PX, CURRENT_LOCATION_PIN_PX],
      iconAnchor: [CURRENT_LOCATION_PIN_PX / 2, CURRENT_LOCATION_PIN_PX / 2],
    }),
    pane,
    interactive: false,
    keyboard: false,
  });

  group.addLayer(halo);
  group.addLayer(marker);

  return {
    layer: group,
    update(next) {
      const nextLatLng: LeafletType.LatLngExpression = [next.lat, next.lng];
      halo.setLatLng(nextLatLng);
      halo.setRadius(resolveCurrentLocationHaloMeters(next.accuracyMeters));
      marker.setLatLng(nextLatLng);
    },
  };
}

/**
 * Gesture handling for every Leaflet map in the app.
 *
 * The default explore map (`explore`) is full-viewport behind the header/filter/dock chrome, so
 * it owns its gestures outright: standard wheel, drag, pinch and double-click zoom, and
 * `attachCooperativeGestures` is a no-op for it. Every other surface gates the gestures that
 * steal page scroll: a bare wheel and a single-finger touch. Mouse drag never competes with
 * scrolling, so it stays on; a coarse-pointer map pans with two fingers instead, because
 * Leaflet's `TouchZoom` handler pans from the pinch midpoint as well as scaling. `ReportPinMap`
 * is the `read-only` surface: a small preview inside a scrolling sheet must never swallow the
 * sheet's scroll.
 *
 * The wheel gate is a capture-phase listener on the element that *wraps* the Leaflet container.
 * Leaflet binds `wheel` to the container itself, so stopping propagation one level up means an
 * unmodified wheel never reaches the map and the browser keeps its native page scroll. Leaflet's
 * own listener is non-passive, so a ⌘/Ctrl wheel (and a trackpad pinch, which the browser reports
 * as `wheel` + `ctrlKey`) still zooms and is `preventDefault`ed there. Never attach the guard to
 * an element that is not a live DOM ancestor of the container, and never portal the map away
 * from it.
 */
export type MapGestureSurface = 'explore' | 'pin-picker' | 'read-only';

export type MapGestureBlockedReason = 'wheel' | 'touch-pan';

export interface MapGesturePolicy {
  surface: MapGestureSurface;
  /** Mouse drag-to-pan. Off on a coarse pointer, where one finger belongs to the page. */
  dragPan: boolean;
  /** Two-finger pan + pinch. The coarse-pointer substitute for dragPan. */
  touchZoom: boolean;
  /**
   * `on` is standard wheel zoom (the full-viewport explore map); `modifier` keeps
   * `scrollWheelZoom` on but requires ⌘/Ctrl for the wheel to reach the map; `off` disables it.
   */
  wheelZoom: 'off' | 'modifier' | 'on';
  doubleClickZoom: boolean;
  boxZoom: false;
  keyboard: boolean;
}

// Copy lives here, not in the components, so every map surface words the guard the same way.
const MAP_GESTURE_TOUCH_PAN_HINT = 'Use two fingers to move the map';
const MAP_GESTURE_WHEEL_HINT = 'Use Ctrl + scroll to zoom the map';
const MAP_GESTURE_WHEEL_HINT_MAC = 'Use ⌘ + scroll to zoom the map';

/** True when the primary input is a finger. A touchscreen laptop keeps its mouse/trackpad answer. */
function readCoarsePointer(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(pointer: coarse)').matches;
}

export function resolveMapGesturePolicy(
  surface: MapGestureSurface,
  coarsePointer: boolean = readCoarsePointer()
): MapGesturePolicy {
  if (surface === 'explore') {
    // Full-viewport default map: nothing legitimately scrolls behind it, so it gets standard
    // gestures on every input and `attachCooperativeGestures` resolves to a no-op.
    return {
      surface,
      dragPan: true,
      touchZoom: true,
      wheelZoom: 'on',
      doubleClickZoom: true,
      boxZoom: false,
      keyboard: true,
    };
  }

  if (surface === 'read-only') {
    return {
      surface,
      dragPan: false,
      touchZoom: false,
      wheelZoom: 'off',
      doubleClickZoom: false,
      boxZoom: false,
      keyboard: false,
    };
  }

  return {
    surface,
    dragPan: !coarsePointer,
    touchZoom: true,
    wheelZoom: 'modifier',
    doubleClickZoom: !coarsePointer,
    boxZoom: false,
    keyboard: true,
  };
}

/**
 * Map options from a policy. Every map is created through this so the zoom ceiling and the
 * gesture gates cannot drift between the three surfaces.
 */
export function toMapOptions(policy: MapGesturePolicy): LeafletType.MapOptions {
  return {
    // Explicit, not derived from the basemap: `MarkerClusterGroup.onAdd` throws
    // "Map has no maxZoom specified" when `getMaxZoom()` is not finite, and that value only
    // comes from an explicit map option or from a zoom-bounded *layer*: the Carto vector
    // basemap (a MapLibre GL `L.Layer`) registers no zoom-bounded layer, so without this
    // every report pin would fail to render on the hosted deployment.
    maxZoom: MAP_MAX_ZOOM,
    dragging: policy.dragPan,
    touchZoom: policy.touchZoom,
    scrollWheelZoom: policy.wheelZoom !== 'off',
    doubleClickZoom: policy.doubleClickZoom,
    boxZoom: policy.boxZoom,
    keyboard: policy.keyboard,
  };
}

export interface CooperativeGestureOptions {
  /** Element wrapping the Leaflet container. Falls back to the container's parent. */
  wrapper?: HTMLElement | null;
  policy: MapGesturePolicy;
  /** Called once per blocked gesture so the surface can show `resolveMapGestureHint`. */
  onBlocked?: (reason: MapGestureBlockedReason) => void;
}

/**
 * Gates the scroll-stealing gestures and reports each blocked attempt. Returns the detach
 * function the caller must run when it removes the map.
 */
export function attachCooperativeGestures(
  map: LeafletType.Map,
  { wrapper, policy, onBlocked }: CooperativeGestureOptions
): () => void {
  const gatesWheel = policy.wheelZoom === 'modifier';
  const gatesTouchPan = !policy.dragPan && policy.touchZoom;
  if (!gatesWheel && !gatesTouchPan) return () => {};

  const host = wrapper ?? map.getContainer().parentElement;
  if (!host) return () => {};

  let touchStart: { x: number; y: number } | null = null;
  let reportedTouchPan = false;

  const handleWheel = (event: WheelEvent) => {
    if (!gatesWheel) return;
    // ⌘/Ctrl wheel and trackpad pinch belong to the map: Leaflet zooms and preventDefaults.
    if (event.ctrlKey || event.metaKey) return;
    // The page keeps its native scroll because the event never reaches the Leaflet container.
    event.stopPropagation();
    onBlocked?.('wheel');
  };

  const handleTouchStart = (event: TouchEvent) => {
    if (!gatesTouchPan) return;
    reportedTouchPan = false;
    touchStart =
      event.touches.length === 1
        ? { x: event.touches[0].clientX, y: event.touches[0].clientY }
        : null;
  };

  const handleTouchMove = (event: TouchEvent) => {
    if (!gatesTouchPan || reportedTouchPan || !touchStart) return;
    if (event.touches.length !== 1) {
      // A second finger took over: that is the two-finger pan/pinch, not a blocked page scroll.
      touchStart = null;
      return;
    }
    const dx = Math.abs(event.touches[0].clientX - touchStart.x);
    const dy = Math.abs(event.touches[0].clientY - touchStart.y);
    if (Math.max(dx, dy) < MAP_GESTURE_TOUCH_PAN_TOLERANCE_PX) return;
    reportedTouchPan = true;
    onBlocked?.('touch-pan');
  };

  const handleTouchEnd = () => {
    touchStart = null;
  };

  // Passive: the guard never preventDefaults, it only decides whether the map sees the event.
  const listenerOptions: AddEventListenerOptions = { capture: true, passive: true };
  host.addEventListener('wheel', handleWheel, listenerOptions);
  host.addEventListener('touchstart', handleTouchStart, listenerOptions);
  host.addEventListener('touchmove', handleTouchMove, listenerOptions);
  host.addEventListener('touchend', handleTouchEnd, listenerOptions);
  host.addEventListener('touchcancel', handleTouchEnd, listenerOptions);

  let detached = false;
  return () => {
    if (detached) return;
    detached = true;
    host.removeEventListener('wheel', handleWheel, listenerOptions);
    host.removeEventListener('touchstart', handleTouchStart, listenerOptions);
    host.removeEventListener('touchmove', handleTouchMove, listenerOptions);
    host.removeEventListener('touchend', handleTouchEnd, listenerOptions);
    host.removeEventListener('touchcancel', handleTouchEnd, listenerOptions);
    touchStart = null;
  };
}

/** The single source of the cooperative-gesture copy shown by `MapGestureHint`. */
export function resolveMapGestureHint(reason: MapGestureBlockedReason): string {
  if (reason === 'touch-pan') return MAP_GESTURE_TOUCH_PAN_HINT;
  return detectClientPlatform().os === 'macos'
    ? MAP_GESTURE_WHEEL_HINT_MAC
    : MAP_GESTURE_WHEEL_HINT;
}

