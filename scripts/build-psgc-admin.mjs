#!/usr/bin/env node
/**
 * Generates the PSGC boundary assets consumed by `lib/geo/adminBoundary.ts`.
 *
 * Source: OCHA `cod-ab-phl` (Philippines administrative boundaries matched to PSA PSGC),
 * `phl_admin3.geojson` + `phl_admin4.geojson`. Those ship as CRS84 (WGS84 lon/lat) inside the
 * 111 MB GeoJSON release. The PSA-derived shapefile release is NOT usable directly: it is
 * EPSG:32651 (UTM Zone 51N) and this script fails loudly rather than emit a shifted map.
 *
 * Output (committed, deterministic, no timestamps in file bodies):
 *   public/psgc/manifest.json                  every LGU bbox + region table (~1,643 rows)
 *   public/psgc/adm3/<regionId>.json           LGU polygons of one region (geometry + code)
 *   public/psgc/adm4/<adm3PsgcCode>.json       one LGU's barangay polygons (code + name)
 *   public/psgc/names/<adm3PsgcCode>.json      one LGU's barangay names (code + name, no geometry)
 *
 * The `names/` index exists because the filter cascades (`hooks/useJurisdictionOptions.ts`) need
 * every barangay of one LGU without downloading that LGU's polygons: a few KB instead of the
 * 65-400 KB `adm4` feature collection the resolver reads.
 *
 * Size discipline: the browser only ever fetches the manifest, one region file and one LGU file,
 * so the caps are per file, not per country. If a cap is exceeded the tolerance escalates.
 *
 * Usage:
 *   node --max-old-space-size=8192 scripts/build-psgc-admin.mjs
 *   node --max-old-space-size=8192 scripts/build-psgc-admin.mjs --adm3 <path> --adm4 <path>
 */
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const DEFAULT_ADM3 = path.join(ROOT, 'data', 'psgc', 'geo', 'phl_admin3.geojson');
const DEFAULT_ADM4 = path.join(ROOT, 'data', 'psgc', 'geo', 'phl_admin4.geojson');
const OUT_DIR = path.join(ROOT, 'public', 'psgc');

// ~11 m / 22 m / 44 m / 88 m at the equator. Barangay borders are not surveyed to better than
// this anyway, and a coarser tolerance only widens the gap where a pin resolves to the LGU.
// LGU (adm3) polygons stay at the finest tolerance: they decide `city`, and a city file is a few
// hundred KB. Only the 42,049 barangay polygons escalate, because they carry the total size.
const ADM3_TOLERANCE_DEG = 0.0001;
const TOLERANCES_DEG = [0.0001, 0.0002, 0.0004, 0.0008];
const CAPS = {
  adm3FileBytes: 900 * 1024,
  adm4FileBytes: 400 * 1024,
  adm4TotalBytes: 24 * 1024 * 1024,
  namesFileBytes: 64 * 1024,
  manifestBytes: 400 * 1024,
};

/** Legacy app region ids that are not `REGION_<psgc code>`; everything else derives. */
const REGION_ID_OVERRIDES = new Map([
  ['PH04', 'REGION_4A'],
  ['PH13', 'NCR'],
  ['PH14', 'CAR'],
]);

const REGION_SHORT_NAME_OVERRIDES = new Map([
  ['PH13', 'NCR'],
  ['PH14', 'CAR'],
  ['PH19', 'BARMM'],
]);

function parseArgs(argv) {
  const args = { adm3: DEFAULT_ADM3, adm4: DEFAULT_ADM4 };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--adm3' && argv[i + 1]) args.adm3 = path.resolve(argv[i + 1]);
    if (argv[i] === '--adm4' && argv[i + 1]) args.adm4 = path.resolve(argv[i + 1]);
  }
  return args;
}

function regionIdFromSrcId(srcId) {
  const override = REGION_ID_OVERRIDES.get(srcId);
  if (override) return override;
  const padded = /^PH(\d{2})$/.exec(srcId);
  if (padded) return `REGION_${Number(padded[1])}`;
  return `REGION_X${srcId.replace(/[^A-Za-z0-9]/g, '')}`;
}

function regionShortName(srcId, name) {
  const override = REGION_SHORT_NAME_OVERRIDES.get(srcId);
  if (override) return override;
  const head = String(name || '')
    .replace(/\s*\([^)]*\)\s*$/, '')
    .trim();
  if (/^Region\b/i.test(head)) return head;
  const paren = /\(([^)]+)\)\s*$/.exec(String(name || ''));
  if (paren) return paren[1].trim();
  return head || srcId;
}

