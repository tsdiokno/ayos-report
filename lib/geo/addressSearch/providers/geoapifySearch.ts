import { isWithinPhilippines } from '@/lib/phBounds';
import {
  cleanLabelPart,
  joinLabelParts,
  type AddressSearchFailureCode,
  type AddressSearchProvider,
  type AddressSearchResult,
  type AddressSearchSuggestion,
  type AddressSearchSuggestionKind,
} from '../addressSearchContract';

const AUTOCOMPLETE_URL = 'https://api.geoapify.com/v1/geocode/autocomplete';

interface GeoapifyFeature {
  geometry?: { coordinates?: unknown };
  properties?: Record<string, unknown>;
}

function readApiKey(): string {
  return (process.env.GEOAPIFY_API_KEY || '').trim();
}

/** A rejected key is a misconfiguration, not an outage: it must not look like a transient error. */
function mapHttpStatus(status: number): AddressSearchFailureCode {
  if (status === 429) return 'rate_limited';
  if (status === 401 || status === 403) return 'unconfigured';
  return 'unavailable';
}

function classifyKind(properties: Record<string, unknown>): AddressSearchSuggestionKind {
  const resultType = cleanLabelPart(properties.result_type).toLowerCase();
  if (resultType === 'street') return 'street';
  if (
    resultType === 'city' ||
    resultType === 'county' ||
    resultType === 'state' ||
    resultType === 'district' ||
    resultType === 'locality' ||
    resultType === 'postcode'
  ) {
    return 'city';
  }
  if (
    resultType === 'amenity' ||
    resultType === 'building' ||
    resultType === 'shop' ||
    resultType === 'tourism' ||
    resultType === 'leisure'
  ) {
    return 'amenity';
  }
  return 'place';
}

function toSuggestion(feature: GeoapifyFeature, index: number): AddressSearchSuggestion | null {
  const properties = feature?.properties ?? {};
  const coordinates = feature?.geometry?.coordinates;
  const lng = Array.isArray(coordinates) ? Number(coordinates[0]) : Number(properties.lon);
  const lat = Array.isArray(coordinates) ? Number(coordinates[1]) : Number(properties.lat);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  // `filter=countrycode:ph` is a hint to the provider; this is the guarantee.
  if (!isWithinPhilippines(lat, lng)) return null;

  const label =
    cleanLabelPart(properties.address_line1) ||
    cleanLabelPart(properties.name) ||
    cleanLabelPart(properties.street) ||
    cleanLabelPart(properties.formatted);
  if (!label) return null;

  return {
    id: cleanLabelPart(properties.place_id) || `geoapify-${index}`,
    label,
    secondaryLabel:
      cleanLabelPart(properties.address_line2) ||
      joinLabelParts([properties.city, properties.state, properties.country]),
    lat,
    lng,
    kind: classifyKind(properties),
  };
}

export const geoapifyAddressSearchProvider: AddressSearchProvider = {
  id: 'geoapify',
  isConfigured: () => Boolean(readApiKey()),

  async search({ query, limit, bias, signal }): Promise<AddressSearchResult> {
    const apiKey = readApiKey();
    if (!apiKey) {
      return { ok: false, code: 'unconfigured', reason: 'GEOAPIFY_API_KEY is blank' };
    }

    const params = new URLSearchParams({
      text: query,
      limit: String(limit),
      lang: 'en',
      filter: 'countrycode:ph',
      format: 'geojson',
      apiKey,
    });
    if (bias) params.set('bias', `proximity:${bias.lng},${bias.lat}`);

    try {
      const res = await fetch(`${AUTOCOMPLETE_URL}?${params.toString()}`, {
        headers: { Accept: 'application/json' },
        signal,
        cache: 'no-store',
      });
      if (!res.ok) {
        return {
          ok: false,
          code: mapHttpStatus(res.status),
          reason: `geoapify responded ${res.status}`,
        };
      }

      const payload = (await res.json()) as { features?: unknown };
      if (!Array.isArray(payload?.features)) {
        return { ok: false, code: 'unavailable', reason: 'geoapify returned no feature list' };
      }

      const suggestions = payload.features
        .map((feature, index) => toSuggestion(feature as GeoapifyFeature, index))
        .filter((entry): entry is AddressSearchSuggestion => Boolean(entry))
        .slice(0, limit);

      return { ok: true, suggestions };
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') throw err;
      return { ok: false, code: 'unavailable', reason: 'geoapify request failed' };
    }
  },
};