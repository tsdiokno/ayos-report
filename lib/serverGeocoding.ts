import { getCityByName } from './phLocations';
import { formatCoordPair, isWithinPhilippines } from './phBounds';
import { CITY_COORDINATE_ANCHORS, getDistanceKm } from './photoLocationData';
import type { GeocodedAddress } from './photoMetadata';
import type { ReverseGeocodeRoadClass } from './types';

const NOMINATIM_TIMEOUT_MS = 2800;
const GEOCODE_CACHE_MAX_ENTRIES = 500;
const GEOCODE_CACHE_TTL_MS = 15 * 60_000;

const serverGeocodeCache = new Map<
  string,
  { address: GeocodedAddress; expiresAt: number }
>();

const OSM_HIGHWAY_NATIONAL = new Set([
  'motorway',
  'motorway_link',
  'trunk',
  'trunk_link',
  'primary',
  'primary_link',
]);

const OSM_HIGHWAY_CITY_ARTERIAL = new Set([
  'secondary',
  'secondary_link',
  'tertiary',
  'tertiary_link',
]);

const OSM_HIGHWAY_LOCAL_OR_ALLEY = new Set([
  'residential',
  'living_street',
  'service',
  'alley',
  'footway',
  'pedestrian',
  'path',
  'track',
  'unclassified',
  'steps',
]);

const NATIONAL_ROAD_NAME_REGEX =
  /\b(edsa|epifanio de los santos|commonwealth|c-?5|roxas blvd|roxas boulevard|macarthur|marcos hwy|marcos highway|slex|nlex|skyway|national highway|maharlika highway|national road)\b/i;

export function classifyOsmRoadType(params: {
  osmCategory?: unknown;
  osmType?: unknown;
  extratagsHighway?: unknown;
  roadName?: string;
}): { roadType?: string; roadClass: ReverseGeocodeRoadClass } {
  const rawType =
    typeof params.extratagsHighway === 'string' && params.extratagsHighway.trim()
      ? params.extratagsHighway.trim().toLowerCase()
      : typeof params.osmType === 'string' &&
        (params.osmCategory === 'highway' || OSM_HIGHWAY_NATIONAL.has(params.osmType.toLowerCase()) || OSM_HIGHWAY_CITY_ARTERIAL.has(params.osmType.toLowerCase()) || OSM_HIGHWAY_LOCAL_OR_ALLEY.has(params.osmType.toLowerCase()))
      ? params.osmType.trim().toLowerCase()
      : undefined;

  if (rawType) {
    if (OSM_HIGHWAY_NATIONAL.has(rawType)) {
      return { roadType: rawType, roadClass: 'national_highway' };
    }
    if (rawType === 'alley' || rawType === 'footway' || rawType === 'pedestrian' || rawType === 'steps' || rawType === 'living_street' || rawType === 'service' || rawType === 'path') {
      return { roadType: rawType, roadClass: 'local_street_or_alley' };
    }
    if (params.roadName && NATIONAL_ROAD_NAME_REGEX.test(params.roadName)) {
      return { roadType: rawType, roadClass: 'national_highway' };
    }
    if (OSM_HIGHWAY_CITY_ARTERIAL.has(rawType)) {
      return { roadType: rawType, roadClass: 'city_arterial' };
    }
    if (OSM_HIGHWAY_LOCAL_OR_ALLEY.has(rawType)) {
      return { roadType: rawType, roadClass: 'local_street_or_alley' };
    }
  }

  if (params.roadName && NATIONAL_ROAD_NAME_REGEX.test(params.roadName)) {
    return { roadType: rawType, roadClass: 'national_highway' };
  }

  return { roadType: rawType, roadClass: 'unknown' };
}

function toServerCoordCacheKey(lat: number, lng: number): string {
  return `${lat.toFixed(4)},${lng.toFixed(4)}`;
}

export function clearReverseGeocodeCacheForTests() {
  serverGeocodeCache.clear();
}

/**
 * Server-side reverse geocoding executed by `/api/geo/reverse` (debounced pin moves)
 * and once on report creation (`POST /api/reports`), eliminating direct browser Nominatim requests.
 * Falls back cleanly to the offline Philippine city coordinate index on timeouts or outages.
 */
