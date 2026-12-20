#!/usr/bin/env node
/**
 * Generates `lib/reportDispatch/recipients.data.ts` from `data/agency-contacts.json`.
 *
 * Why a registry + generated table: the Worker never parses a data file at runtime, so the
 * jurisdiction table stays compiled into the bundle, while the human-maintained registry keeps
 * the verification metadata (status, contact page, source quote) that the weekly refresh
 * workflow (`.github/workflows/agency-contacts.yml`) edits through a reviewed pull request.
 * Same shape as `public/psgc/` and `lib/appleSplashImages.ts`: generated, committed output that
 * changes only when the source changes, so nothing runs during dev/build/deploy.
 *
 * Only entries with `status: "active"` reach the runtime table: an unverified or needs_check
 * discovery can never change live routing until a human merges the PR that marks it active.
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
const outputPath = join(root, 'lib', 'reportDispatch', 'recipients.data.ts');

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SCOPES = ['city', 'province', 'region', 'national', 'utility'];
const STATUSES = ['unverified', 'active', 'needs_check'];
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
  push('agencyIds', row.agencyIds);
  push('officeName', row.officeName);
  return `  {\n${lines.join('\n')}\n  },`;
}

function renderFile(entries) {
  const rows = entries
    .filter((entry) => entry.status === 'active')
    .map(toRow)
    .sort(compareRows);
  const body = rows.length > 0 ? `[\n${rows.map(renderRow).join('\n')}\n]` : '[]';
  return `import type { AgencyId } from '../types';

/**
 * Jurisdiction -> inbox rows, generated from \`data/agency-contacts.json\` by
 * \`scripts/build-dispatch-recipients.mjs\` (\`pnpm contacts:build\`). Do not edit by hand.
 *
 * Each row pairs an address with a geography (\`regionId\`, \`province\`, \`cityCode\`/\`city\`) and an
 * office scope. Only registry entries marked active are emitted, so an unverified
 * discovery never reaches live routing; the verification trail lives in the registry. The Worker
 * never parses a data file at runtime — adding an office is a data-only change plus a rebuild.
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
  /** Restricts the row to these report agencies; omitted means any agency of this scope. */
  agencyIds?: AgencyId[];
  officeName?: string;
}

export const DISPATCH_RECIPIENTS: DispatchRecipientRow[] = ${body};
`;
}

const entries = readRegistry();
validate(entries);
const rendered = renderFile(entries);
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
    `agency-contacts: wrote lib/reportDispatch/recipients.data.ts (${activeCount} active of ${entries.length} registry entries).`
  );
}

