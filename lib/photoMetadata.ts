import { IS_DUMMY_MODE_ENABLED } from './demoConfig';
import { PH_DEFAULT_CENTER, formatCoordPair, isWithinPhilippines } from './phBounds';
import {
  DEFAULT_PH_COORDS,
  DEVICE_POSITION_MAX_AGE_MS,
  DEVICE_POSITION_TIMEOUT_MS,
  GEOLOCATION_PERMISSION_QUERY_TIMEOUT_MS,
} from './constants';
import { withTimeoutOutcome } from './asyncTimeout';
import type { ReverseGeocodeRoadClass } from './types';
import {
  CITY_COORDINATE_ANCHORS,
  getDistanceKm,
  PhotoLocationMetadata,
  PRESET_PHOTO_METADATA,
} from './photoLocationData';

export {
  getDistanceKm,
  PRESET_PHOTO_METADATA,
  type PhotoLocationMetadata,
  type PhotoMetadataStatus,
} from './photoLocationData';

/**
 * Reads one EXIF GPS rational (numerator/denominator), returning null when the
 * offset is out of range or the denominator is degenerate.
 */
function readExifRational(
  dataView: DataView,
  offset: number,
  isLittleEndian: boolean
): number | null {
  if (!Number.isFinite(offset) || offset < 0 || offset + 8 > dataView.byteLength) return null;
  const numerator = dataView.getUint32(offset, isLittleEndian);
  const denominator = dataView.getUint32(offset + 4, isLittleEndian);
  if (denominator === 0) return null;
  const value = numerator / denominator;
  return Number.isFinite(value) ? value : null;
}

/**
 * Parses EXIF GPS coordinates from a JPEG file ArrayBuffer directly in pure JS.
 * JPEG only: HEIC/HEIF/PNG/WebP captures are handled by `lib/photoCaptureMeta.ts`
 * (lazy `exifr`) which falls back to this parser when it cannot load or parse.
 */
