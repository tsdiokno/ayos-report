/**
 * Coordinate-based exploration filtering over the PSGC boundary assets.
 *
 * Why this exists: a report's stored location readout (`location.city`, `location.barangay`,
 * `location.region`, …) can be mislabeled — an OSM-derived district name, a legacy city label,
 * a citizen correction. The authoritative unit for a pin is the PSGC polygon that contains its
 * coordinates (`lib/geo/adminBoundary.ts`), so the area filters decide membership from the
 * report's stored coordinates and the same committed boundaries the pin resolver reads, not
 * from the readout string.
 *
 * Cost model: one document per selection, not one resolution per report. The smallest active
 * cascade tier decides which polygons are loaded — `adm4/<cityCode>.json` for a barangay
 * selection, `adm3/<region>.json` filtered by LGU code(s) for city / province / region — and
 * every read goes through `fetchPsgcDocument`'s bounded, session-cached reader. Each candidate
 * feature's bbox is computed once at matcher build time, so a point test is a bbox reject plus a
 * point-in-polygon only for the few candidate LGUs whose box contains it.
 *
 * Failure mode: every selector resolves; a plan or document that cannot be built answers `null`
 * and the caller keeps the stored-readout matching, so a missing asset never drops every report.
 */
import { PSGC_ASSET_BASE_PATH } from '@/lib/constants';
import {
  fetchPsgcDocument,
  type PsgcFeature,
  type PsgcFeatureCollection,
} from '@/lib/geo/adminBoundary';
import {
  bboxContains,
  bboxOfGeometry,
  pointInGeometry,
  type BBox,
  type PolygonalGeometry,
} from '@/lib/geo/pointInPolygon';
import {
  getCatalogCity,
  getCatalogRegion,
  listCitiesForProvince,
  normalizePlaceName,
  type PsgcCatalog,
} from '@/lib/geo/psgcCatalog';

export interface AreaBoundarySelection {
  selectedRegion: string;
  selectedProvince: string;
  selectedCity: string;
  selectedBarangay: string;
}

export interface AreaBoundaryFilterPlan {
  /** Identity of the selection; a loaded matcher is only valid for its own key. */
  key: string;
  /** The region's adm3 document (city/municipality polygons), or `null` for a barangay selection. */
  adm3Url: string | null;
  /** Restrict the adm3 document to these LGU codes; `null` = every LGU in the region. */
  adm3Codes: string[] | null;
  /** The selected LGU's adm4 document (barangay polygons), or `null` for city/province/region. */
  adm4Url: string | null;
  /** Normalized barangay name to match inside `adm4Url`; `null` when no barangay is selected. */
  barangayName: string | null;
}

export interface AreaBoundaryMatcher {
  key: string;
  /** `true` when the point falls inside the selected administrative area's polygon(s). */
  matches(lat: number, lng: number): boolean;
}

export function areaBoundarySelectionKey(selection: AreaBoundarySelection): string {
  return [
    selection.selectedRegion,
    selection.selectedProvince,
    selection.selectedCity,
    selection.selectedBarangay,
  ].join('|');
}

/**
 * Resolves the smallest active cascade tier (barangay → city → province → region) into the one
 * boundary document and feature filter that answer "is this point inside the selected area?".
 * Returns `null` for a selection the catalog cannot place (or none at all), which keeps the
 * stored-readout fallback instead of inventing a boundary.
 */
