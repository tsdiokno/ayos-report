'use client';

import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import {
  getCatalogCity,
  getCatalogRegion,
  getPsgcCatalogServerSnapshot,
  getPsgcCatalogSnapshot,
  listBarangayOptions,
  listCitiesForProvince,
  listCitiesForRegion,
  listProvincesForRegion,
  loadPsgcCatalog,
  provinceNameFromKey,
  regionHasProvinceTier,
  subscribePsgcCatalog,
  type PsgcBarangayOption,
} from '@/lib/geo/psgcCatalog';

export interface JurisdictionOption {
  value: string;
  label: string;
}

export interface JurisdictionOptionsState {
  regions: JurisdictionOption[];
  provinces: JurisdictionOption[];
  cities: JurisdictionOption[];
  barangays: JurisdictionOption[];
  /** True while the manifest-backed catalog is being read (Region → City options are pending). */
  isCatalogLoading: boolean;
  isLoadingBarangays: boolean;
  /** False for NCR (and any one-province region): the cascade skips the Province select. */
  hasProvinceTier: boolean;
  selectedRegionLabel: string | null;
  selectedProvinceLabel: string | null;
  selectedCityLabel: string | null;
}

interface UseJurisdictionOptionsParams {
  /** The drawer (or a saved view that needs labels) is on screen: load the catalog once. */
  enabled: boolean;
  selectedRegion: string;
  selectedProvince: string;
  /** PSGC adm3 code of the selected LGU, or `'all'`. */
  selectedCity: string;
}

/**
 * Cascading option lists for the filter drawer, derived from the same PSGC catalog the pin
 * resolver reads (`lib/geo/psgcCatalog.ts`). Nothing loads until `enabled` turns true, and
 * barangays are fetched only for the one selected LGU (a few KB, never the polygon file).
 */
export function useJurisdictionOptions({
  enabled,
  selectedRegion,
  selectedProvince,
  selectedCity,
}: UseJurisdictionOptionsParams): JurisdictionOptionsState {
  const catalog = useSyncExternalStore(
    subscribePsgcCatalog,
    getPsgcCatalogSnapshot,
    getPsgcCatalogServerSnapshot
  );
  const isCatalogLoading = enabled && catalog === null;

  useEffect(() => {
    if (!enabled || catalog) return;
    void loadPsgcCatalog();
  }, [enabled, catalog]);

  // The loaded rows are tagged with the LGU they belong to, so a city change reads as "loading"
  // without an effect that resets state synchronously.
  const [barangayState, setBarangayState] = useState<{
    cityCode: string;
    rows: PsgcBarangayOption[];
  } | null>(null);

  useEffect(() => {
    if (!enabled || selectedCity === 'all') return;
    const controller = new AbortController();
    let cancelled = false;
    void listBarangayOptions(selectedCity, controller.signal).then((rows) => {
      if (cancelled) return;
      setBarangayState({ cityCode: selectedCity, rows });
    });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [enabled, selectedCity]);

  const barangays = useMemo<PsgcBarangayOption[]>(
    () =>
      enabled && selectedCity !== 'all' && barangayState?.cityCode === selectedCity
        ? barangayState.rows
        : [],
    [enabled, selectedCity, barangayState]
  );
  const isLoadingBarangays =
    enabled && selectedCity !== 'all' && barangayState?.cityCode !== selectedCity;

  const hasProvinceTier = Boolean(
    catalog && selectedRegion !== 'all' && regionHasProvinceTier(catalog, selectedRegion)
  );

  const regions = useMemo<JurisdictionOption[]>(
    () => (catalog ? catalog.regions.map((r) => ({ value: r.id, label: r.name })) : []),
    [catalog]
  );

  const provinces = useMemo<JurisdictionOption[]>(
    () =>
      catalog && selectedRegion !== 'all' && hasProvinceTier
        ? listProvincesForRegion(catalog, selectedRegion).map((p) => ({
            value: p.key,
            label: p.name,
          }))
        : [],
    [catalog, selectedRegion, hasProvinceTier]
  );

  const cities = useMemo<JurisdictionOption[]>(() => {
    if (!catalog || selectedRegion === 'all') return [];
    const list = hasProvinceTier
      ? selectedProvince === 'all'
        ? []
        : listCitiesForProvince(catalog, selectedProvince)
      : listCitiesForRegion(catalog, selectedRegion);
    return list.map((c) => ({ value: c.code, label: c.name }));
  }, [catalog, selectedRegion, selectedProvince, hasProvinceTier]);

  const barangayOptions = useMemo<JurisdictionOption[]>(
    () => barangays.map((b) => ({ value: b.name, label: b.name })),
    [barangays]
  );

  return {
    regions,
    provinces,
    cities,
    barangays: barangayOptions,
    isCatalogLoading,
    isLoadingBarangays,
    hasProvinceTier,
    selectedRegionLabel:
      selectedRegion === 'all'
        ? null
        : (catalog && getCatalogRegion(catalog, selectedRegion)?.name) || selectedRegion,
    selectedProvinceLabel:
      selectedProvince === 'all' ? null : provinceNameFromKey(selectedProvince),
    selectedCityLabel:
      selectedCity === 'all'
        ? null
        : (catalog && getCatalogCity(catalog, selectedCity)?.name) || selectedCity,
  };
}
