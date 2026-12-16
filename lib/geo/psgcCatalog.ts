/**
 * The one read model over the PSGC boundary assets (`public/psgc/`), shared by the pin resolver
 * (`lib/geo/adminBoundary.ts`) and the filter cascades (`hooks/useJurisdictionOptions.ts`).
 *
 * Why this exists: the filter dropdowns used to read the curated `lib/phLocations.ts` list — four
 * regions, a handful of cities and district labels that the mapping side deliberately rejects as
 * a barangay answer. One source means the options a citizen filters by are the same units a pin
 * resolves to (same ids, same codes, same names).
 *
 * Cost model: the manifest is the only document needed for Region → Province → City (196 KB,
 * already fetched and cached by the resolver for a pin); barangays come from the committed
 * geometry-free `names/<cityCode>.json` (a few KB, per selected LGU). Neither is fetched until
 * the filter drawer opens.
 *
 * Failure mode: every selector resolves and an unavailable asset answers empty options; the
 * cascade fails open to "All", never to invented places.
 */
import {
  fetchPsgcDocument,
  type PsgcManifest,
  type PsgcManifestCity,
} from '@/lib/geo/adminBoundary';
import { PSGC_ASSET_BASE_PATH } from '@/lib/constants';
import { createExternalStore } from '@/lib/externalStore';

export interface PsgcCatalogRegion {
  id: string;
  name: string;
  shortName: string;
}

export interface PsgcCatalogProvince {
  /** Scoped by region: province names repeat across regions, and the manifest has no adm2 code. */
  key: string;
  name: string;
  regionId: string;
}

export interface PsgcCatalogCity {
  code: string;
  name: string;
  province: string;
  provinceKey: string;
  regionId: string;
}

export interface PsgcCatalog {
  regions: PsgcCatalogRegion[];
  provincesByRegion: Record<string, PsgcCatalogProvince[]>;
  citiesByRegion: Record<string, PsgcCatalogCity[]>;
  citiesByProvince: Record<string, PsgcCatalogCity[]>;
  regionById: Record<string, PsgcCatalogRegion>;
  cityByCode: Record<string, PsgcCatalogCity>;
}

export interface PsgcBarangayOption {
  code: string;
  name: string;
}

/**
 * The pseudo-regions OCHA carries for maritime features (Scarborough Reef, Spratly Islands). They
 * have no LGUs a citizen can filter by, so they stay out of the catalog.
 */
const PSEUDO_REGION_PATTERN = /^REGION_X/;

const PROVINCE_KEY_SEPARATOR = ':';

let catalogPromise: Promise<PsgcCatalog> | null = null;
const catalogStore = createExternalStore<PsgcCatalog | null>(null);

function emptyCatalog(): PsgcCatalog {
  return {
    regions: [],
    provincesByRegion: {},
    citiesByRegion: {},
    citiesByProvince: {},
    regionById: {},
    cityByCode: {},
  };
}

function provinceKeyOf(regionId: string, provinceName: string): string {
  return `${regionId}${PROVINCE_KEY_SEPARATOR}${provinceName}`;
}

/** The province name inside a composite key (`REGION_4A:Rizal` → `Rizal`). */
export function provinceNameFromKey(key: string): string {
  if (!key) return '';
  const index = key.indexOf(PROVINCE_KEY_SEPARATOR);
  return index >= 0 ? key.slice(index + PROVINCE_KEY_SEPARATOR.length) : key;
}

/** Case/diacritic-insensitive comparison key for report-vs-catalog name fallbacks. */
export function normalizePlaceName(value: string | null | undefined): string {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * City-name comparison key: PSGC says "City of Pasig", older records say "Pasig City". Both
 * reduce to "pasig" so a legacy report without `cityCode` still matches its LGU.
 */
export function cityNameMatchKey(value: string | null | undefined): string {
  return normalizePlaceName(value)
    .replace(/^city of\s+/, '')
    .replace(/\s+city$/, '')
    .trim();
}

function buildCatalog(manifest: PsgcManifest): PsgcCatalog {
  const catalog = emptyCatalog();

  const regionIndexToRegion = new Map<number, PsgcCatalogRegion>();
  manifest.regions.forEach((region, index) => {
    if (!region?.id || PSEUDO_REGION_PATTERN.test(region.id)) return;
    const entry: PsgcCatalogRegion = {
      id: region.id,
      name: region.name || region.shortName || region.id,
      shortName: region.shortName || region.name || region.id,
    };
    catalog.regions.push(entry);
    catalog.regionById[entry.id] = entry;
    regionIndexToRegion.set(index, entry);
  });

  for (const rawCity of manifest.cities as PsgcManifestCity[]) {
    const region = regionIndexToRegion.get(rawCity.ri);
    if (!region || !rawCity.code || !rawCity.name) continue;
    const province = String(rawCity.province || '').trim();
    const provinceKey = province ? provinceKeyOf(region.id, province) : '';
    const city: PsgcCatalogCity = {
      code: rawCity.code,
      name: rawCity.name,
      province,
      provinceKey,
      regionId: region.id,
    };
    (catalog.citiesByRegion[region.id] ||= []).push(city);
    catalog.cityByCode[city.code] = city;
    if (!provinceKey) continue;
    (catalog.citiesByProvince[provinceKey] ||= []).push(city);
    const regionProvinces = (catalog.provincesByRegion[region.id] ||= []);
    if (!regionProvinces.some((existing) => existing.key === provinceKey)) {
      regionProvinces.push({ key: provinceKey, name: province, regionId: region.id });
    }
  }

  const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);
  // NCR first (the capital region, and the legacy list's leading entry), then alphabetical.
  const regionOrder = (a: { id: string; name: string }, b: { id: string; name: string }) => {
    if (a.id === 'NCR' && b.id !== 'NCR') return -1;
    if (b.id === 'NCR' && a.id !== 'NCR') return 1;
    return a.name.localeCompare(b.name);
  };
  catalog.regions.sort(regionOrder);
  for (const list of Object.values(catalog.provincesByRegion)) list.sort(byName);
  for (const list of Object.values(catalog.citiesByRegion)) list.sort(byName);
  for (const list of Object.values(catalog.citiesByProvince)) list.sort(byName);

  return catalog;
}

