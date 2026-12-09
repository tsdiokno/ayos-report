import { CITY_COORDINATE_ANCHORS } from '@/lib/photoLocationData';
import { PH_REGIONS } from '@/lib/phLocations';
import {
  joinLabelParts,
  type AddressSearchProvider,
  type AddressSearchResult,
  type AddressSearchSuggestion,
} from '../addressSearchContract';

/**
 * The degraded tier: the curated Philippine city index the filter sheet already ships.
 *
 * City centroids only, which is why every hit is `kind: 'city'` and the drawer says so instead of
 * pretending to resolve a street. No network, no key, and no address claim: the pin picker still
 * re-derives street and barangay from PSGC + one reverse geocode.
 */
const CITY_INDEX = PH_REGIONS.flatMap((region) =>
  region.cities.map((city) => ({
    id: city.id,
    name: city.name,
    province: city.province,
    regionLabel: region.shortName,
  }))
);

const ANCHOR_BY_CITY_NAME = new Map(
  CITY_COORDINATE_ANCHORS.map((anchor) => [anchor.city.toLowerCase(), anchor])
);

export const localAddressSearchProvider: AddressSearchProvider = {
  id: 'local',
  isConfigured: () => true,

  async search({ query, limit }): Promise<AddressSearchResult> {
    const needle = query.trim().toLowerCase();
    if (!needle) return { ok: true, suggestions: [] };

    const suggestions: AddressSearchSuggestion[] = [];
    for (const city of CITY_INDEX) {
      if (suggestions.length >= limit) break;
      if (!city.name.toLowerCase().includes(needle)) continue;
      // A curated city without an anchor has no coordinate we can offer, and a pin placed from a
      // guess is worse than no suggestion at all.
      const anchor = ANCHOR_BY_CITY_NAME.get(city.name.toLowerCase());
      if (!anchor) continue;
      suggestions.push({
        id: `local-city-${city.id}`,
        label: city.name,
        secondaryLabel: joinLabelParts([city.province, city.regionLabel]),
        lat: anchor.lat,
        lng: anchor.lng,
        kind: 'city',
      });
    }

    return { ok: true, suggestions };
  },
};