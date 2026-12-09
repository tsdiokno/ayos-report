'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ADDRESS_SEARCH_DEBOUNCE_MS,
  ADDRESS_SEARCH_LIMIT,
  ADDRESS_SEARCH_MIN_CHARS,
  ADDRESS_SEARCH_QUERY_CACHE_MAX,
  ADDRESS_SEARCH_QUERY_CACHE_TTL_MS,
} from '@/lib/constants';
import type { AddressSearchSuggestion } from '@/lib/geo/addressSearch/addressSearchContract';

export type AddressSearchStatus = 'idle' | 'searching' | 'ready' | 'unavailable';

export type AddressSearchDegradedReason = 'provider_unconfigured' | 'provider_unavailable';

interface CacheEntry {
  suggestions: AddressSearchSuggestion[];
  degraded: AddressSearchDegradedReason | null;
  expiresAt: number;
}

/**
 * Module scope on purpose: the drawer unmounts when it collapses, and a re-opened drawer should not
 * re-ask for a prefix this session already resolved. Same shape as `clientReverseGeocodeCache` in
 * `lib/photoMetadata.ts`.
 */
const queryCache = new Map<string, CacheEntry>();

function toCacheKey(query: string, bias: { lat: number; lng: number } | null): string {
  const biasKey = bias ? `${bias.lat.toFixed(2)},${bias.lng.toFixed(2)}` : '-';
  return `${query.toLowerCase()}|${biasKey}`;
}

function readCache(key: string): CacheEntry | null {
  const cached = queryCache.get(key);
  if (!cached) return null;
  if (cached.expiresAt <= Date.now()) {
    queryCache.delete(key);
    return null;
  }
  return cached;
}

function writeCache(key: string, entry: Omit<CacheEntry, 'expiresAt'>) {
  if (queryCache.size >= ADDRESS_SEARCH_QUERY_CACHE_MAX) {
    const oldestKey = queryCache.keys().next().value;
    if (oldestKey) queryCache.delete(oldestKey);
  }
  queryCache.set(key, { ...entry, expiresAt: Date.now() + ADDRESS_SEARCH_QUERY_CACHE_TTL_MS });
}

export interface UseAddressSearchOptions {
  /** Ranking bias taken from the pin already on screen. */
  bias: { lat: number; lng: number } | null;
  /** False while the drawer is closed: a closed surface never spends a request. */
  enabled: boolean;
}

export interface AddressSearchState {
  query: string;
  suggestions: AddressSearchSuggestion[];
  status: AddressSearchStatus;
  degraded: AddressSearchDegradedReason | null;
  setQuery: (next: string) => void;
  clear: () => void;
}

/**
 * Street search for the location correction drawer: one request per settled query.
 *
 * The minimum length and the debounce are the whole volume story: nothing is requested while a
 * citizen is still typing, and nothing at all for a 1-2 letter fragment. Every in-flight request is
 * aborted by the next keystroke and by unmount, so a closed drawer cannot leave one running.
 */
export function useAddressSearch({ bias, enabled }: UseAddressSearchOptions): AddressSearchState {
  const [query, setQueryValue] = useState('');
  const [suggestions, setSuggestions] = useState<AddressSearchSuggestion[]>([]);
  const [status, setStatus] = useState<AddressSearchStatus>('idle');
  const [degraded, setDegraded] = useState<AddressSearchDegradedReason | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const biasRef = useRef(bias);
  useEffect(() => {
    biasRef.current = bias;
  }, [bias]);

  const cancelPending = useCallback(() => {
    if (debounceRef.current) {
      clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    abortRef.current?.abort();
    abortRef.current = null;
  }, []);

  useEffect(() => cancelPending, [cancelPending]);

  const runSearch = useCallback(async (rawQuery: string) => {
    const trimmed = rawQuery.trim();
    if (trimmed.length < ADDRESS_SEARCH_MIN_CHARS) {
      setSuggestions([]);
      setStatus('idle');
      setDegraded(null);
      return;
    }

    const activeBias = biasRef.current;
    const cacheKey = toCacheKey(trimmed, activeBias);
    const cached = readCache(cacheKey);
    if (cached) {
      setSuggestions(cached.suggestions);
      setDegraded(cached.degraded);
      setStatus('ready');
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setStatus('searching');

    try {
      const params = new URLSearchParams({ q: trimmed, limit: String(ADDRESS_SEARCH_LIMIT) });
      if (activeBias) {
        params.set('lat', String(activeBias.lat));
        params.set('lng', String(activeBias.lng));
      }

      const res = await fetch(`/api/geo/search?${params.toString()}`, {
        signal: controller.signal,
        headers: { Accept: 'application/json' },
      });
      if (controller.signal.aborted) return;

      if (!res.ok) {
        setSuggestions([]);
        setStatus('unavailable');
        return;
      }

      const payload = (await res.json()) as {
        suggestions?: AddressSearchSuggestion[];
        degraded?: AddressSearchDegradedReason | null;
      };
      if (controller.signal.aborted) return;

      const nextSuggestions = Array.isArray(payload?.suggestions) ? payload.suggestions : [];
      const nextDegraded = payload?.degraded ?? null;
      writeCache(cacheKey, { suggestions: nextSuggestions, degraded: nextDegraded });
      setSuggestions(nextSuggestions);
      setDegraded(nextDegraded);
      setStatus('ready');
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') return;
      setSuggestions([]);
      setStatus('unavailable');
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
    }
  }, []);

  const setQuery = useCallback(
    (next: string) => {
      setQueryValue(next);
      cancelPending();
      if (!enabled || next.trim().length < ADDRESS_SEARCH_MIN_CHARS) {
        setSuggestions([]);
        setStatus('idle');
        setDegraded(null);
        return;
      }
      setStatus('searching');
      debounceRef.current = setTimeout(() => {
        void runSearch(next);
      }, ADDRESS_SEARCH_DEBOUNCE_MS);
    },
    [cancelPending, enabled, runSearch]
  );

  const clear = useCallback(() => {
    cancelPending();
    setQueryValue('');
    setSuggestions([]);
    setStatus('idle');
    setDegraded(null);
  }, [cancelPending]);

  return { query, suggestions, status, degraded, setQuery, clear };
}