export async function reverseGeocodeOnServer(
  lat: number,
  lng: number
): Promise<GeocodedAddress> {
  const inPhBounds = isWithinPhilippines(lat, lng);

  let closest = CITY_COORDINATE_ANCHORS[0];
  let minDistance = Infinity;

  for (const anchor of CITY_COORDINATE_ANCHORS) {
    const d = getDistanceKm(lat, lng, anchor.lat, anchor.lng);
    if (d < minDistance) {
      minDistance = d;
      closest = anchor;
    }
  }

  const localFallback: GeocodedAddress = inPhBounds
    ? {
        street: closest.defaultStreet,
        barangay: closest.defaultBarangay,
        city: closest.city,
        province: closest.province,
        regionId: closest.regionId,
        countryCode: 'ph',
        countryName: 'Philippines',
        isInPhilippines: true,
        formattedAddress: `${closest.defaultStreet}, Brgy. ${closest.defaultBarangay}, ${closest.city}`,
        roadClass: 'unknown',
        source: 'local_database',
      }
    : {
        street: '',
        barangay: '',
        city: 'Outside Philippines',
        province: '',
        regionId: 'OUTSIDE_PH',
        countryCode: 'xx',
        countryName: 'Outside Philippines',
        isInPhilippines: false,
        formattedAddress: `Outside the Philippines (${formatCoordPair(lat, lng)})`,
        roadClass: 'unknown',
        source: 'local_database',
      };

  if (!inPhBounds) {
    return localFallback;
  }

  const cacheKey = toServerCoordCacheKey(lat, lng);
  const cached = serverGeocodeCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.address;
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), NOMINATIM_TIMEOUT_MS);

  try {
    const url = `https://nominatim.openstreetmap.org/reverse?format=json&lat=${encodeURIComponent(
      lat
    )}&lon=${encodeURIComponent(lng)}&zoom=18&addressdetails=1&extratags=1`;

    const res = await fetch(url, {
      headers: {
        Accept: 'application/json',
        'Accept-Language': 'en,tl',
        'User-Agent': 'CivicReporter/1.0',
      },
      signal: controller.signal,
      cache: 'no-store',
    });

    if (!res.ok) {
      return localFallback;
    }

    const data = await res.json();
    const addr = data?.address || {};
    const osmCountryCode =
      typeof addr.country_code === 'string' ? addr.country_code.trim().toLowerCase() : undefined;
    const osmCountryName = typeof addr.country === 'string' ? addr.country.trim() : undefined;
    const isPhResolved = osmCountryCode ? osmCountryCode === 'ph' && inPhBounds : inPhBounds;

    const road =
      addr.road ||
      addr.pedestrian ||
      addr.highway ||
      addr.cycleway ||
      addr.footway ||
      addr.path ||
      (isPhResolved ? closest.defaultStreet : '');

    const barangay =
      addr.suburb ||
      addr.neighbourhood ||
      addr.quarter ||
      addr.residential ||
      addr.village ||
      (isPhResolved ? closest.defaultBarangay : '');

    const cityName =
      addr.city ||
      addr.municipality ||
      addr.town ||
      addr.city_district ||
      addr.state ||
      (isPhResolved ? closest.city : osmCountryName || 'Outside Philippines');

    const province =
      addr.province ||
      addr.state ||
      (isPhResolved ? closest.province : osmCountryName || '');

    const cityMatch = isPhResolved ? getCityByName(cityName) || getCityByName(closest.city) : null;
    const regionId = isPhResolved
      ? cityMatch
        ? cityMatch.regionId
        : closest.regionId
      : 'OUTSIDE_PH';

    const { roadType, roadClass } = classifyOsmRoadType({
      osmCategory: data?.category,
      osmType: data?.type,
      extratagsHighway: data?.extratags?.highway,
      roadName: road,
    });

    const parts = [
      road || null,
      barangay ? (isPhResolved ? `Brgy. ${barangay}` : barangay) : null,
      cityName || null,
    ].filter(Boolean);

    const resolved: GeocodedAddress = {
      street: road,
      barangay,
      city: cityName,
      province,
      regionId,
      landmark: addr.amenity || addr.shop || addr.building || undefined,
      countryCode: osmCountryCode,
      countryName: osmCountryName,
      isInPhilippines: isPhResolved,
      formattedAddress: parts.length > 0 ? parts.join(', ') : localFallback.formattedAddress,
      roadType,
      roadClass,
      source: 'osm_nominatim',
    };

    if (serverGeocodeCache.size >= GEOCODE_CACHE_MAX_ENTRIES) {
      const oldestKey = serverGeocodeCache.keys().next().value;
      if (oldestKey) serverGeocodeCache.delete(oldestKey);
    }
    serverGeocodeCache.set(cacheKey, {
      address: resolved,
      expiresAt: Date.now() + GEOCODE_CACHE_TTL_MS,
    });

    return resolved;
  } catch {
    return localFallback;
  } finally {
    clearTimeout(timeoutId);
  }
}
