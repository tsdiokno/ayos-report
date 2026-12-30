#!/usr/bin/env node
/**
 * Phase 0 routing audit (read-only).
 * Runs representative reports through every current e-mail selection path and the proposed
 * consolidated resolver, then prints the disagreement table. Writes nothing.
 * Run: node --experimental-strip-types scripts/audit-dispatch-routing.mjs
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveRegionalAgencyInfo } from '../lib/phProvincialAgencies.ts';
import {
  DuplicateRoutingMatchError,
  resolveContact,
} from '../lib/reportDispatch/contactResolver.ts';
import {
  getDefaultRecipients,
  NATIONAL_ROAD_FALLBACK_CATEGORIES,
} from '../lib/reportDispatch/defaultRecipients.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const agenciesSource = readFileSync(join(root, 'lib', 'agencies.ts'), 'utf8');
const recipientsSource = readFileSync(
  join(root, 'lib', 'reportDispatch', 'recipients.data.ts'),
  'utf8'
);

const AGENCY_IDS = [
  'DPWH', 'MMDA', 'LGU_BARANGAY', 'PROVINCIAL_LGU', 'DENR_EMB',
  'MERALCO_COOP', 'MWSS_WATER', 'DOTR_LTFRB', 'TELCO_DICT', 'BFP_PNP',
];

function readAgencyBlocks() {
  const blocks = {};
  for (const id of AGENCY_IDS) {
    const start = agenciesSource.indexOf(`\n  ${id}: {`);
    if (start < 0) throw new Error(`Missing AGENCIES entry ${id}`);
    const end = agenciesSource.indexOf('\n  },', start + 1);
    const block = agenciesSource.slice(start, end);
    const fullName = block.match(/fullName: '([^']+)'/)?.[1] || id;
    const email = block.match(/email: '([^']+)'/)?.[1] || '';
    blocks[id] = { id, fullName, email };
  }
  return blocks;
}

const AGENCY_BLOCKS = readAgencyBlocks();

function baseAgency(id) {
  const block = AGENCY_BLOCKS[id];
  return {
    id, code: id, shortName: id, fullName: block?.fullName || id,
    jurisdiction: '', hotline: '', phoneCallNumber: '', email: block?.email || '',
    smsNumber: '', complaintPortalUrl: '', portalName: '', socialHandle: '',
    color: '', accentBg: '', badgeBorder: '',
  };
}

function readRecipientRows() {
  const marker = 'export const DISPATCH_RECIPIENTS: DispatchRecipientRow[] = ';
  const start = recipientsSource.indexOf(marker);
  if (start < 0) throw new Error('Missing DISPATCH_RECIPIENTS table');
  const arrayStart = recipientsSource.indexOf('[', start);
  const arrayEnd = recipientsSource.lastIndexOf('];') + 1;
  return new Function('return ' + recipientsSource.slice(arrayStart, arrayEnd))();
}

const ROWS = readRecipientRows();
const DEFAULT_RECIPIENTS = getDefaultRecipients(undefined);
const DEFAULT_TO = DEFAULT_RECIPIENTS.to[0];
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Canonical-style records for the v1 resolver candidate: current CSV rows expanded to one
// record per category, explicit DPWH national-road records, and the retained 8888 fallback.
// No utility record is marked serviceAreaVerified, so no utility can override the LGU in v1.
const CONTACT_RECORDS = [];
for (const row of ROWS) {
  for (const category of row.categories || []) {
    CONTACT_RECORDS.push({
      id: `${row.cityCode || row.city}-${category}-${row.email}`,
      category,
      jurisdiction: 'city',
      area: row.city,
      areaCode: row.cityCode,
      province: row.province,
      regionId: row.regionId,
      email: row.email,
      status: row.status || 'active',
    });
  }
}
const ROAD_RELATED_CATEGORIES = [
  'roads_potholes',
  'bridges_structures',
  'traffic_signals_signs',
  'sidewalk_hazards',
];
for (const category of ROAD_RELATED_CATEGORIES) {
  CONTACT_RECORDS.push({
    id: `dpwh-national-road-${category}`,
    category,
    jurisdiction: 'national',
    roadClass: 'national_highway',
    email: 'citizens_feedback@dpwh.gov.ph',
    status: 'active',
  });
}
for (const category of NATIONAL_ROAD_FALLBACK_CATEGORIES) {
  const defaults = getDefaultRecipients(category);
  CONTACT_RECORDS.push({
    id: `fallback-national-${category}`,
    category,
    jurisdiction: 'national',
    isFallback: true,
    email: defaults.to[0],
    cc: defaults.cc,
    status: 'active',
  });
}
CONTACT_RECORDS.push({
  id: 'fallback-national-*',
  category: '*',
  jurisdiction: 'national',
  isFallback: true,
  email: DEFAULT_RECIPIENTS.to[0],
  cc: DEFAULT_RECIPIENTS.cc,
  status: 'active',
});

function normalizeName(value) {
  return String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function cityMatchKey(value) {
  return normalizeName(value)
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(city|municipality) of\s+/, '')
    .replace(/\s+city$/, '')
    .trim();
}

function scoreCategoryRow(row, report) {
  if (!row.categories || row.categories.length === 0) return -1;
  if (!row.categories.includes(report.category)) return -1;
  if (!EMAIL_PATTERN.test(row.email.trim())) return -1;
  const location = report.location;
  if (row.cityCode && location.cityCode) {
    return row.cityCode === location.cityCode ? 100 : -1;
  }
  const sameRegion = !row.regionId || row.regionId === location.regionId;
  if (!sameRegion || !row.city || !location.city) return -1;
  return cityMatchKey(row.city) === cityMatchKey(location.city) ? 90 : -1;
}

function pickCategoryRow(report) {
  let best = null;
  for (const row of ROWS) {
    const score = scoreCategoryRow(row, report);
    if (score > (best?.score ?? -1)) best = { row, score };
  }
  return best?.row ?? null;
}

function pickJurisdictionRow() {
  return null;
}

function pickAgencyBranch(report) {
  const id = report.primaryAgency;
  if (id === 'LGU_BARANGAY' || id === 'PROVINCIAL_LGU') return null;
  const resolved = resolveRegionalAgencyInfo(baseAgency(id), report.location);
  const email = String(resolved.email || '').trim();
  return EMAIL_PATTERN.test(email) ? email : null;
}

function pickMailtoButton(report) {
  const resolved = resolveRegionalAgencyInfo(
    baseAgency(report.primaryAgency),
    report.location
  );
  const email = String(resolved.email || '').trim();
  return EMAIL_PATTERN.test(email) ? email : '(no email)';
}

function pickCurrentResolver(report) {
  const categoryRow = pickCategoryRow(report);
  if (categoryRow) return { rule: 'category', email: categoryRow.email.trim() };
  const jurisdictionRow = pickJurisdictionRow(report);
  if (jurisdictionRow) return { rule: 'jurisdiction', email: jurisdictionRow.email.trim() };
  const agencyEmail = pickAgencyBranch(report);
  if (agencyEmail) return { rule: 'agency', email: agencyEmail };
  return { rule: 'default', email: DEFAULT_TO };
}

function pickNewResolver(query) {
  try {
    return resolveContact(CONTACT_RECORDS, query);
  } catch (err) {
    if (err instanceof DuplicateRoutingMatchError) {
      return { recipient: null, cc: [], rule: 'duplicate_match' };
    }
    throw err;
  }
}

const loc = (city, province, regionId, region, street = '', barangay = '') => ({
  street, barangay, city, province, regionId, region,
});

const QC = loc('Quezon City', 'Metro Manila', 'NCR', 'NCR', 'Quezon Avenue', 'Diliman');
const MANILA = loc('City of Manila', 'Metro Manila', 'NCR', 'NCR', 'Espana Blvd', 'Sampaloc');
const PARANAQUE = loc('Parañaque', 'Metro Manila', 'NCR', 'NCR', 'Dr. A. Santos Avenue', 'San Antonio');
const BANGUED = loc('Bangued', 'Abra', 'CAR', 'CAR', 'Rizal Street', 'Poblacion');
const CEBU = loc('Cebu City', 'Cebu', 'REGION_7', 'Region VII', 'Osmena Blvd', 'Lahug');
const BAGUIO = loc('Baguio City', 'Benguet', 'CAR', 'CAR', 'Session Road', 'Burnham');
const DAVAO = loc('Davao City', 'Davao del Sur', 'REGION_11', 'Region XI', 'Roxas Avenue', 'Poblacion');
const PASAY = loc('Pasay', 'Metro Manila', 'NCR', 'NCR', 'Taft Avenue', 'Pasay');
const CALAMBA = loc('Calamba City', 'Laguna', 'REGION_4A', 'Region IV-A', 'Real Road', 'Poblacion');

const CASES = [
  ['QC garbage (LGU)', 'garbage_sanitation', 'LGU_BARANGAY', QC],
  ['QC garbage (MMDA arterial)', 'garbage_sanitation', 'MMDA', QC],
  ['QC pothole (DPWH primary, roadClass unknown)', 'roads_potholes', 'DPWH', QC],
  ['QC pothole (DPWH highway, inferred)', 'roads_potholes', 'DPWH', QC, 'national_highway'],
  ['QC pothole (DPWH highway, verified)', 'roads_potholes', 'DPWH', QC, 'national_highway', true],
  ['QC water leak (MWSS)', 'water_leaks', 'MWSS_WATER', QC],
  ['QC wires (Meralco)', 'spaghetti_wires', 'MERALCO_COOP', QC],
  ['Manila flooding (DPWH)', 'flooding_drainage', 'DPWH', MANILA],
  ['Manila flooding (LGU)', 'flooding_drainage', 'LGU_BARANGAY', MANILA],
  ['Manila garbage (LGU)', 'garbage_sanitation', 'LGU_BARANGAY', MANILA],
  ['Paranaque garbage (blank cell)', 'garbage_sanitation', 'LGU_BARANGAY', PARANAQUE],
  ['Paranaque pothole', 'roads_potholes', 'LGU_BARANGAY', PARANAQUE],
  ['Bangued flooding (unmapped)', 'flooding_drainage', 'LGU_BARANGAY', BANGUED],
  ['Bangued pothole (DPWH, national road)', 'roads_potholes', 'DPWH', BANGUED, 'national_highway'],
  ['Cebu water leak (MWSS)', 'water_leaks', 'MWSS_WATER', CEBU],
  ['Baguio streetlights (Meralco)', 'streetlights_power', 'MERALCO_COOP', BAGUIO],
  ['Davao pothole (DPWH highway)', 'roads_potholes', 'DPWH', DAVAO, 'national_highway'],
  ['QC transit (DOTr)', 'public_transit', 'DOTR_LTFRB', QC],
  ['QC pollution (DENR)', 'environmental_pollution', 'DENR_EMB', QC],
  ['Pasay pothole (LGU)', 'roads_potholes', 'LGU_BARANGAY', PASAY],
  ['Calamba flooding (LGU)', 'flooding_drainage', 'LGU_BARANGAY', CALAMBA],
  ['QC flooding (PROV LGU)', 'flooding_drainage', 'PROVINCIAL_LGU', QC],
  ['QC garbage (BFP/Police)', 'garbage_sanitation', 'BFP_PNP', QC],
];

const results = [];
for (const [name, category, primaryAgency, location, roadClass, roadClassVerified] of CASES) {
  const report = { category, primaryAgency, location };
  const categoryRow = pickCategoryRow(report);
  const a = categoryRow ? categoryRow.email.trim() : null;
  const b = pickJurisdictionRow(report);
  const c = pickAgencyBranch(report);
  const e = pickMailtoButton(report);
  const current = pickCurrentResolver(report);
  const proposed = pickNewResolver({
    category,
    location,
    ...(roadClass ? { roadClass } : {}),
    roadClassVerified: roadClassVerified === true,
  });
  const proposedLabel =
    `${proposed.rule}:${proposed.recipient || '(triage)'}` +
    (proposed.cc?.length ? ` cc=${proposed.cc.join(',')}` : '');
  const applicable = [a, b, c, e, current.email, proposed.recipient].filter(Boolean);
  const unique = [...new Set(applicable)];
  results.push({
    name, category, city: location.city, primaryAgency,
    A: a || '—',
    B: b ? b.email : '—',
    C: c || '—',
    D: DEFAULT_TO,
    E: e,
    current: `${current.rule}:${current.email}`,
    proposed: proposedLabel,
    disagree: unique.length > 1 ? 'YES' : 'no',
  });
}

const header = [
  'Case', 'Agency', 'A CSV', 'C Agency', 'E Mailto', 'F Current', 'G Proposed', 'Disagree?',
];

function row(cells) {
  return `| ${cells.join(' | ')} |`;
}

console.log(`Rows in generated table: ${ROWS.length} (active registry rows: ${ROWS.filter((r) => !r.categories || r.categories.length === 0).length})`);
console.log(`B Registry jurisdiction is — for every case (0 active registry rows). D Default is ${DEFAULT_TO} (Contact Center ng Bayan; DPWH for road/drainage categories).`);
console.log('');
console.log(row(header));
console.log(row(header.map(() => '---')));
for (const r of results) {
  console.log(row([
    `${r.name} [${r.primaryAgency}]`, r.primaryAgency, r.A, r.C, r.E, r.current, r.proposed,
    r.disagree,
  ]));
}

console.log('');
console.log('Disagreement summary:');
const disagreeing = results.filter((r) => r.disagree === 'YES');
console.log(`${disagreeing.length}/${results.length} cases have more than one applicable e-mail.`);
for (const r of disagreeing) {
  const parts = [`${r.name}`];
  if (r.A !== '—') parts.push(`A=${r.A}`);
  if (r.C !== '—') parts.push(`C=${r.C}`);
  parts.push(`E=${r.E}`, `F=${r.current}`, `G=${r.proposed}`);
  console.log(`- ${parts.join(' | ')}`);
}

