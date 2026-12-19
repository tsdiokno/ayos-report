'use client';

import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import {
  areaBoundarySelectionKey,
  loadAreaBoundaryMatcher,
  type AreaBoundaryMatcher,
  type AreaBoundarySelection,
} from '@/lib/geo/psgcAreaFilter';
import {
  getPsgcCatalogServerSnapshot,
  getPsgcCatalogSnapshot,
  loadPsgcCatalog,
  subscribePsgcCatalog,
} from '@/lib/geo/psgcCatalog';

/**
 * The coordinate-based area filter matcher for the current Region → Province → City → Barangay
 * selection (`lib/geo/psgcAreaFilter.ts`).
 *
 * Returns `null` until the selection's boundary document has been loaded — including while a
 * new selection is still loading, because a matcher is only returned for its own selection key.
 * The caller treats `null` as "no polygon verdict yet" and keeps the stored-readout matching,
 * so a filter change can never apply the previous area's polygons to the new selection.
 *
 * A selection can come from a restored saved view before the filter drawer has ever opened, so
 * the hook loads the PSGC catalog itself when an area filter is active and the catalog is cold.
 */
export function useAreaBoundaryMatcher(
  selection: AreaBoundarySelection
): AreaBoundaryMatcher | null {
  const catalog = useSyncExternalStore(
    subscribePsgcCatalog,
    getPsgcCatalogSnapshot,
    getPsgcCatalogServerSnapshot
  );

  const { selectedRegion, selectedProvince, selectedCity, selectedBarangay } = selection;
  const hasAreaFilter =
    selectedRegion !== 'all' ||
    selectedProvince !== 'all' ||
    selectedCity !== 'all' ||
    selectedBarangay !== 'all';

  const normalizedSelection = useMemo<AreaBoundarySelection>(
    () => ({ selectedRegion, selectedProvince, selectedCity, selectedBarangay }),
    [selectedRegion, selectedProvince, selectedCity, selectedBarangay]
  );
  const key = hasAreaFilter ? areaBoundarySelectionKey(normalizedSelection) : '';

  useEffect(() => {
    if (!key || catalog) return;
    void loadPsgcCatalog();
  }, [key, catalog]);

  const [loaded, setLoaded] = useState<AreaBoundaryMatcher | null>(null);

  useEffect(() => {
    if (!key || !catalog) return;
    const controller = new AbortController();
    let cancelled = false;
    void loadAreaBoundaryMatcher(normalizedSelection, catalog, controller.signal).then(
      (matcher) => {
        if (cancelled) return;
        setLoaded(matcher && matcher.key === key ? matcher : null);
      }
    );
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [key, catalog, normalizedSelection]);

  return loaded && loaded.key === key ? loaded : null;
}
