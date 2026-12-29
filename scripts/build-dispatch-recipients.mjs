#!/usr/bin/env node
/**
 * Generates `lib/reportDispatch/recipients.data.ts` from two data sources:
 *
 * - `data/agency-contacts.json` — the human-maintained registry whose verification metadata
 *   (status, contact page, source quote) the weekly refresh workflow
 *   (`.github/workflows/agency-contacts.yml`) edits through a reviewed pull request. Only
 *   entries with `status: "active"` reach the runtime table.
 * - `data/philippines_lgus_email.csv` — the city × issue-category LGU contact matrix. Populated
 *   cells are emitted as `scope: "city"` rows carrying `categories`; blank cells emit nothing so
 *   routing falls through to the registry/agency/default chain. City names resolve to PSGC
 *   `cityCode`/province/region from `public/psgc/manifest.json`.
 *
 * The Worker never parses a data file at runtime, so the jurisdiction table stays compiled into
 * the bundle. Same shape as `public/psgc/` and `lib/appleSplashImages.ts`: generated, committed
 * output that changes only when a source changes, so nothing runs during dev/build/deploy.
 *
 * Usage:
 *   node scripts/build-dispatch-recipients.mjs           (write the generated file)
 *   node scripts/build-dispatch-recipients.mjs --check   (exit 1 when the file is stale)
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const registryPath = join(root, 'data', 'agency-contacts.json');
const lguMatrixPath = join(root, 'data', 'philippines_lgus_email.csv');
const psgcManifestPath = join(root, 'public', 'psgc', 'manifest.json');
const outputPath = join(root, 'lib', 'reportDispatch', 'recipients.data.ts');

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SCOPES = ['city', 'province', 'region', 'national', 'utility'];
const STATUSES = ['unverified', 'active', 'needs_check'];
const ISSUE_CATEGORIES = [
  'roads_potholes',
  'spaghetti_wires',
  'flooding_drainage',
  'garbage_sanitation',
  'streetlights_power',
  'public_transit',
  'water_leaks',
  'sidewalk_hazards',
  'illegal_parking_obstruction',
  'encroachment_easement',
  'traffic_signals_signs',
  'bridges_structures',
  'fallen_trees_vegetation',
  'environmental_pollution',
];
const LGU_MATRIX_REQUIRED_COLUMNS = [
  'Region',
  'Province',
  'City_or_Municipality',
  'Type',
  ...ISSUE_CATEGORIES,
];
// The generated table types `agencyIds` as `AgencyId[]`, so an unknown id fails `pnpm check`.
// Listing them here turns a typo into a build error with a readable message instead.
const AGENCY_IDS = [
  'LGU_BARANGAY',
  'PROVINCIAL_LGU',
  'MMDA',
  'DPWH',
  'DENR_EMB',
  'DOTR_LTFRB',
  'TELCO_DICT',
  'BFP_PNP',
  'MERALCO_COOP',
  'MWSS_WATER',
];

function fail(errors) {
  console.error('agency-contacts: registry is invalid:');
  for (const error of errors) console.error(`  - ${error}`);
  process.exit(1);
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function optionalText(entry, key, where, errors) {
  const value = entry[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') {
    errors.push(`${where}.${key} must be a string`);
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed || undefined;
}

function readRegistry() {
  let raw;
  try {
    raw = readFileSync(registryPath, 'utf8');
  } catch (err) {
    fail([`cannot read ${registryPath}: ${err.message}`]);
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    fail([`${registryPath} is not valid JSON: ${err.message}`]);
  }
  if (!Array.isArray(parsed)) fail(['the registry root must be a JSON array']);
  return parsed;
}

function normalizePlaceName(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** Matches PSGC "City of X" / "X City" / "X (Alias)" against the matrix's shorter labels. */
function cityMatchKey(value) {
  return normalizePlaceName(value)
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(city|municipality) of\s+/, '')
    .replace(/\s+city$/, '')
    .trim();
}

