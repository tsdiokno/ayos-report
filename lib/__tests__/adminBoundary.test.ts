import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  clearPsgcCachesForTests,
  listBarangaysForCity,
  mergeLocationLayers,
  resolveAdminBoundary,
} from '@/lib/geo/adminBoundary';
import {
  loadAreaBoundaryMatcher,
  planAreaBoundaryFilter,
  type AreaBoundarySelection,
} from '@/lib/geo/psgcAreaFilter';
import { loadPsgcCatalog } from '@/lib/geo/psgcCatalog';

/**
 * Exercises the real generated assets in `public/psgc/`. The expectations below were confirmed
 * against Nominatim's own answers for the same pins, which is exactly the disagreement this module
 * exists to settle: for Cubao OSM reports "Cubao" (a district) and PSGC reports Socorro.
 */
const ASSET_ROOT = path.join(process.cwd(), 'public');

beforeAll(() => {
  vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const relativePath = new URL(url, 'https://app.local').pathname.replace(/^\//, '');
    try {
      const body = readFileSync(path.join(ASSET_ROOT, relativePath), 'utf8');
      return new Response(body, { status: 200, headers: { 'content-type': 'application/json' } });
    } catch {
      return new Response('not found', { status: 404 });
    }
  });
});

afterAll(() => {
  vi.unstubAllGlobals();
});

beforeEach(() => {
  clearPsgcCachesForTests();
});

describe('resolveAdminBoundary against the PSGC assets', () => {
  it('resolves Cubao to Socorro, not the OSM district name', async () => {
    const resolved = await resolveAdminBoundary(14.6196, 121.0531);
    expect(resolved.adminSource).toBe('psgc');
    expect(resolved.city).toBe('Quezon City');
    expect(resolved.cityCode).toBe('PH1307404');
    expect(resolved.barangay).toBe('Socorro');
    expect(resolved.province).toBe('Metro Manila');
    expect(resolved.regionId).toBe('NCR');
    expect(resolved.region).toBe('NCR');
  });

  it('resolves a border pin to the LGU that actually contains it', async () => {
    const resolved = await resolveAdminBoundary(14.606, 121.039);
    expect(resolved.city).toBe('City of San Juan');
    expect(resolved.barangay).toBe('Greenhills');
  });

  it('resolves outside the capital region without a district name leaking into province', async () => {
    const malolos = await resolveAdminBoundary(14.8443, 120.8114);
    expect(malolos.city).toBe('City of Malolos');
    expect(malolos.province).toBe('Bulacan');
    expect(malolos.regionId).toBe('REGION_3');
    expect(malolos.barangay).toBe('Liang');

    const cebu = await resolveAdminBoundary(10.33, 123.9);
    expect(cebu.city).toBe('Cebu City');
    expect(cebu.regionId).toBe('REGION_7');
    expect(cebu.barangay).toContain('Lahug');
  });

  it('reports unknown instead of a neighbour when the point is outside the Philippines', async () => {
    const resolved = await resolveAdminBoundary(40.7128, -74.006);
    expect(resolved.adminSource).toBe('unknown');
    expect(resolved.barangay).toBe('');
    expect(resolved.city).toBe('');
    expect(resolved.regionId).toBe('');
  });

  it('lists the official barangay vocabulary of a resolved LGU', async () => {
    const names = await listBarangaysForCity('PH1307404');
    expect(names.length).toBeGreaterThan(50);
    expect(names.map((entry) => entry.name)).toContain('Socorro');
  });
});

