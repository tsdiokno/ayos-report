import type { IssueCategory } from '../types';

/**
 * V1 consolidated contact resolver.
 *
 * Pure lookup over canonical-style routing records; never constructs or guesses an address.
 * The production dispatch/mailto paths are intentionally not wired to this module yet — the
 * Phase 0 audit table must be reviewed before deleting or replacing the old paths.
 *
 * V1 precedence:
 *   1. No LGU city/municipality match → national fallback (8888 retained) or triage.
 *   2. LGU city contact found, then:
 *      - roadClass === 'national_highway' + explicit DPWH national-road record →
 *        DPWH recipient with the LGU contact in Cc;
 *      - an explicitly service-area-verified utility record → utility recipient with the LGU
 *        contact in Cc;
 *      - otherwise the LGU city contact wins, including over national/utility/MMDA/DOTr/DENR
 *        primary-agency assignments.
 *   Duplicate matches at the same rule throw instead of picking arbitrarily.
 */

export type RoutingJurisdiction =
  | 'barangay'
  | 'city'
  | 'province'
  | 'region'
  | 'national'
  | 'utility';

export type RoutingRule =
  | 'national_road_dpwh'
  | 'verified_utility'
  | 'city_category'
  | 'national_fallback'
  | 'triage';

export interface RoutingContactRecord {
  id: string;
  /** `*` matches every category; intended only for the universal national fallback. */
  category: IssueCategory | '*';
  jurisdiction: RoutingJurisdiction;
  area?: string;
  areaCode?: string;
  province?: string;
  regionId?: string;
  /** Extra service-area labels for a utility record (city names). */
  serviceAreas?: string[];
  email: string;
  cc?: string[];
  isFallback?: boolean;
  /** Explicit ownership condition, e.g. `national_highway` for DPWH. */
  roadClass?: string;
  /** Utility records apply only when this is explicitly true for the matched service area. */
  serviceAreaVerified?: boolean;
  status?: 'active' | 'unverified' | 'needs_check';
  officeName?: string;
  agencyCode?: string;
  jurisdictionLabel?: string;
}

export interface RoutingQuery {
  category: IssueCategory;
  location: {
    city?: string;
    cityCode?: string;
    barangay?: string;
    province?: string;
    regionId?: string;
  };
  roadClass?: string;
  /** True only when the road class was verified, not inferred from OSM/road-name cues. */
  roadClassVerified?: boolean;
}

export interface RoutingDecision {
  recipient: string | null;
  cc: string[];
  rule: RoutingRule;
  matchedId?: string;
  reason?: string;
}

export class DuplicateRoutingMatchError extends Error {
  readonly rule: RoutingRule;
  constructor(rule: RoutingRule, matches: RoutingContactRecord[]) {
    super(
      `Duplicate routing matches for rule ${rule}: ${matches.map((row) => row.id).join(', ')}`
    );
    this.name = 'DuplicateRoutingMatchError';
    this.rule = rule;
  }
}

function normalizeName(value?: string): string {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function cityKey(value?: string): string {
  return normalizeName(value)
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(city|municipality) of\s+/, '')
    .replace(/\s+city$/, '')
    .trim();
}

function isActive(record: RoutingContactRecord): boolean {
  return record.status === undefined || record.status === 'active';
}

function matchesCategory(record: RoutingContactRecord, category: IssueCategory): boolean {
  return record.category === category || record.category === '*';
}

function matchesCity(record: RoutingContactRecord, query: RoutingQuery): boolean {
  const location = query.location;
  if (record.areaCode && location.cityCode) return record.areaCode === location.cityCode;
  if (!record.area || !location.city) return false;
  if (record.regionId && location.regionId && record.regionId !== location.regionId) return false;
  return cityKey(record.area) === cityKey(location.city);
}

function matchesServiceArea(record: RoutingContactRecord, query: RoutingQuery): boolean {
  if (matchesCity(record, query)) return true;
  const location = query.location;
  if (record.serviceAreas?.length) {
    const keys = new Set(record.serviceAreas.map(cityKey));
    if (location.city && keys.has(cityKey(location.city))) return true;
  }
  if (record.province && location.province) {
    return normalizeName(record.province) === normalizeName(location.province);
  }
  return false;
}

interface UniqueMatch {
  record: RoutingContactRecord | null;
  duplicate: boolean;
}

function findUnique(matches: RoutingContactRecord[]): UniqueMatch {
  if (matches.length === 0) return { record: null, duplicate: false };
  if (matches.length > 1) return { record: null, duplicate: true };
  return { record: matches[0], duplicate: false };
}

function duplicateDecision(): RoutingDecision {
  return { recipient: null, cc: [], rule: 'triage', reason: 'duplicate_match' };
}

function ruleForJurisdiction(record: RoutingContactRecord): RoutingRule {
  if (record.jurisdiction === 'city' || record.jurisdiction === 'barangay') return 'city_category';
  if (record.jurisdiction === 'national') {
    return record.isFallback ? 'national_fallback' : 'national_road_dpwh';
  }
  if (record.jurisdiction === 'utility') return 'verified_utility';
  return 'city_category';
}