export async function extractExifGps(file: File): Promise<{ lat: number; lng: number } | null> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onerror = () => resolve(null);
    reader.onload = (e) => {
      try {
        const buffer = e.target?.result as ArrayBuffer;
        if (!buffer || buffer.byteLength < 64) {
          resolve(null);
          return;
        }

        const dataView = new DataView(buffer);
        // Verify JPEG SOI marker (0xFFD8)
        if (dataView.getUint16(0, false) !== 0xffd8) {
          resolve(null);
          return;
        }

        let offset = 2;
        const length = dataView.byteLength;

        while (offset < length - 4) {
          const marker = dataView.getUint16(offset, false);
          offset += 2;

          // APP1 Marker (0xFFE1) holds EXIF
          if (marker === 0xffe1) {
            const app1Length = dataView.getUint16(offset, false);
            const exifHeader =
              String.fromCharCode(dataView.getUint8(offset + 2)) +
              String.fromCharCode(dataView.getUint8(offset + 3)) +
              String.fromCharCode(dataView.getUint8(offset + 4)) +
              String.fromCharCode(dataView.getUint8(offset + 5));

            if (exifHeader === 'Exif') {
              const tiffOffset = offset + 8;
              const isLittleEndian = dataView.getUint16(tiffOffset, false) === 0x4949;

              // Read IFD0 offset
              const firstIFDOffset = dataView.getUint32(tiffOffset + 4, isLittleEndian);
              if (firstIFDOffset < 8 || firstIFDOffset > app1Length) {
                resolve(null);
                return;
              }

              // Scan IFD0 for GPSInfo tag (0x8825)
              let curOffset = tiffOffset + firstIFDOffset;
              const entriesCount = dataView.getUint16(curOffset, isLittleEndian);
              curOffset += 2;

              let gpsOffset = 0;
              for (let i = 0; i < entriesCount; i++) {
                const tag = dataView.getUint16(curOffset, isLittleEndian);
                if (tag === 0x8825) {
                  gpsOffset = dataView.getUint32(curOffset + 8, isLittleEndian);
                  break;
                }
                curOffset += 12;
              }

              if (gpsOffset > 0) {
                // Parse GPS Sub-IFD
                const gpsDirOffset = tiffOffset + gpsOffset;
                const gpsEntries = dataView.getUint16(gpsDirOffset, isLittleEndian);
                let gpsTagOffset = gpsDirOffset + 2;

                let latRef = 'N';
                let lonRef = 'E';
                let latVal: number | null = null;
                let lonVal: number | null = null;

                for (let i = 0; i < gpsEntries; i++) {
                  const tag = dataView.getUint16(gpsTagOffset, isLittleEndian);

                  if (tag === 0x0001) {
                    latRef = String.fromCharCode(dataView.getUint8(gpsTagOffset + 8));
                  } else if (tag === 0x0003) {
                    lonRef = String.fromCharCode(dataView.getUint8(gpsTagOffset + 8));
                  } else if (tag === 0x0002) {
                    const valOffset =
                      tiffOffset + dataView.getUint32(gpsTagOffset + 8, isLittleEndian);
                    const deg = readExifRational(dataView, valOffset, isLittleEndian);
                    const min = readExifRational(dataView, valOffset + 8, isLittleEndian);
                    const sec = readExifRational(dataView, valOffset + 16, isLittleEndian);
                    if (deg !== null && min !== null && sec !== null) {
                      latVal = deg + min / 60 + sec / 3600;
                    }
                  } else if (tag === 0x0004) {
                    const valOffset =
                      tiffOffset + dataView.getUint32(gpsTagOffset + 8, isLittleEndian);
                    const deg = readExifRational(dataView, valOffset, isLittleEndian);
                    const min = readExifRational(dataView, valOffset + 8, isLittleEndian);
                    const sec = readExifRational(dataView, valOffset + 16, isLittleEndian);
                    if (deg !== null && min !== null && sec !== null) {
                      lonVal = deg + min / 60 + sec / 3600;
                    }
                  }

                  gpsTagOffset += 12;
                }

                if (latVal !== null && lonVal !== null) {
                  const finalLat = latRef === 'S' ? -latVal : latVal;
                  const finalLng = lonRef === 'W' ? -lonVal : lonVal;
                  resolve({ lat: finalLat, lng: finalLng });
                  return;
                }
              }
            }
            // Some Android/media pipelines place an XMP APP1 segment before the EXIF
            // one: skip this segment and keep scanning instead of abandoning the file.
            offset += app1Length;
            continue;
          } else if ((marker & 0xff00) === 0xff00 && marker !== 0xffd8 && marker !== 0xffd9) {
            const nextLength = dataView.getUint16(offset, false);
            offset += nextLength;
          } else {
            break;
          }
        }

        resolve(null);
      } catch (err) {
        console.warn('Error reading EXIF GPS:', err);
        resolve(null);
      }
    };
    reader.readAsArrayBuffer(file.slice(0, 128 * 1024));
  });
}

/**
 * Builds location metadata from the device's live GPS fix (on-the-spot camera fallback).
 * Returns null outside the Philippines so the user must still pin manually.
 *
 * Only the coordinates are known here: the administrative names arrive from PSGC polygons once
 * the pin settles (`lib/geo/adminBoundary.ts`). Nothing is filled in from a city-level constant.
 */
/** A device position fix plus the horizontal accuracy the browser reported, when it did. */
export interface DevicePositionFix {
  lat: number;
  lng: number;
  /** `Position.coords.accuracy`: radius in metres. Absent when the browser omits it. */
  accuracyMeters?: number;
}

export function buildDeviceFallbackLocationMeta(
  fix: DevicePositionFix
): PhotoLocationMetadata | null {
  const { lat, lng } = fix;
  if (!isWithinPhilippines(lat, lng)) return null;
  return {
    success: true,
    source: 'device_fallback',
    metadataStatus: 'valid_ph',
    street: '',
    barangay: '',
    city: '',
    regionId: '',
    province: '',
    coordinates: { lat, lng },
    accuracyMeters: fix.accuracyMeters,
    detailsText: `Captured from device location (${formatCoordPair(lat, lng)}). The barangay and city are confirmed from official boundaries.`,
  };
}

/**
 * Current permission state for the Geolocation API.
 *
 * `'unsupported'` means there is no Geolocation API at all; `'unknown'` means the Permissions API
 * is missing, its query threw, or it did not answer inside
 * `GEOLOCATION_PERMISSION_QUERY_TIMEOUT_MS` — the browser never said no, so callers must not treat
 * it as blocked. The bounded wait is what keeps a hung query from holding the consent decision.
 */
