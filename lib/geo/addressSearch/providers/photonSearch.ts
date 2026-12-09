import { isWithinPhilippines } from '@/lib/phBounds';
import {
  cleanLabelPart,
  joinLabelParts,
  type AddressSearchProvider,
  type AddressSearchResult,
  type AddressSearchSuggestion,
  type AddressSearchSuggestionKind,
} from '../addressSearchContract';

const DEFAULT_BASE_URL = 'https://photon.komoot.io';

interface PhotonFeature {
  geometry?: { coordinates?: unknown };
  properties?: Record<string, unknown>;
}

/** A blank `ADDRESS_SEARCH_PHOTON_URL` uses the public demo instance; set it to self-host. */
function readBaseUrl(): string {
  return (process.env.ADDRESS_SEARCH_PHOTON_URL || '').trim() || DEFAULT_BASE_URL;
}

function classifyKind(properties: Record<string, unknown>): AddressSearchSuggestionKind {
  const osmKey = cleanLabelPart(properties.osm_key).toLowerCase();
  const type = cleanLabelPart(properties.type).toLowerCase();
  if (osmKey === 'highway' || type === 'street') return 'street';
  if (
    type === 'city' ||
    type === 'district' ||
    type === 'state' ||
    type === 'locality' ||
    type === 'county'
  ) {
    return 'city';
  }
  if (osmKey === 'amenity' || osmKey === 'shop' || osmKey === 'tourism' || osmKey === 'building') {
    return 'amenity';
  }
  return 'place';
}

/** One feature becomes one suggestion, or null when it carries no usable coordinate or label. */
function toSuggestion(feature: PhotonFeature, index: number): AddressSearchSuggestion | null {
  const properties = feature?.properties ?? {};
  const coordinates = feature?.geometry?.coordinates;
  if (!Array.isArray(coordinates) || coordinates.length < 2) return null;

  const lng = Number(coordinates[0]);
  const lat = Number(coordinates[1]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  // A pin outside the Philippines cannot be posted, so offering one invites a failed submission.
  if (!isWithinPhilippines(lat, lng)) return null;

  const street = cleanLabelPart(properties.street);
  const houseNumber = cleanLabelPart(properties.housenumber);
  const label =
    houseNumber && street
      ? `${houseNumber} ${street}`
      : cleanLabelPart(properties.name) || street;
  if (!label) return null;

  return {
    id: `${cleanLabelPart(properties.osm_type)}${cleanLabelPart(properties.osm_id) || index}`,
    label,
    secondaryLabel: joinLabelParts([
      properties.city,
      properties.district,
      properties.county,
      properties.state,
    ]),
    lat,
    lng,
    kind: classifyKind(properties),
  };
}

export const photonAddressSearchProvider: AddressSearchProvider = {
  id: 'photon',
  // The public instance needs no key, and a self-hosted URL is equally keyless.
  isConfigured: () => Boolean(readBaseUrl()),

  async search({ query, limit, bias, signal }): Promise<AddressSearchResult> {
    const params = new URLSearchParams({ q: query, limit: String(limit), lang: 'en' });
    if (bias) {
      params.set('lat', String(bias.lat));
      params.set('lon', String(bias.lng));
    }

    try {
      const res = await fetch(`${readBaseUrl()}/api?${params.toString()}`, {
        headers: { Accept: 'application/json', 'User-Agent': 'CivicReporter/1.0' },
        signal,
        cache: 'no-store',
      });
      if (!res.ok) {
        return {
          ok: false,
          code: res.status === 429 ? 'rate_limited' : 'unavailable',
          reason: `photon responded ${res.status}`,
        };
      }

      const payload = (await res.json()) as { features?: unknown };
      if (!Array.isArray(payload?.features)) {
        return { ok: false, code: 'unavailable', reason: 'photon returned no feature list' };
      }

      const suggestions = payload.features
        .map((feature, index) => toSuggestion(feature as PhotonFeature, index))
        .filter((entry): entry is AddressSearchSuggestion => Boolean(entry))
        .slice(0, limit);

      return { ok: true, suggestions };
    } catch (err) {
      // A closed drawer aborts the request; that is not a provider failure.
      if ((err as { name?: string })?.name === 'AbortError') throw err;
      return { ok: false, code: 'unavailable', reason: 'photon request failed' };
    }
  },
};