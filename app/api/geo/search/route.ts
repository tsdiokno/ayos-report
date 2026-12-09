import { NextRequest, NextResponse } from 'next/server';
import {
  ADDRESS_SEARCH_CACHE_MAX,
  ADDRESS_SEARCH_CACHE_TTL_MS,
  ADDRESS_SEARCH_LIMIT,
  ADDRESS_SEARCH_RATE_LIMIT_PER_MINUTE,
  ADDRESS_SEARCH_TIMEOUT_MS,
} from '@/lib/constants';
import type { AddressSearchSuggestion } from '@/lib/geo/addressSearch/addressSearchContract';
import {
  getConfiguredAddressSearchProviderId,
  resolveAddressSearchProvider,
} from '@/lib/geo/addressSearch/addressSearchProvider';
import { localAddressSearchProvider } from '@/lib/geo/addressSearch/providers/localSearch';
import { AddressSearchQuerySchema } from '@/lib/moderation/schemas';
import { checkRateLimit, getClientIp } from '@/lib/serverSecurity';
import { getEffectiveRateLimitMax } from '@/lib/spikeProtection';
import { getCachedThrottleStage } from '@/lib/systemConfig';

export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store, max-age=0' } as const;

/**
 * `provider_unconfigured` and `provider_unavailable` both mean the suggestions came from the local
 * city tier. The flag is returned, never swallowed: the drawer then says street search is limited
 * instead of presenting a city centroid as a street.
 *
 * The reverse route already owns pin-move geocoding (`/api/geo/reverse`); this route exists only
 * because OSM Nominatim forbids search-as-you-type, so the forward half needs its own provider —
 * proxied here so the key stays server-only and the browser gains no third-party `connect-src`.
 */
type DegradedReason = 'provider_unconfigured' | 'provider_unavailable';

const suggestionCache = new Map<
  string,
  { suggestions: AddressSearchSuggestion[]; expiresAt: number }
>();

function toCacheKey(
  providerId: string,
  query: string,
  bias: { lat: number; lng: number } | null
): string {
  const biasKey = bias ? `${bias.lat.toFixed(3)},${bias.lng.toFixed(3)}` : '-';
  return `${providerId}|${query.toLowerCase()}|${biasKey}`;
}

function readCached(key: string): AddressSearchSuggestion[] | null {
  const cached = suggestionCache.get(key);
  if (!cached) return null;
  if (cached.expiresAt <= Date.now()) {
    suggestionCache.delete(key);
    return null;
  }
  return cached.suggestions;
}

function writeCached(key: string, suggestions: AddressSearchSuggestion[]) {
  if (suggestionCache.size >= ADDRESS_SEARCH_CACHE_MAX) {
    const oldestKey = suggestionCache.keys().next().value;
    if (oldestKey) suggestionCache.delete(oldestKey);
  }
  suggestionCache.set(key, {
    suggestions,
    expiresAt: Date.now() + ADDRESS_SEARCH_CACHE_TTL_MS,
  });
}

function respond(
  providerId: string,
  suggestions: AddressSearchSuggestion[],
  degraded: DegradedReason | null
) {
  return NextResponse.json(
    { ok: true, provider: providerId, suggestions, ...(degraded ? { degraded } : {}) },
    { headers: NO_STORE }
  );
}

/** The always-available tier: the curated city index, no network and no key. */
async function searchLocal(query: string): Promise<AddressSearchSuggestion[]> {
  const result = await localAddressSearchProvider.search({
    query,
    limit: ADDRESS_SEARCH_LIMIT,
    bias: null,
    signal: new AbortController().signal,
  });
  return result.ok ? result.suggestions : [];
}

export async function GET(req: NextRequest) {
  const ip = getClientIp(req);
  const effectiveMax = getEffectiveRateLimitMax(
    ADDRESS_SEARCH_RATE_LIMIT_PER_MINUTE,
    getCachedThrottleStage()
  );
  const limit = checkRateLimit(`geo-search:${ip}`, effectiveMax, 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { ok: false, error: 'Street search rate limit reached.' },
      {
        status: 429,
        headers: { ...NO_STORE, 'Retry-After': String(limit.retryAfterSeconds) },
      }
    );
  }

  const rawLat = req.nextUrl.searchParams.get('lat');
  const rawLng = req.nextUrl.searchParams.get('lng');
  const parsed = AddressSearchQuerySchema.safeParse({
    q: req.nextUrl.searchParams.get('q') ?? '',
    ...(rawLat !== null && rawLng !== null ? { lat: rawLat, lng: rawLng } : {}),
  });
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: 'Type at least 3 characters of a street, intersection or landmark.' },
      { status: 400, headers: NO_STORE }
    );
  }

  const query = parsed.data.q;
  const bias =
    typeof parsed.data.lat === 'number' && typeof parsed.data.lng === 'number'
      ? { lat: parsed.data.lat, lng: parsed.data.lng }
      : null;

  const providerId = getConfiguredAddressSearchProviderId();
  const cacheKey = toCacheKey(providerId, query, bias);
  const cached = readCached(cacheKey);
  if (cached) return respond(providerId, cached, null);

  const provider = resolveAddressSearchProvider();
  if (!provider.isConfigured()) {
    // Misconfiguration fails loudly, exactly like the vision switch: it is reported, never masked
    // by quietly querying a different provider. The local tier answers and the flag says so.
    console.warn(`[geo] search provider=${providerId} outcome=unconfigured`);
    return respond(providerId, await searchLocal(query), 'provider_unconfigured');
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), ADDRESS_SEARCH_TIMEOUT_MS);
  try {
    const result = await provider.search({
      query,
      limit: ADDRESS_SEARCH_LIMIT,
      bias,
      signal: controller.signal,
    });
    if (!result.ok) {
      console.warn(`[geo] search provider=${providerId} outcome=${result.code} ${result.reason}`);
      return respond(providerId, await searchLocal(query), 'provider_unavailable');
    }
    writeCached(cacheKey, result.suggestions);
    return respond(providerId, result.suggestions, null);
  } catch {
    // The bounded wait above is the only expected rejection: one provider attempt, then the local
    // tier, so a slow geocoder can never hold the drawer open.
    console.warn(`[geo] search provider=${providerId} outcome=timeout`);
    return respond(providerId, await searchLocal(query), 'provider_unavailable');
  } finally {
    clearTimeout(timeoutId);
  }
}