export async function loadPsgcCatalog(callerSignal?: AbortSignal): Promise<PsgcCatalog> {
  if (!catalogPromise) {
    catalogPromise = fetchPsgcDocument<PsgcManifest>(
      `${PSGC_ASSET_BASE_PATH}/manifest.json`,
      callerSignal
    ).then((manifest) => {
      if (!manifest || !Array.isArray(manifest.cities) || !Array.isArray(manifest.regions)) {
        return emptyCatalog();
      }
      return buildCatalog(manifest);
    });
  }
  try {
    const catalog = await catalogPromise;
    catalogStore.update((current) => (current === catalog ? current : catalog));
    return catalog;
  } catch {
    catalogPromise = null;
    return emptyCatalog();
  }
}

/**
 * The catalog once a filter cascade has populated it; `null` before that. A non-`all` city or
 * province filter can only have been chosen through the cascade, so the sync lookup is always
 * warm by the time the matcher needs it.
 */
export function getLoadedPsgcCatalog(): PsgcCatalog | null {
  return catalogStore.getSnapshot();
}

/** `useSyncExternalStore` seam for `hooks/useJurisdictionOptions.ts`. */
export function subscribePsgcCatalog(listener: () => void): () => void {
  return catalogStore.subscribe(listener);
}

/** Server snapshot is `null`: the catalog is only ever read on the client (drawer is ssr:false). */
export function getPsgcCatalogSnapshot(): PsgcCatalog | null {
  return catalogStore.getSnapshot();
}

export function getPsgcCatalogServerSnapshot(): PsgcCatalog | null {
  return null;
}

export function listProvincesForRegion(
  catalog: PsgcCatalog,
  regionId: string
): PsgcCatalogProvince[] {
  if (!regionId || regionId === 'all') return [];
  return catalog.provincesByRegion[regionId] || [];
}

/**
 * A region with zero or one distinct province has no meaningful province tier (NCR is the real
 * case: every LGU carries OCHA's synthetic "Metro Manila" province). The cascade then goes
 * Region → City directly.
 */
export function regionHasProvinceTier(catalog: PsgcCatalog, regionId: string): boolean {
  return listProvincesForRegion(catalog, regionId).length > 1;
}

export function listCitiesForRegion(
  catalog: PsgcCatalog,
  regionId: string
): PsgcCatalogCity[] {
  if (!regionId || regionId === 'all') return [];
  return catalog.citiesByRegion[regionId] || [];
}

export function listCitiesForProvince(
  catalog: PsgcCatalog,
  provinceKey: string
): PsgcCatalogCity[] {
  if (!provinceKey || provinceKey === 'all') return [];
  return catalog.citiesByProvince[provinceKey] || [];
}

export function getCatalogCity(
  catalog: PsgcCatalog,
  cityCode: string
): PsgcCatalogCity | undefined {
  return catalog.cityByCode[cityCode];
}

export function getCatalogRegion(
  catalog: PsgcCatalog,
  regionId: string
): PsgcCatalogRegion | undefined {
  return catalog.regionById[regionId];
}

/** Legacy-report fallback: a report without `cityCode` in this run still matches by city name. */
export function findCatalogCityByName(
  catalog: PsgcCatalog,
  cityName: string
): PsgcCatalogCity | undefined {
  const needle = cityNameMatchKey(cityName);
  if (!needle) return undefined;
  return Object.values(catalog.cityByCode).find(
    (city) => cityNameMatchKey(city.name) === needle
  );
}

/** The official barangay list of one LGU, from the geometry-free `names/` index. */
export async function listBarangayOptions(
  cityCode: string,
  callerSignal?: AbortSignal
): Promise<PsgcBarangayOption[]> {
  if (!cityCode) return [];
  const rows = await fetchPsgcDocument<PsgcBarangayOption[]>(
    `${PSGC_ASSET_BASE_PATH}/names/${encodeURIComponent(cityCode)}.json`,
    callerSignal
  );
  if (!Array.isArray(rows)) return [];
  return rows
    .filter((row) => row && row.code && row.name)
    .map((row) => ({ code: String(row.code), name: String(row.name) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
