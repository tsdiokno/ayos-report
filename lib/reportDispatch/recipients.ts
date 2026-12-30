import type { ReportRecord, ReverseGeocodeRoadClass } from '../types';
import { resolveContact, type RoutingDecision, type RoutingRule } from './contactResolver';
import { getDefaultRecipients, isContactCenterAddress } from './defaultRecipients';
import { ROUTING_RECORDS } from './routingRecords';

/**
 * Adapter from the v1 contact resolver to the dispatch target shape.
 *
 * One lookup function (`resolveContact`) owns every pick. `recipients.ts` no longer carries a
 * second scoring path: it only maps the resolver decision to the e-mail fields and the plain
 * log/template metadata. `roadClass` is inferred from OSM/road-name cues today, so it is saved
 * on the report but never overrides the LGU until a verified road-class flag is supplied.
 */

export type DispatchTier = 'city' | 'province' | 'region' | 'agency' | 'default' | 'triage';
export type DispatchBasis = RoutingRule;

export interface DispatchTarget {
  to: string[];
  cc: string[];
  tier: DispatchTier;
  basis: DispatchBasis;
  officeName: string;
  jurisdiction: string;
  agencyCode: string;
  /** True when the national default fallback was used because no LGU/utility contact is mapped. */
  isNationalFallback: boolean;
  matchedId?: string;
}

export interface DispatchReportLike {
  category: ReportRecord['category'];
  location: ReportRecord['location'];
}

export interface DispatchResolveContext {
  roadClass?: ReverseGeocodeRoadClass | string;
  /** Only true when an authoritative source confirmed the road class; inferred OSM is false. */
  roadClassVerified?: boolean;
}

function tierForRule(rule: RoutingRule): DispatchTier {
  if (rule === 'city_category') return 'city';
  if (rule === 'national_road_dpwh' || rule === 'verified_utility') return 'agency';
  if (rule === 'triage') return 'triage';
  return 'default';
}

function isNationalFallbackDecision(rule: RoutingRule, cc: readonly string[]): boolean {
  if (rule === 'national_fallback') return true;
  if (rule === 'national_road_dpwh') return cc.some((email) => isContactCenterAddress(email));
  return false;
}

function targetFromDecision(decision: RoutingDecision): DispatchTarget {
  const record = decision.matchedId
    ? ROUTING_RECORDS.find((entry) => entry.id === decision.matchedId)
    : undefined;
  const isTriage = decision.rule === 'triage';
  return {
    to: decision.recipient ? [decision.recipient] : [],
    cc: decision.cc,
    tier: tierForRule(decision.rule),
    basis: decision.rule,
    officeName: record?.officeName || (isTriage ? 'Manual routing' : 'Public assistance desk'),
    jurisdiction: record?.jurisdictionLabel || (isTriage ? 'Unrouted concern' : ''),
    agencyCode: record?.agencyCode || (isTriage ? 'TRIAGE' : 'AGENCY'),
    isNationalFallback: isNationalFallbackDecision(decision.rule, decision.cc),
    ...(decision.matchedId ? { matchedId: decision.matchedId } : {}),
  };
}

export function resolveDispatchRecipient(
  report: DispatchReportLike,
  context: DispatchResolveContext = {}
): DispatchTarget {
  const roadClass = context.roadClass ?? report.location.roadClass;
  const decision = resolveContact(ROUTING_RECORDS, {
    category: report.category,
    location: report.location,
    ...(roadClass ? { roadClass } : {}),
    roadClassVerified: context.roadClassVerified === true,
  });
  return targetFromDecision(decision);
}

export interface SavedDispatchDecision {
  recipient: string;
  cc: string[];
  rule: RoutingRule;
}

function findRecordForSaved(
  report: DispatchReportLike,
  recipient: string,
  rule: RoutingRule
) {
  const email = recipient.trim().toLowerCase();
  const matches = ROUTING_RECORDS.filter(
    (entry) => entry.email.trim().toLowerCase() === email && entry.status !== 'needs_check'
  ).filter((entry) => {
    if (entry.category !== report.category && entry.category !== '*') return false;
    if (rule === 'city_category') return entry.jurisdiction === 'city';
    if (rule === 'national_road_dpwh') return entry.jurisdiction === 'national' && !entry.isFallback;
    if (rule === 'national_fallback') return entry.isFallback === true;
    if (rule === 'verified_utility') return entry.jurisdiction === 'utility';
    return false;
  });
  return matches.find((entry) => entry.category === report.category) || matches[0] || null;
}

/** Rebuild a follow-up target from the decision saved on the initial dispatch row. */
export function resolveDispatchTargetFromSaved(
  report: DispatchReportLike,
  saved: SavedDispatchDecision
): DispatchTarget {
  const record = findRecordForSaved(report, saved.recipient, saved.rule);
  return {
    to: saved.recipient ? [saved.recipient] : [],
    cc: saved.cc,
    tier: tierForRule(saved.rule),
    basis: saved.rule,
    officeName: record?.officeName || saved.recipient || 'Agency contact',
    jurisdiction: record?.jurisdictionLabel || '',
    agencyCode:
      record?.agencyCode ||
      (saved.rule === 'national_fallback'
        ? getDefaultRecipients(report.category).agencyCode
        : 'AGENCY'),
    isNationalFallback: isNationalFallbackDecision(saved.rule, saved.cc),
    ...(record ? { matchedId: record.id } : {}),
  };
}
