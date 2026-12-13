import { AGENCIES } from '../agencies';
import { resolveRegionalAgencyInfo } from '../phProvincialAgencies';
import type { AgencyId, ReportRecord } from '../types';
import {
  DISPATCH_RECIPIENTS,
  type DispatchRecipientRow,
  type DispatchRecipientScope,
} from './recipients.data';

/**
 * The one decision behind every automated agency e-mail: who receives this report.
 *
 * The city/municipality is the lowest tier we mail (never a barangay). A report is routed by
 * its primary agency's scope: local issues try the jurisdiction table from city to region, a
 * national or utility agency uses its own resolved address, and anything unresolved goes to
 * the national 8888 default. The table is fed by the future CSV (`recipients.data.ts`); until
 * then the existing, valid agency contacts carry the load.
 */

export type DispatchTier = 'city' | 'province' | 'region' | 'agency' | 'default';

export interface DispatchTarget {
  to: string[];
  cc: string[];
  tier: DispatchTier;
  officeName: string;
  jurisdiction: string;
  agencyCode: string;
}

/** The overall default when nothing else resolves (verified national complaint route). */
export const DISPATCH_DEFAULT_RECIPIENTS = {
  to: ['8888admin@malacanang.gov.ph'],
  cc: ['email@contactcenterngbayan.gov.ph', 'citizens_feedback@dpwh.gov.ph'],
} as const;

/**
 * Which jurisdiction table scopes a primary agency may match. A national agency's own district
 * office still arrives as a `national` row with a `cityCode`, so the geography fields decide
 * specificity rather than the row's level.
 */
const AGENCY_SCOPES: Record<AgencyId, readonly DispatchRecipientScope[]> = {
  LGU_BARANGAY: ['city', 'province', 'region'],
  PROVINCIAL_LGU: ['province', 'region'],
  MMDA: ['region'],
  DPWH: ['national'],
  DENR_EMB: ['national'],
  DOTR_LTFRB: ['national'],
  TELCO_DICT: ['national'],
  BFP_PNP: ['national'],
  MERALCO_COOP: ['utility'],
  MWSS_WATER: ['utility'],
};

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function normalizeName(value?: string): string {
  return (value || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function scoreRow(
  row: DispatchRecipientRow,
  report: ReportRecord,
  allowed: readonly DispatchRecipientScope[]
): number {
  if (!allowed.includes(row.scope)) return -1;
  if (row.agencyIds && row.agencyIds.length > 0 && !row.agencyIds.includes(report.primaryAgency)) {
    return -1;
  }
  if (!EMAIL_PATTERN.test(row.email.trim())) return -1;

  const location = report.location;
  const sameRegion = !row.regionId || row.regionId === location.regionId;
  const cityKey =
    Boolean(row.cityCode && location.cityCode && row.cityCode === location.cityCode) ||
    Boolean(
      row.city &&
        location.city &&
        sameRegion &&
        normalizeName(row.city) === normalizeName(location.city)
    );
  const provinceKey = Boolean(
    row.province &&
      location.province &&
      normalizeName(row.province) === normalizeName(location.province)
  );
  const regionKey = Boolean(row.regionId && location.regionId && row.regionId === location.regionId);

  if (row.scope === 'city') return cityKey ? 100 : -1;
  if (row.scope === 'province') return provinceKey ? 70 : cityKey ? 65 : -1;
  if (row.scope === 'region') return regionKey ? 50 : -1;
  // National / utility rows may carry a district or co-op office geography. A row that names
  // another city/province/region is not a match; only a geography-free row is universal.
  if (cityKey) return 100;
  if (provinceKey) return 70;
  if (regionKey) return 50;
  const hasGeography = Boolean(row.regionId || row.province || row.city || row.cityCode);
  return hasGeography ? -1 : 30;
}

function pickRow(
  report: ReportRecord,
  allowed: readonly DispatchRecipientScope[]
): DispatchRecipientRow | null {
  let best: { row: DispatchRecipientRow; score: number } | null = null;
  for (const row of DISPATCH_RECIPIENTS) {
    const score = scoreRow(row, report, allowed);
    if (score > (best?.score ?? -1)) best = { row, score };
  }
  return best?.row ?? null;
}

function tierForScope(scope: DispatchRecipientScope): DispatchTier {
  if (scope === 'city') return 'city';
  if (scope === 'province') return 'province';
  if (scope === 'region') return 'region';
  return 'agency';
}

function defaultTarget(): DispatchTarget {
  return {
    to: [...DISPATCH_DEFAULT_RECIPIENTS.to],
    cc: [...DISPATCH_DEFAULT_RECIPIENTS.cc],
    tier: 'default',
    officeName: "8888 Citizens' Complaint Hotline / Office of the President",
    jurisdiction:
      "Office of the President · 8888 Citizens' Complaint Hotline · Contact Center ng Bayan · DPWH (for information)",
    agencyCode: '8888',
  };
}

export function resolveDispatchRecipient(report: ReportRecord): DispatchTarget {
  const agencyId = report.primaryAgency;
  const base = AGENCIES[agencyId];
  const allowed = AGENCY_SCOPES[agencyId];
  const row = pickRow(report, allowed);

  if (row) {
    return {
      to: [row.email.trim()],
      cc: [],
      tier: tierForScope(row.scope),
      officeName:
        row.officeName?.trim() ||
        row.city?.trim() ||
        row.province?.trim() ||
        row.regionId?.trim() ||
        base.fullName,
      jurisdiction: base.jurisdiction,
      agencyCode: base.code,
    };
  }

  // Local issues have no national inbox that represents them; their valid route is a
  // city/province/region row or the default. A national agency or utility keeps its own
  // resolved address (the regional co-op / water district / department desk).
  if (agencyId !== 'LGU_BARANGAY' && agencyId !== 'PROVINCIAL_LGU') {
    const resolved = resolveRegionalAgencyInfo(base, report.location);
    const email = (resolved.email || '').trim();
    if (EMAIL_PATTERN.test(email)) {
      return {
        to: [email],
        cc: [],
        tier: 'agency',
        officeName: resolved.fullName,
        jurisdiction: resolved.jurisdiction,
        agencyCode: resolved.code,
      };
    }
  }

  return defaultTarget();
}