export function planAreaBoundaryFilter(
  selection: AreaBoundarySelection,
  catalog: PsgcCatalog | null
): AreaBoundaryFilterPlan | null {
  if (!catalog) return null;
  const { selectedRegion, selectedProvince, selectedCity, selectedBarangay } = selection;
  const key = areaBoundarySelectionKey(selection);

  // The cascade always pairs a barangay with its parent city; a legacy/inconsistent preset
  // without one cannot name an adm4 document, so it falls back to the stored readout.
  if (selectedBarangay !== 'all') {
    if (selectedCity === 'all') return null;
    const city = getCatalogCity(catalog, selectedCity);
    const barangayName = normalizePlaceName(selectedBarangay);
    if (!city || !barangayName) return null;
    return {
      key,
      adm3Url: null,
      adm3Codes: null,
      adm4Url: `${PSGC_ASSET_BASE_PATH}/adm4/${encodeURIComponent(city.code)}.json`,
      barangayName,
    };
  }

  if (selectedCity !== 'all') {
    const city = getCatalogCity(catalog, selectedCity);
    if (!city) return null;
    return {
      key,
      adm3Url: `${PSGC_ASSET_BASE_PATH}/adm3/${encodeURIComponent(city.regionId)}.json`,
      adm3Codes: [city.code],
      adm4Url: null,
      barangayName: null,
    };
  }

  if (selectedProvince !== 'all') {
    const cities = listCitiesForProvince(catalog, selectedProvince);
    const regionId = cities[0]?.regionId;
    if (!regionId) return null;
    return {
      key,
      adm3Url: `${PSGC_ASSET_BASE_PATH}/adm3/${encodeURIComponent(regionId)}.json`,
      adm3Codes: cities.map((city) => city.code),
      adm4Url: null,
      barangayName: null,
    };
  }

  if (selectedRegion !== 'all') {
    if (!getCatalogRegion(catalog, selectedRegion)) return null;
    return {
      key,
      adm3Url: `${PSGC_ASSET_BASE_PATH}/adm3/${encodeURIComponent(selectedRegion)}.json`,
      adm3Codes: null,
      adm4Url: null,
      barangayName: null,
    };
  }

  return null;
}

interface BoundedCandidate {
  bbox: BBox;
  geometry: PolygonalGeometry;
}

/** Keeps only the accepted features that carry a testable geometry, with a precomputed bbox. */
function buildCandidates(
  collection: PsgcFeatureCollection | null,
  accept: (feature: PsgcFeature) => boolean
): BoundedCandidate[] {
  if (!collection?.features) return [];
  const candidates: BoundedCandidate[] = [];
  for (const feature of collection.features) {
    if (!feature?.geometry || !accept(feature)) continue;
    const bbox = bboxOfGeometry(feature.geometry);
    if (!bbox) continue;
    candidates.push({ bbox, geometry: feature.geometry });
  }
  return candidates;
}

/**
 * Loads the plan's boundary document(s) through the shared bounded/cached PSGC reader and
 * returns the point-in-area predicate. Resolves `null` when the plan cannot be built or the
 * document/features are unavailable — the caller then falls back to the stored readout.
 */
export async function loadAreaBoundaryMatcher(
  selection: AreaBoundarySelection,
  catalog: PsgcCatalog | null,
  callerSignal?: AbortSignal
): Promise<AreaBoundaryMatcher | null> {
  const plan = planAreaBoundaryFilter(selection, catalog);
  if (!plan) return null;

  let candidates: BoundedCandidate[];
  if (plan.adm4Url) {
    const collection = await fetchPsgcDocument<PsgcFeatureCollection>(plan.adm4Url, callerSignal);
    const wanted = plan.barangayName;
    candidates = buildCandidates(
      collection,
      (feature) => Boolean(wanted) && normalizePlaceName(feature.properties?.name) === wanted
    );
  } else if (plan.adm3Url) {
    const collection = await fetchPsgcDocument<PsgcFeatureCollection>(plan.adm3Url, callerSignal);
    const codes = plan.adm3Codes ? new Set(plan.adm3Codes) : null;
    candidates = buildCandidates(collection, (feature) => {
      const code = feature.properties?.code;
      if (!code) return false;
      return codes === null || codes.has(String(code));
    });
  } else {
    return null;
  }

  if (candidates.length === 0) return null;

  return {
    key: plan.key,
    matches(lat: number, lng: number): boolean {
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
      for (const candidate of candidates) {
        if (!bboxContains(candidate.bbox, lng, lat)) continue;
        if (pointInGeometry(candidate.geometry, lng, lat)) return true;
      }
      return false;
    },
  };
}