function recordsOverlap(a: RoutingContactRecord, b: RoutingContactRecord): boolean {
  if (a.category !== b.category) return false;
  if (a.jurisdiction !== b.jurisdiction) return false;
  if (a.jurisdiction === 'national') {
    const aFallback = a.isFallback === true;
    const bFallback = b.isFallback === true;
    if (aFallback || bFallback) return aFallback === bFallback;
    if ((a.roadClass || '') !== (b.roadClass || '')) return false;
  }
  if (a.areaCode && b.areaCode && a.areaCode !== b.areaCode) return false;
  if (a.area && b.area && cityKey(a.area) !== cityKey(b.area)) return false;
  if (a.regionId && b.regionId && a.regionId !== b.regionId) return false;
  if (a.province && b.province && normalizeName(a.province) !== normalizeName(b.province)) {
    return false;
  }
  return true;
}

/** Build/import-time validation: reject duplicate selectors before a live report can hit them. */
export function validateRoutingRecords(records: readonly RoutingContactRecord[]): void {
  const active = records.filter(isActive);
  for (let i = 0; i < active.length; i += 1) {
    for (let j = i + 1; j < active.length; j += 1) {
      if (recordsOverlap(active[i], active[j])) {
        throw new DuplicateRoutingMatchError(ruleForJurisdiction(active[i]), [active[i], active[j]]);
      }
    }
  }
}

function uniqueCc(values: Array<string | undefined>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values) {
    const email = String(value || '').trim();
    if (!email) continue;
    const key = email.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(email);
  }
  return out;
}

export function resolveContact(
  records: readonly RoutingContactRecord[],
  query: RoutingQuery
): RoutingDecision {
  const active = records.filter(isActive);
  const categoryRecords = active.filter((record) => matchesCategory(record, query.category));

  const lguMatch = findUnique(
    categoryRecords.filter(
      (record) => record.jurisdiction === 'city' && matchesCity(record, query)
    )
  );
  if (lguMatch.duplicate) return duplicateDecision();
  const lgu = lguMatch.record;

  const fallbackMatches = categoryRecords.filter(
    (record) => record.jurisdiction === 'national' && record.isFallback === true
  );
  const specificFallback = fallbackMatches.filter((record) => record.category === query.category);
  const wildcardFallback = fallbackMatches.filter((record) => record.category === '*');
  const fallbackMatch = findUnique(
    specificFallback.length > 0 ? specificFallback : wildcardFallback
  );

  // Explicit national-road ownership only when roadClass is verified (inferred OSM classes do
  // not override the LGU). A confirmed national road wins even without an LGU match; then the
  // national fallback's Cc (Contact Center ng Bayan) is copied, otherwise the LGU is copied.
  if (query.roadClassVerified === true && query.roadClass) {
    const nationalRoadMatch = findUnique(
      categoryRecords.filter(
        (record) =>
          record.jurisdiction === 'national' &&
          !record.isFallback &&
          record.roadClass === query.roadClass
      )
    );
    if (nationalRoadMatch.duplicate) return duplicateDecision();
    const nationalRoad = nationalRoadMatch.record;
    if (nationalRoad) {
      let cc: string[] = [];
      if (lgu) {
        cc = uniqueCc([lgu.email, ...(nationalRoad.cc || [])]);
      } else {
        if (fallbackMatch.duplicate) return duplicateDecision();
        const fallback = fallbackMatch.record;
        if (fallback) cc = uniqueCc([...(fallback.cc || []), ...(nationalRoad.cc || [])]);
      }
      return {
        recipient: nationalRoad.email.trim(),
        cc,
        rule: 'national_road_dpwh',
        matchedId: nationalRoad.id,
      };
    }
  }

  if (!lgu) {
    if (fallbackMatch.duplicate) return duplicateDecision();
    const fallback = fallbackMatch.record;
    if (!fallback) return { recipient: null, cc: [], rule: 'triage' };
    return {
      recipient: fallback.email.trim(),
      cc: uniqueCc(fallback.cc || []),
      rule: 'national_fallback',
      matchedId: fallback.id,
    };
  }

  // Utilities only when explicitly verified for this service area; LGU is copied.
  const utilityMatch = findUnique(
    categoryRecords.filter(
      (record) =>
        record.jurisdiction === 'utility' &&
        record.serviceAreaVerified === true &&
        matchesServiceArea(record, query)
    )
  );
  if (utilityMatch.duplicate) return duplicateDecision();
  const utility = utilityMatch.record;
  if (utility) {
    return {
      recipient: utility.email.trim(),
      cc: uniqueCc([lgu.email, ...(utility.cc || [])]),
      rule: 'verified_utility',
      matchedId: utility.id,
    };
  }

  // Otherwise the LGU city/municipality contact wins.
  return {
    recipient: lgu.email.trim(),
    cc: uniqueCc(lgu.cc || []),
    rule: 'city_category',
    matchedId: lgu.id,
  };
}

