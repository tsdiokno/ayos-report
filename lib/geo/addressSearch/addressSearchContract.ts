/**
 * Provider registry for the report form's street search, which lives only in the correction
 * drawer (see `lib/reportLocationDisclosure.ts`).
 *
 * Exactly one provider is active at a time, chosen manually with `ADDRESS_SEARCH_PROVIDER`
 * (`photon` | `geoapify` | `local`). Like the vision registry
 * (`lib/moderation/image/visionProvider.ts`) there is deliberately no cross-provider fallback: a
 * misconfigured switch reports itself instead of being masked by a different geocoder. `local` is
 * therefore not a fallback either. It is a declared tier backed by the curated Philippine city
 * index: no network, no key, and honest that it resolves city centroids only.
 *
 * A suggestion carries coordinates and a display label and NOTHING else. Street, barangay and city
 * are always re-derived by the pin picker from PSGC polygons plus one reverse geocode, so a search
 * provider can never become a second, contradicting source for the barangay
 * (`lib/geo/adminBoundary.ts` owns that precedence).
 */
export type AddressSearchProviderId = 'photon' | 'geoapify' | 'local';

export const ADDRESS_SEARCH_PROVIDER_IDS: readonly AddressSearchProviderId[] = [
  'photon',
  'geoapify',
  'local',
];

/** Coarse shape of a hit: drives the dropdown icon only, never the address. */
export type AddressSearchSuggestionKind = 'street' | 'place' | 'amenity' | 'city';

export interface AddressSearchSuggestion {
  /** Provider-stable identity; used as a React key only. */
  id: string;
  label: string;
  secondaryLabel?: string;
  lat: number;
  lng: number;
  kind: AddressSearchSuggestionKind;
}

export interface AddressSearchQuery {
  query: string;
  limit: number;
  /** Ranking bias from the pin already on screen: a hint, never a hard filter. */
  bias: { lat: number; lng: number } | null;
  signal: AbortSignal;
}

export type AddressSearchFailureCode = 'unconfigured' | 'unavailable' | 'rate_limited';

export type AddressSearchResult =
  | { ok: true; suggestions: AddressSearchSuggestion[] }
  | { ok: false; code: AddressSearchFailureCode; reason: string };

export interface AddressSearchProvider {
  readonly id: AddressSearchProviderId;
  /** False when the switch names this provider but its key or URL is blank. */
  isConfigured(): boolean;
  search(input: AddressSearchQuery): Promise<AddressSearchResult>;
}

/** Trims one provider string field into a usable label part. */
export function cleanLabelPart(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/** Joins label parts, dropping blanks and case-insensitive duplicates. */
export function joinLabelParts(
  parts: readonly unknown[],
  separator = ' \u00b7 '
): string | undefined {
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const part of parts) {
    const value = cleanLabelPart(part);
    const key = value.toLowerCase();
    if (!value || seen.has(key)) continue;
    seen.add(key);
    kept.push(value);
  }
  return kept.length > 0 ? kept.join(separator) : undefined;
}