/** OCHA annotates capitals in the name field ("Cebu City (Capital)"); PSA does not. */
function cleanCityName(name) {
  return String(name || '')
    .replace(/\s*\((?:capital|capital city)\)\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * NCR has no province: OCHA's adm2 there is a legislative district ("Metropolitan Manila Second
 * District"). The app, the filter vocabulary and `0001_initial_schema.sql` all use "Metro Manila",
 * so that is what a citizen sees for the capital region.
 */
function provinceFor(regionId, adm2Name) {
  if (regionId === 'NCR') return 'Metro Manila';
  return String(adm2Name || '').trim();
}

/** Douglas–Peucker on one closed ring. Keeps the original ring when the result degenerates. */
function simplifyRing(ring, tolerance) {
  if (!Array.isArray(ring) || ring.length < 5) return ring;

  const points = ring.slice(0, ring.length - 1);
  if (points.length < 4) return ring;

  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];

  while (stack.length > 0) {
    const [first, last] = stack.pop();
    if (last <= first + 1) continue;

    const [x1, y1] = points[first];
    const [x2, y2] = points[last];
    const dx = x2 - x1;
    const dy = y2 - y1;
    const lenSq = dx * dx + dy * dy;

    let maxDistance = -1;
    let maxIndex = -1;
    for (let i = first + 1; i < last; i += 1) {
      const [x, y] = points[i];
      let distance;
      if (lenSq === 0) {
        distance = Math.hypot(x - x1, y - y1);
      } else {
        let t = ((x - x1) * dx + (y - y1) * dy) / lenSq;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        distance = Math.hypot(x - (x1 + t * dx), y - (y1 + t * dy));
      }
      if (distance > maxDistance) {
        maxDistance = distance;
        maxIndex = i;
      }
    }

    if (maxDistance > tolerance) {
      keep[maxIndex] = 1;
      stack.push([first, maxIndex], [maxIndex, last]);
    }
  }

  const out = [];
  for (let i = 0; i < points.length; i += 1) {
    if (keep[i]) out.push(points[i]);
  }
  if (out.length < 4) return ring;
  out.push([out[0][0], out[0][1]]);
  return out;
}

function roundCoordinate(value) {
  return Math.round(value * 1e5) / 1e5;
}

function roundRing(ring) {
  const rounded = ring.map((point) => [roundCoordinate(point[0]), roundCoordinate(point[1])]);
  // A ring whose rounded vertices collapse is unusable geometry: keep full precision instead.
  const distinct = new Set(rounded.slice(0, -1).map((point) => `${point[0]},${point[1]}`));
  return distinct.size < 4 ? ring.map((point) => [point[0], point[1]]) : rounded;
}

function simplifyGeometry(geometry, tolerance) {
  if (!geometry) return null;
  if (geometry.type === 'Polygon') {
    return {
      type: 'Polygon',
      coordinates: geometry.coordinates.map((ring) => roundRing(simplifyRing(ring, tolerance))),
    };
  }
  if (geometry.type === 'MultiPolygon') {
    return {
      type: 'MultiPolygon',
      coordinates: geometry.coordinates.map((polygon) =>
        polygon.map((ring) => roundRing(simplifyRing(ring, tolerance)))
      ),
    };
  }
  throw new Error(`Unsupported geometry type: ${geometry.type}`);
}

function bboxOf(geometry) {
  let minLng = Infinity;
  let minLat = Infinity;
  let maxLng = -Infinity;
  let maxLat = -Infinity;
  const rings =
    geometry.type === 'Polygon'
      ? geometry.coordinates
      : geometry.coordinates.flatMap((polygon) => polygon);
  for (const ring of rings) {
    for (const point of ring) {
      if (point[0] < minLng) minLng = point[0];
      if (point[0] > maxLng) maxLng = point[0];
      if (point[1] < minLat) minLat = point[1];
      if (point[1] > maxLat) maxLat = point[1];
    }
  }
  if (!Number.isFinite(minLng)) return null;
  return [
    roundCoordinate(minLng),
    roundCoordinate(minLat),
    roundCoordinate(maxLng),
    roundCoordinate(maxLat),
  ];
}

function writeJson(filePath, value) {
  writeFileSync(filePath, JSON.stringify(value), 'utf8');
  return statSync(filePath).size;
}

function firstCoordinate(geometry) {
  if (!geometry) return null;
  const first =
    geometry.type === 'Polygon'
      ? geometry.coordinates[0]?.[0]
      : geometry.coordinates[0]?.[0]?.[0];
  return Array.isArray(first) ? first : null;
}

/**
 * Guard against the PSA shapefile trap: those ship in EPSG:32651 (UTM 51N) and would place every
 * barangay thousands of kilometres away without any error. Fail loudly instead.
 */
function assertWgs84(collection, label) {
  let outside = 0;
  let checked = 0;
  for (const feature of collection.features) {
    const point = firstCoordinate(feature.geometry);
    if (!point) continue;
    checked += 1;
    const [lng, lat] = point;
    if (lng < 114 || lng > 127 || lat < 4.4 || lat > 21.4) outside += 1;
  }
  if (checked === 0) throw new Error(`${label}: no usable coordinates.`);
  if (outside > 0) {
    throw new Error(
      `${label}: ${outside}/${checked} features fall outside the Philippine WGS84 envelope. ` +
        'Reproject to EPSG:4326 first — the PSA `PH_Adm*` shapefiles ship in EPSG:32651.'
    );
  }
}

function buildRegions(adm3Features) {
  const regionBySrcId = new Map();
  for (const feature of adm3Features) {
    const props = feature.properties || {};
    if (!props.adm1_srcid || regionBySrcId.has(props.adm1_srcid)) continue;
    regionBySrcId.set(props.adm1_srcid, {
      srcId: props.adm1_srcid,
      id: regionIdFromSrcId(props.adm1_srcid),
      name: props.adm1_name || props.adm1_srcid,
      shortName: regionShortName(props.adm1_srcid, props.adm1_name),
      bbox: null,
    });
  }
  return regionBySrcId;
}

function build(tolerance) {
  const args = CLI;
  process.stdout.write(`[psgc] adm3 ${args.adm3}\n`);
  const adm3 = JSON.parse(readFileSync(args.adm3, 'utf8'));
  assertWgs84(adm3, 'adm3');

  const regionBySrcId = buildRegions(adm3.features);
  const orderedSrcIds = [...regionBySrcId.keys()].sort();
  const regions = orderedSrcIds.map((srcId) => regionBySrcId.get(srcId));
  const regionIndexBySrcId = new Map(orderedSrcIds.map((srcId, index) => [srcId, index]));

  const cities = [];
  const regionFeatures = new Map();

  for (const feature of adm3.features) {
    const props = feature.properties || {};
    const code = props.adm3_srcid;
    const regionIndex = regionIndexBySrcId.get(props.adm1_srcid);
    if (!code || regionIndex === undefined) continue;

    const geometry = simplifyGeometry(feature.geometry, ADM3_TOLERANCE_DEG);
    const bbox = geometry ? bboxOf(geometry) : null;
    if (!geometry || !bbox) continue;

    cities.push({
      code,
      name: cleanCityName(props.adm3_name) || code,
      province: provinceFor(regions[regionIndex].id, props.adm2_name),
      ri: regionIndex,
      bbox,
    });

    if (!regionFeatures.has(regionIndex)) regionFeatures.set(regionIndex, []);
    regionFeatures.get(regionIndex).push({ type: 'Feature', properties: { code }, geometry });

    const region = regions[regionIndex];
    region.bbox = region.bbox
      ? [
          Math.min(region.bbox[0], bbox[0]),
          Math.min(region.bbox[1], bbox[1]),
          Math.max(region.bbox[2], bbox[2]),
          Math.max(region.bbox[3], bbox[3]),
        ]
      : bbox;
  }
  adm3.features = [];

  process.stdout.write(`[psgc] adm4 ${args.adm4}\n`);
  const adm4 = JSON.parse(readFileSync(args.adm4, 'utf8'));
  assertWgs84(adm4, 'adm4');

  const barangayGroups = new Map();
  for (const feature of adm4.features) {
    const props = feature.properties || {};
    const cityCode = props.adm3_srcid;
    const code = props.adm4_srcid;
    const name = props.adm4_name;
    if (!cityCode || !code || !name) continue;

    const geometry = simplifyGeometry(feature.geometry, tolerance);
    if (!geometry) continue;

    if (!barangayGroups.has(cityCode)) barangayGroups.set(cityCode, []);
    barangayGroups.get(cityCode).push({ type: 'Feature', properties: { code, name }, geometry });
  }
  adm4.features = [];

  rmSync(OUT_DIR, { recursive: true, force: true });
  mkdirSync(path.join(OUT_DIR, 'adm3'), { recursive: true });
  mkdirSync(path.join(OUT_DIR, 'adm4'), { recursive: true });
  mkdirSync(path.join(OUT_DIR, 'names'), { recursive: true });

  let maxAdm3Bytes = 0;
  for (let index = 0; index < regions.length; index += 1) {
    const region = regions[index];
    const features = (regionFeatures.get(index) || []).sort((a, b) =>
      a.properties.code.localeCompare(b.properties.code)
    );
    region.bytes = writeJson(path.join(OUT_DIR, 'adm3', `${region.id}.json`), {
      type: 'FeatureCollection',
      features,
    });
    region.cityCount = features.length;
    maxAdm3Bytes = Math.max(maxAdm3Bytes, region.bytes);
  }

  let maxAdm4Bytes = 0;
  let adm4TotalBytes = 0;
  let maxNamesBytes = 0;
  let barangayCount = 0;
  for (const [cityCode, features] of barangayGroups) {
    features.sort((a, b) => a.properties.code.localeCompare(b.properties.code));
    barangayCount += features.length;
    const bytes = writeJson(path.join(OUT_DIR, 'adm4', `${cityCode}.json`), {
      type: 'FeatureCollection',
      features,
    });
    const namesBytes = writeJson(
      path.join(OUT_DIR, 'names', `${cityCode}.json`),
      features.map((feature) => ({
        code: feature.properties.code,
        name: feature.properties.name,
      }))
    );
    maxAdm4Bytes = Math.max(maxAdm4Bytes, bytes);
    maxNamesBytes = Math.max(maxNamesBytes, namesBytes);
    adm4TotalBytes += bytes;
  }

  const manifestBytes = writeJson(path.join(OUT_DIR, 'manifest.json'), {
    version: 1,
    source: 'OCHA cod-ab-phl (PSA PSGC), CRS84',
    adm3ToleranceDeg: ADM3_TOLERANCE_DEG,
    adm4ToleranceDeg: tolerance,
    regions: regions.map((region) => ({
      id: region.id,
      name: region.name,
      shortName: region.shortName,
      bbox: region.bbox,
    })),
    cities: cities.sort((a, b) => a.code.localeCompare(b.code)),
  });

  return {
    tolerance,
    regions: regions.length,
    cities: cities.length,
    barangays: barangayCount,
    adm3Files: regions.length,
    adm4Files: barangayGroups.size,
    maxAdm3Bytes,
    maxAdm4Bytes,
    maxNamesBytes,
    adm4TotalBytes,
    manifestBytes,
    ok:
      maxAdm3Bytes <= CAPS.adm3FileBytes &&
      maxAdm4Bytes <= CAPS.adm4FileBytes &&
      maxNamesBytes <= CAPS.namesFileBytes &&
      adm4TotalBytes <= CAPS.adm4TotalBytes &&
      manifestBytes <= CAPS.manifestBytes,
  };
}

function kb(bytes) {
  return `${(bytes / 1024).toFixed(0)} KB`;
}

const CLI = parseArgs(process.argv.slice(2));

let finalReport = null;
for (const tolerance of TOLERANCES_DEG) {
  finalReport = build(tolerance);
  process.stdout.write(
    `[psgc] tolerance=${tolerance} cities=${finalReport.cities} barangays=${finalReport.barangays} ` +
      `regionFiles=${finalReport.adm3Files} (max ${kb(finalReport.maxAdm3Bytes)}) ` +
      `barangayFiles=${finalReport.adm4Files} (max ${kb(finalReport.maxAdm4Bytes)}, ` +
      `names max ${kb(finalReport.maxNamesBytes)}, ` +
      `total ${(finalReport.adm4TotalBytes / (1024 * 1024)).toFixed(1)} MB) ` +
      `manifest=${kb(finalReport.manifestBytes)}\n`
  );
  if (finalReport.ok) break;
  process.stdout.write('[psgc] caps exceeded, escalating simplification tolerance\n');
}

if (!finalReport?.ok) {
  console.error('[psgc] FAILED: assets still exceed the caps after the coarsest tolerance.');
  process.exit(1);
}

process.stdout.write('[psgc] done\n');