export async function getGeolocationPermissionState(): Promise<
  PermissionState | 'unsupported' | 'unknown'
> {
  if (typeof navigator === 'undefined' || !('geolocation' in navigator)) return 'unsupported';
  try {
    if (!navigator.permissions?.query) return 'unknown';
    const outcome = await withTimeoutOutcome(
      navigator.permissions.query({ name: 'geolocation' }),
      GEOLOCATION_PERMISSION_QUERY_TIMEOUT_MS
    );
    return outcome.kind === 'settled' ? outcome.value.state : 'unknown';
  } catch {
    return 'unknown';
  }
}

/** Options for one device GPS fix. Defaults are the ones the photo/pin flows already used. */
export interface DevicePositionRequestOptions {
  /** Force a brand-new GPS fix (`maximumAge: 0`) — an explicit refresh gesture, same document. */
  fresh?: boolean;
  /** Whether to ask for high-accuracy GPS. Near Me's feed fix stays cheap and passes `false`. */
  enableHighAccuracy?: boolean;
  /** Bound for the browser's fix; defaults to `DEVICE_POSITION_TIMEOUT_MS`. */
  timeoutMs?: number;
  /** How old a cached browser fix may be; ignored when `fresh` is set. */
  maxAgeMs?: number;
}

/**
 * The outcome of one device GPS fix, with the reason the bound lost kept apart.
 *
 * `denied` (the browser refused), `unavailable` (no position could be determined) and `timeout`
 * (the bound expired first) are three different facts — collapsing them into one `null` hides
 * which side the wait lost on. `unsupported` means there is no Geolocation API at all.
 */
export type DevicePositionOutcome =
  | { kind: 'fix'; fix: DevicePositionFix }
  | { kind: 'denied' }
  | { kind: 'unavailable' }
  | { kind: 'timeout' }
  | { kind: 'unsupported' };

/**
 * One-shot device GPS fix through the single geolocation seam.
 *
 * `fresh: true` sets `maximumAge: 0` so an explicit refresh gesture gets a brand-new position
 * instead of a cached browser answer — still inside the same document, so iOS Safari's per-document
 * grant is not lost to a page reload.
 */
export function requestDevicePosition(
  options: DevicePositionRequestOptions = {}
): Promise<DevicePositionOutcome> {
  if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
    return Promise.resolve({ kind: 'unsupported' });
  }
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (position) => {
        // The accuracy radius is the one honest confidence signal a device fix carries, and the
        // location summary card prints it under the address. Dropping it here left the card with
        // either no precision claim or an invented one.
        const accuracy = position.coords.accuracy;
        resolve({
          kind: 'fix',
          fix: {
            lat: position.coords.latitude,
            lng: position.coords.longitude,
            accuracyMeters:
              Number.isFinite(accuracy) && accuracy > 0 ? Math.round(accuracy) : undefined,
          },
        });
      },
      (error) => {
        // 1 PERMISSION_DENIED, 2 POSITION_UNAVAILABLE, 3 TIMEOUT (GeolocationPositionError).
        if (error?.code === 1) resolve({ kind: 'denied' });
        else if (error?.code === 3) resolve({ kind: 'timeout' });
        else resolve({ kind: 'unavailable' });
      },
      {
        enableHighAccuracy: options.enableHighAccuracy ?? true,
        timeout: options.timeoutMs ?? DEVICE_POSITION_TIMEOUT_MS,
        maximumAge: options.fresh ? 0 : (options.maxAgeMs ?? DEVICE_POSITION_MAX_AGE_MS),
      }
    );
  });
}

/**
 * Subscribes to browser geolocation permission changes (`PermissionStatus.onchange`), so a
 * citizen who allows or blocks location in browser settings recovers without a reload.
 *
 * Returns an unsubscribe that is always safe to call: a missing/unsupported Geolocation API, a
 * missing Permissions API, a throwing query, or a query that never settles (bounded by
 * `GEOLOCATION_PERMISSION_QUERY_TIMEOUT_MS`) leaves nothing to watch, and the browser's own grant
 * still governs every fix. Only the three real PermissionState values are reported.
 */
