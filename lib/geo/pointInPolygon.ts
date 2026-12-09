/**
 * Point-in-polygon primitives for PSGC administrative boundaries.
 *
 * Dependency-free on purpose: the only consumer is `lib/geo/adminBoundary.ts`, which needs
 * bbox pre-filtering as much as containment, and a runtime library would land in the client
 * bundle for one predicate. The geometry is always PSGC `Polygon` / `MultiPolygon` in
 * WGS84 lon/lat (OCHA `cod-ab-phl` ships CRS84), never antimeridian-crossing, so crossing
 * counts are evaluated in plain lon/lat with no projection.
 *
 * Ownership: pure functions over caller-owned arrays. Nothing here allocates a copy of a
 * boundary, so a cached GeoJSON document can be tested repeatedly for free.
 */

/** `[minLng, minLat, maxLng, maxLat]` — the compact form written into the PSGC manifest. */
export type BBox = [number, number, number, number];

export type Ring = number[][];

export type PolygonalGeometry =
  | { type: 'Polygon'; coordinates: Ring[] }
  | { type: 'MultiPolygon'; coordinates: Ring[][] };

export function bboxContains(box: BBox | null | undefined, lng: number, lat: number): boolean {
  if (!box || box.length !== 4) return false;
  return lng >= box[0] && lat >= box[1] && lng <= box[2] && lat <= box[3];
}

/**
 * Ray casting with the even-odd rule. A ring is closed (`first === last`) but the duplicated
 * vertex is harmless here.
 */
export function pointInRing(ring: Ring, lng: number, lat: number): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const yi = ring[i][1];
    const yj = ring[j][1];
    if (yi > lat !== yj > lat) {
      const xi = ring[i][0];
      const xj = ring[j][0];
      if (lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) {
        inside = !inside;
      }
    }
  }
  return inside;
}

/**
 * Even-odd across every ring of one polygon: the outer ring flips `inside` to true and each
 * hole flips it back, which is exactly the GeoJSON winding contract without inspecting winding.
 */
function pointInPolygonRings(rings: Ring[], lng: number, lat: number): boolean {
  let inside = false;
  for (const ring of rings) {
    if (ring.length < 4) continue;
    if (pointInRing(ring, lng, lat)) inside = !inside;
  }
  return inside;
}

/** `true` when the point falls inside any polygon of the geometry. */
export function pointInGeometry(
  geometry: PolygonalGeometry | null | undefined,
  lng: number,
  lat: number
): boolean {
  if (!geometry) return false;
  if (geometry.type === 'Polygon') {
    return pointInPolygonRings(geometry.coordinates, lng, lat);
  }
  if (geometry.type === 'MultiPolygon') {
    for (const polygon of geometry.coordinates) {
      if (pointInPolygonRings(polygon, lng, lat)) return true;
    }
  }
  return false;
}

/** Bounding box of a polygonal geometry, or `null` when it carries no usable coordinate. */
export function bboxOfGeometry(
  geometry: PolygonalGeometry | null | undefined
): BBox | null {
  if (!geometry) return null;
  let minLng = Infinity;
  let minLat = Infinity;
  let maxLng = -Infinity;
  let maxLat = -Infinity;
  let seen = false;

  const scanRing = (ring: Ring) => {
    for (const point of ring) {
      const lng = point[0];
      const lat = point[1];
      if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
      seen = true;
      if (lng < minLng) minLng = lng;
      if (lng > maxLng) maxLng = lng;
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
    }
  };

  if (geometry.type === 'Polygon') {
    for (const ring of geometry.coordinates) scanRing(ring);
  } else {
    for (const polygon of geometry.coordinates) {
      for (const ring of polygon) scanRing(ring);
    }
  }

  return seen ? [minLng, minLat, maxLng, maxLat] : null;
}