describe('area boundary matcher against the PSGC assets', () => {
  const areaSelection = (
    overrides: Partial<AreaBoundarySelection>
  ): AreaBoundarySelection => ({
    selectedRegion: 'all',
    selectedProvince: 'all',
    selectedCity: 'all',
    selectedBarangay: 'all',
    ...overrides,
  });

  // The Cubao pin resolves to Socorro, Quezon City; the Greenhills pin to San Juan.
  const CUBAO = { lat: 14.6196, lng: 121.0531 };
  const GREENHILLS = { lat: 14.606, lng: 121.039 };
  const MALOLOS = { lat: 14.8443, lng: 120.8114 };
  const FAIRVIEW = { lat: 14.7073, lng: 121.0695 };

  it('matches a point to the LGU polygon that actually contains it', async () => {
    const catalog = await loadPsgcCatalog();
    const quezonCity = await loadAreaBoundaryMatcher(
      areaSelection({ selectedRegion: 'NCR', selectedCity: 'PH1307404' }),
      catalog
    );
    expect(quezonCity).not.toBeNull();
    expect(quezonCity!.matches(CUBAO.lat, CUBAO.lng)).toBe(true);
    // The Greenhills pin is inside San Juan: a mislabeled readout naming Quezon City
    // does not make it a Quezon City report.
    expect(quezonCity!.matches(GREENHILLS.lat, GREENHILLS.lng)).toBe(false);
  });

  it('scopes a barangay selection to that barangay polygon inside the selected LGU', async () => {
    const catalog = await loadPsgcCatalog();
    const socorro = await loadAreaBoundaryMatcher(
      areaSelection({
        selectedRegion: 'NCR',
        selectedCity: 'PH1307404',
        selectedBarangay: 'Socorro',
      }),
      catalog
    );
    expect(socorro).not.toBeNull();
    expect(socorro!.matches(CUBAO.lat, CUBAO.lng)).toBe(true);
    // Fairview is still Quezon City, but not Socorro.
    expect(socorro!.matches(FAIRVIEW.lat, FAIRVIEW.lng)).toBe(false);
  });

  it('matches a province selection against the union of its LGU polygons', async () => {
    const catalog = await loadPsgcCatalog();
    const bulacan = await loadAreaBoundaryMatcher(
      areaSelection({ selectedRegion: 'REGION_3', selectedProvince: 'REGION_3:Bulacan' }),
      catalog
    );
    expect(bulacan).not.toBeNull();
    expect(bulacan!.matches(MALOLOS.lat, MALOLOS.lng)).toBe(true);
    expect(bulacan!.matches(CUBAO.lat, CUBAO.lng)).toBe(false);
  });

  it('matches a region selection against every LGU polygon in the region', async () => {
    const catalog = await loadPsgcCatalog();
    const ncr = await loadAreaBoundaryMatcher(
      areaSelection({ selectedRegion: 'NCR' }),
      catalog
    );
    expect(ncr).not.toBeNull();
    expect(ncr!.matches(CUBAO.lat, CUBAO.lng)).toBe(true);
    expect(ncr!.matches(MALOLOS.lat, MALOLOS.lng)).toBe(false);
  });

  it('declines to plan a selection the catalog cannot place', async () => {
    const catalog = await loadPsgcCatalog();
    expect(planAreaBoundaryFilter(areaSelection({}), catalog)).toBeNull();
    // A barangay without its parent city cannot name an adm4 document.
    expect(
      planAreaBoundaryFilter(
        areaSelection({ selectedRegion: 'NCR', selectedBarangay: 'Socorro' }),
        catalog
      )
    ).toBeNull();
    expect(
      planAreaBoundaryFilter(areaSelection({ selectedCity: 'PH0000000' }), catalog)
    ).toBeNull();
    expect(planAreaBoundaryFilter(areaSelection({ selectedRegion: 'NCR' }), null)).toBeNull();
  });
});

describe('mergeLocationLayers precedence', () => {
  const admin = {
    adminSource: 'psgc' as const,
    barangay: 'Socorro',
    barangayCode: 'PH1307404003',
    city: 'Quezon City',
    cityCode: 'PH1307404',
    province: 'Metro Manila',
    regionId: 'NCR',
    region: 'NCR',
    ms: 3,
  };

  it('never takes a barangay from OpenStreetMap', () => {
    const merged = mergeLocationLayers({
      osm: { barangay: 'Cubao', city: 'Quezon City', street: 'Aurora Blvd' },
    });
    expect(merged.barangay).toBe('');
    expect(merged.barangaySource).toBe('unknown');
    // The city and street are still OSM's: those layers are trustworthy.
    expect(merged.city).toBe('Quezon City');
    expect(merged.street).toBe('Aurora Blvd');
  });

  it('prefers PSGC over OSM and keeps Nominatim for street and road class', () => {
    const merged = mergeLocationLayers({
      admin,
      osm: {
        barangay: 'Cubao',
        city: 'Quezon City',
        street: 'Aurora Blvd',
        roadClass: 'city_arterial',
      },
    });
    expect(merged.barangay).toBe('Socorro');
    expect(merged.barangaySource).toBe('psgc');
    expect(merged.street).toBe('Aurora Blvd');
    expect(merged.roadClass).toBe('city_arterial');
    expect(merged.province).toBe('Metro Manila');
  });

  it('lets a citizen correction win and never overwrites it with a polygon result', () => {
    const merged = mergeLocationLayers({ citizen: { barangay: 'Batasan Hills' }, admin });
    expect(merged.barangay).toBe('Batasan Hills');
    expect(merged.barangaySource).toBe('citizen');
  });

  it('ignores a stale OUTSIDE_PH region from the OSM layer', () => {
    const merged = mergeLocationLayers({ osm: { regionId: 'OUTSIDE_PH', city: 'Quezon City' } });
    expect(merged.regionId).toBe('');
  });

  it('does not accept a barangay from an unresolved admin layer', () => {
    const merged = mergeLocationLayers({
      admin: { ...admin, adminSource: 'unknown' },
    });
    expect(merged.barangay).toBe('');
    expect(merged.barangaySource).toBe('unknown');
  });
});