export function watchGeolocationPermission(
  onChange: (state: PermissionState) => void
): () => void {
  if (typeof navigator === 'undefined' || !('geolocation' in navigator)) return () => {};
  if (!navigator.permissions?.query) return () => {};
  let disposed = false;
  let status: PermissionStatus | null = null;
  const handleChange = () => {
    if (disposed || !status) return;
    if (status.state === 'granted' || status.state === 'prompt' || status.state === 'denied') {
      onChange(status.state);
    }
  };
  void withTimeoutOutcome(
    navigator.permissions.query({ name: 'geolocation' }),
    GEOLOCATION_PERMISSION_QUERY_TIMEOUT_MS
  ).then((outcome) => {
    if (disposed || outcome.kind !== 'settled') return;
    status = outcome.value;
    status.onchange = handleChange;
  });
  return () => {
    disposed = true;
    if (status) status.onchange = null;
    status = null;
  };
}

/** One-shot device GPS fix. Resolves null on denial, timeout, or missing support. */
export async function getDeviceCurrentPosition(): Promise<DevicePositionFix | null> {
  const outcome = await requestDevicePosition();
  return outcome.kind === 'fix' ? outcome.fix : null;
}

/**
 * Resolves location metadata from an uploaded file or preset URL.
 * Automatically tries EXIF GPS, then preset metadata, then sensible Philippine default.
 */
export async function detectLocationFromPhoto(
  file?: File,
  presetUrl?: string
): Promise<PhotoLocationMetadata> {
  if (IS_DUMMY_MODE_ENABLED && presetUrl && PRESET_PHOTO_METADATA[presetUrl]) {
    return {
      ...PRESET_PHOTO_METADATA[presetUrl],
      metadataStatus: 'valid_ph',
    };
  }

  if (file) {
    const gps = await extractExifGps(file).catch((e) => {
      console.warn('Failed to parse EXIF metadata:', e);
      return null;
    });
    return buildLocationMetaFromExifGps(gps);
  }

  return buildLocationMetaFromExifGps(null);
}

/**
 * Builds location metadata from already-extracted EXIF GPS, so callers that read
 * metadata earlier (upload pipeline stage 0) never have to re-read the file.
 */
export function buildLocationMetaFromExifGps(
  gps: { lat: number; lng: number } | null,
  containerNote?: string
): PhotoLocationMetadata {
  const note = containerNote ? ` ${containerNote}` : '';

  if (gps && Number.isFinite(gps.lat) && Number.isFinite(gps.lng)) {
    const coordLabel = formatCoordPair(gps.lat, gps.lng);

    if (!isWithinPhilippines(gps.lat, gps.lng)) {
      return {
        success: false,
        source: 'exif_outside_ph',
        metadataStatus: 'outside_ph',
        street: '',
        barangay: '',
        city: '',
        regionId: '',
        province: '',
        coordinates: { ...PH_DEFAULT_CENTER },
        exifCoordinates: gps,
        detailsText: `Image GPS metadata (${coordLabel}) is outside the Philippines. Pin the Philippine location on the map below to proceed.`,
      };
    }

    return {
      success: true,
      source: 'exif_gps',
      metadataStatus: 'valid_ph',
      street: '',
      barangay: '',
      city: '',
      regionId: '',
      province: '',
      coordinates: gps,
      exifCoordinates: gps,
      detailsText: `Extracted from photo EXIF GPS (${coordLabel}). The barangay and city are confirmed from official boundaries.${note}`,
    };
  }

  return {
    success: false,
    source: 'no_metadata',
    metadataStatus: 'missing_metadata',
    street: '',
    barangay: '',
    city: '',
    regionId: '',
    province: '',
    coordinates: { ...PH_DEFAULT_CENTER },
    detailsText: `No location metadata found in this photo.${note} Please pin its location within the Philippines on the map below.`,
  };
}

export interface GeocodedAddress {
  street: string;
  barangay: string;
  city: string;
  province: string;
  regionId: string;
  /** Display label of the PSGC region (`NCR`, `Region VII`) when a boundary resolved one. */
  region?: string;
  landmark?: string;
  countryCode?: string;
  countryName?: string;
  isInPhilippines?: boolean;
  formattedAddress: string;
  roadType?: string;
  roadClass?: ReverseGeocodeRoadClass;
  source: 'osm_nominatim' | 'local_database';
  /** Where the administrative names came from: PSGC polygons, or nothing usable. */
  adminSource?: 'psgc' | 'unknown';
  /** PSGC code of the resolved city/municipality, and of the resolved barangay. */
  cityCode?: string;
  barangayCode?: string;
}