function parseCsvRows(text) {
  const source = String(text || '').replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (inQuotes) {
      if (ch === '"') {
        if (source[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else if (ch !== '\r') {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((cells) => cells.some((value) => value.trim() !== ''));
}

function readLguMatrixRows() {
  let raw;
  try {
    raw = readFileSync(lguMatrixPath, 'utf8');
  } catch (err) {
    fail([`cannot read ${lguMatrixPath}: ${err.message}`]);
  }
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(psgcManifestPath, 'utf8'));
  } catch (err) {
    fail([`cannot read ${psgcManifestPath}: ${err.message}`]);
  }

  const csvRows = parseCsvRows(raw);
  if (csvRows.length === 0) fail([`${lguMatrixPath} is empty`]);
  const header = csvRows[0].map((value) => value.trim());
  const missing = LGU_MATRIX_REQUIRED_COLUMNS.filter((column) => !header.includes(column));
  if (missing.length > 0) {
    fail([`${lguMatrixPath} is missing required column(s): ${missing.join(', ')}`]);
  }

  const regions = Array.isArray(manifest?.regions) ? manifest.regions : [];
  const cities = (Array.isArray(manifest?.cities) ? manifest.cities : []).map((city) => {
    const region = regions[city.ri] || {};
    return {
      code: city.code,
      name: city.name,
      province: city.province,
      regionId: region.id || '',
      regionName: region.name || '',
      regionShortName: region.shortName || '',
    };
  });

  const errors = [];
  const grouped = new Map();
  csvRows.slice(1).forEach((cells, index) => {
    const rowNumber = index + 2;
    const get = (column) => String(cells[header.indexOf(column)] || '').trim();
    const cityLabel = get('City_or_Municipality');
    const provinceLabel = get('Province');
    const regionLabel = get('Region');

    const categoryEmails = [];
    for (const category of ISSUE_CATEGORIES) {
      const email = get(category).toLowerCase();
      if (!email) continue;
      if (!EMAIL_PATTERN.test(email)) {
        errors.push(
          `${lguMatrixPath} row ${rowNumber} (${cityLabel}): ${category} is not a valid e-mail address`
        );
        continue;
      }
      categoryEmails.push({ category, email });
    }
    if (categoryEmails.length === 0) return;

    const cityKey = cityMatchKey(cityLabel);
    const provinceKey = normalizePlaceName(provinceLabel);
    let matches = cities.filter(
      (city) => cityMatchKey(city.name) === cityKey && normalizePlaceName(city.province) === provinceKey
    );
    if (matches.length > 1) {
      const regionKey = normalizePlaceName(regionLabel);
      const regionMatches = matches.filter(
        (city) =>
          normalizePlaceName(city.regionId) === regionKey ||
          normalizePlaceName(city.regionName) === regionKey ||
          normalizePlaceName(city.regionShortName) === regionKey
      );
      if (regionMatches.length > 0) matches = regionMatches;
    }
    if (matches.length !== 1) {
      errors.push(
        `${lguMatrixPath} row ${rowNumber} (${cityLabel}, ${provinceLabel}): ${
          matches.length === 0 ? 'no' : 'multiple'
        } PSGC city match(es)`
      );
      return;
    }
    const city = matches[0];

    for (const { category, email } of categoryEmails) {
      const key = `${city.code}|${email}`;
      let group = grouped.get(key);
      if (!group) {
        group = {
          email,
          scope: 'city',
          regionId: city.regionId,
          province: city.province,
          cityCode: city.code,
          city: city.name,
          categories: [],
          officeName: `${cityLabel} Local Government Unit`,
        };
        grouped.set(key, group);
      }
      if (!group.categories.includes(category)) group.categories.push(category);
    }
  });

  if (errors.length > 0) fail(errors);

  const rows = [...grouped.values()];
  for (const row of rows) {
    row.categories.sort((a, b) => ISSUE_CATEGORIES.indexOf(a) - ISSUE_CATEGORIES.indexOf(b));
  }
  return rows;
}

function validate(entries) {
  const errors = [];
  const seenIds = new Set();

  entries.forEach((entry, index) => {
    const where = `[${index}]`;
    if (!isPlainObject(entry)) {
      errors.push(`${where} must be an object`);
      return;
    }
    const id = typeof entry.id === 'string' ? entry.id.trim() : '';
    if (!id) errors.push(`${where}.id is required`);
    else if (seenIds.has(id)) errors.push(`${where}.id "${id}" is duplicated`);
    else seenIds.add(id);

    const email = typeof entry.email === 'string' ? entry.email.trim() : '';
    if (!EMAIL_PATTERN.test(email)) errors.push(`${where}.email is not a valid address`);

    if (!SCOPES.includes(entry.scope)) {
      errors.push(`${where}.scope must be one of ${SCOPES.join(', ')}`);
    }
    if (!STATUSES.includes(entry.status)) {
      errors.push(`${where}.status must be one of ${STATUSES.join(', ')}`);
    }

    const pageUrl = typeof entry.contactPageUrl === 'string' ? entry.contactPageUrl.trim() : '';
    if (!/^https?:\/\//i.test(pageUrl)) {
      errors.push(`${where}.contactPageUrl must be an http(s) URL`);
    }

    if (entry.agencyIds !== undefined) {
      if (!Array.isArray(entry.agencyIds) || entry.agencyIds.length === 0) {
        errors.push(`${where}.agencyIds must be a non-empty array when present`);
      } else {
        for (const agencyId of entry.agencyIds) {
          if (!AGENCY_IDS.includes(agencyId)) {
            errors.push(`${where}.agencyIds contains unknown agency "${agencyId}"`);
          }
        }
      }
    }

    for (const key of ['regionId', 'province', 'cityCode', 'city', 'officeName']) {
      optionalText(entry, key, where, errors);
    }

    if (entry.source !== undefined) {
      if (!isPlainObject(entry.source)) {
        errors.push(`${where}.source must be an object when present`);
      } else {
        for (const key of ['url', 'quote', 'checkedAt']) {
          if (entry.source[key] !== undefined && typeof entry.source[key] !== 'string') {
            errors.push(`${where}.source.${key} must be a string`);
          }
        }
      }
    }
  });

  if (errors.length > 0) fail(errors);
}

function toRow(entry) {
  const stringField = (key) => {
    const value = typeof entry[key] === 'string' ? entry[key].trim() : '';
    return value || undefined;
  };
  return {
    email: entry.email.trim(),
    scope: entry.scope,
    regionId: stringField('regionId'),
    province: stringField('province'),
    cityCode: stringField('cityCode'),
    city: stringField('city'),
    categories: Array.isArray(entry.categories) ? [...entry.categories] : undefined,
    agencyIds: entry.agencyIds ? [...entry.agencyIds] : undefined,
    officeName: stringField('officeName'),
  };
}

function compareRows(a, b) {
  const keys = ['scope', 'regionId', 'province', 'city', 'cityCode', 'email'];
  for (const key of keys) {
    const left = (a[key] || '').toLowerCase();
    const right = (b[key] || '').toLowerCase();
    if (left !== right) return left < right ? -1 : 1;
  }
  return 0;
}

function quote(value) {
  return `'${String(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
}

function renderRow(row) {
  const lines = [];
  const push = (key, value) => {
    if (value === undefined) return;
    if (Array.isArray(value)) {
      lines.push(`    ${key}: [${value.map(quote).join(', ')}],`);
    } else {
      lines.push(`    ${key}: ${quote(value)},`);
    }
  };
  push('email', row.email);
  push('scope', row.scope);
  push('regionId', row.regionId);
  push('province', row.province);
  push('cityCode', row.cityCode);
  push('city', row.city);
  push('categories', row.categories);
  push('agencyIds', row.agencyIds);
  push('officeName', row.officeName);
  return `  {\n${lines.join('\n')}\n  },`;
}

function renderFile(entries, matrixRows) {
  const rows = [
    ...entries.filter((entry) => entry.status === 'active').map(toRow),
    ...matrixRows,
  ].sort(compareRows);
  const body = rows.length > 0 ? `[\n${rows.map(renderRow).join('\n')}\n]` : '[]';
  return `import type { AgencyId, IssueCategory } from '../types';

/**
 * Jurisdiction -> inbox rows, generated from \`data/agency-contacts.json\` and
 * \`data/philippines_lgus_email.csv\` by \`scripts/build-dispatch-recipients.mjs\`
 * (\`pnpm contacts:build\`). Do not edit by hand.
 *
 * Each row pairs an address with a geography (\`regionId\`, \`province\`, \`cityCode\`/\`city\`) and an
 * office scope. Registry rows carry the verification trail in \`data/agency-contacts.json\`; LGU
 * matrix rows carry \`categories\` and match only reports in those issue categories. Only active
 * registry entries and populated CSV cells are emitted. The Worker never parses a data file at
 * runtime — adding an office is a data-only change plus a rebuild.
 */
export type DispatchRecipientScope = 'city' | 'province' | 'region' | 'national' | 'utility';

export interface DispatchRecipientRow {
  email: string;
  /** The office level this inbox serves. */
  scope: DispatchRecipientScope;
  regionId?: string;
  province?: string;
  /** PSGC adm3 code of the city/municipality; the strongest match key. */
  cityCode?: string;
  city?: string;
  /** Issue categories this inbox handles; omitted means it is not category-restricted. */
  categories?: IssueCategory[];
  /** Restricts the row to these report agencies; omitted means any agency of this scope. */
  agencyIds?: AgencyId[];
  officeName?: string;
}

export const DISPATCH_RECIPIENTS: DispatchRecipientRow[] = ${body};
`;
}

const entries = readRegistry();
validate(entries);
const matrixRows = readLguMatrixRows();
const rendered = renderFile(entries, matrixRows);
const checkOnly = process.argv.includes('--check');

if (checkOnly) {
  let current = '';
  try {
    current = readFileSync(outputPath, 'utf8');
  } catch {
    current = '';
  }
  if (current !== rendered) {
    console.error(
      'agency-contacts: lib/reportDispatch/recipients.data.ts is stale — run `pnpm contacts:build`.'
    );
    process.exit(1);
  }
  console.log('agency-contacts: generated table is up to date.');
} else {
  writeFileSync(outputPath, rendered, 'utf8');
  const activeCount = entries.filter((entry) => entry.status === 'active').length;
  console.log(
    `agency-contacts: wrote lib/reportDispatch/recipients.data.ts (${activeCount} active of ${entries.length} registry entries, ${matrixRows.length} LGU matrix rows).`
  );
}