const CLIENT_GEOCODE_CACHE_MAX = 120;
const CLIENT_GEOCODE_CACHE_TTL_MS = 10 * 60_000;
const clientReverseGeocodeCache = new Map<
  string,
  { data: GeocodedAddress; expiresAt: number }
>();

function toCoordCacheKey(lat: number, lng: number): string {
  return `${lat.toFixed(4)},${lng.toFixed(4)}`;
}

/**
 * Instantaneous local Philippine coordinate check used when the server proxy is unreachable
 * (zero external HTTP calls during map browsing). It deliberately resolves *no* names: the city
 * anchor table is a proximity hint, not an address, and pasting a constant in here is what put
 * "Brgy. Commonwealth" on reports from all over Quezon City. `lib/geo/adminBoundary.ts` supplies
 * the authoritative names; an unresolved pin stays blank and the sheet says so.
 */
export async function reverseGeocodeLocalPH(
  lat: number,
  lng: number
): Promise<GeocodedAddress> {
  const inPhBounds = isWithinPhilippines(lat, lng);
  if (!inPhBounds) {
    return {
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
      adminSource: 'unknown',
    };
  }

  return {
    street: '',
    barangay: '',
    city: '',
    province: '',
    regionId: '',
    countryCode: 'ph',
    countryName: 'Philippines',
    isInPhilippines: true,
    formattedAddress: formatCoordPair(lat, lng),
    roadClass: 'unknown',
    source: 'local_database',
    adminSource: 'unknown',
  };
}

/**
 * Queries the rate-limited, cached server reverse-geotagging proxy (`/api/geo/reverse`)
 * with an instant local Philippine database fallback on errors or non-PH coordinates.
 */
export async function reverseGeocodePinWithProxy(
  lat: number,
  lng: number,
  signal?: AbortSignal
): Promise<GeocodedAddress> {
  if (!isWithinPhilippines(lat, lng)) {
    return reverseGeocodeLocalPH(lat, lng);
  }

  const cacheKey = toCoordCacheKey(lat, lng);
  const cached = clientReverseGeocodeCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  try {
    const res = await fetch(
      `/api/geo/reverse?lat=${encodeURIComponent(lat)}&lng=${encodeURIComponent(lng)}`,
      {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal,
      }
    );
    if (!res.ok) {
      return reverseGeocodeLocalPH(lat, lng);
    }
    const payload = (await res.json()) as { ok?: boolean; address?: GeocodedAddress };
    if (payload?.ok && payload.address) {
      if (clientReverseGeocodeCache.size >= CLIENT_GEOCODE_CACHE_MAX) {
        const oldestKey = clientReverseGeocodeCache.keys().next().value;
        if (oldestKey) clientReverseGeocodeCache.delete(oldestKey);
      }
      clientReverseGeocodeCache.set(cacheKey, {
        data: payload.address,
        expiresAt: Date.now() + CLIENT_GEOCODE_CACHE_TTL_MS,
      });
      return payload.address;
    }
  } catch (err) {
    if ((err as { name?: string })?.name === 'AbortError') {
      throw err;
    }
  }

  return reverseGeocodeLocalPH(lat, lng);
}

/**
 * Resolves reliable coordinates for any report using explicit coordinates,
 * preset photo metadata, or city coordinate anchors with fallback.
 */
export function getCoordinatesForReport(report: {
  location?: { city?: string; coordinates?: { lat: number; lng: number } };
  imageUrl?: string;
}): { lat: number; lng: number } {
  if (report.location?.coordinates && report.location.coordinates.lat && report.location.coordinates.lng) {
    return report.location.coordinates;
  }
  if (
    IS_DUMMY_MODE_ENABLED &&
    report.imageUrl &&
    PRESET_PHOTO_METADATA[report.imageUrl]?.coordinates
  ) {
    return PRESET_PHOTO_METADATA[report.imageUrl].coordinates!;
  }
  const cityName = report.location?.city?.toLowerCase() || '';
  const match = CITY_COORDINATE_ANCHORS.find(
    (c) => c.city.toLowerCase() === cityName || cityName.includes(c.city.toLowerCase())
  );
  if (match) {
    return { lat: match.lat, lng: match.lng };
  }
  return { ...DEFAULT_PH_COORDS };
}
