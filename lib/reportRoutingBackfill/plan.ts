import type { AdminBoundaryResolution } from '../geo/adminBoundary';
import { resolveDispatchRecipient, type DispatchTarget } from '../reportDispatch/recipients';
import { formatReportTitle } from '../reportTitle';
import type { IssueCategory, ReportLocation, ReportRecord } from '../types';

/**
 * Pure planning helpers shared by the dry run and the live weekly routing backfill
 * (`lib/reportRoutingBackfill/run.ts`). No IO, no env: the dry run prints exactly what the live
 * run would write, using the same location patch, corrected title and routing decision.
 */

type BackfillAction =
  | 'update_and_email'
  | 'update_only_resolved'
  | 'update_only_locations'
  | 'skip_triage'
  | 'skip_unresolved';

export interface RoutingBackfillPreview {
  id: string;
  createdAt: string;
  status: string;
  previous: {
    title: string;
    barangay: string;
    city: string;
    province: string;
    region: string;
    cityCode: string;
  };
  resolved: {
    barangay: string;
    barangayCode: string;
    city: string;
    cityCode: string;
    province: string;
    region: string;
    regionId: string;
  };
  correctedTitle: string;
  routing: {
    agencyCode: string;
    rule: string;
    to: string[];
    cc: string[];
    tier: string;
    officeName: string;
    jurisdiction: string;
  };
  action: BackfillAction;
  reason?: string;
}

/**
 * Applies the authoritative PSGC resolution to the stored location: barangay, city, province and
 * region are replaced; street, landmark, coordinates, road class and provenance are preserved.
 * Returns `null` when the pin did not resolve to a PSGC city/municipality code — the caller must
 * then skip the record without updating or emailing it.
 */
export function buildBackfillLocationUpdate(
  report: Pick<ReportRecord, 'category' | 'location'>,
  admin: AdminBoundaryResolution
): { location: ReportLocation; title: string } | null {
  if (admin.adminSource !== 'psgc' || !admin.cityCode || !admin.city) return null;

  const location: ReportLocation = {
    ...report.location,
    barangay: admin.barangay || '',
    city: admin.city,
    cityCode: admin.cityCode,
    province: admin.province || report.location.province,
    regionId: admin.regionId || undefined,
    region: admin.region || undefined,
  };
  const title = formatReportTitle(report.category, location);
  return { location, title };
}

/** The same routing decision the live send uses, computed from the corrected location. */
export function describeBackfillRouting(input: {
  category: IssueCategory;
  location: ReportLocation;
}): DispatchTarget {
  return resolveDispatchRecipient({ category: input.category, location: input.location });
}

/** One `[backfill]` line for a dry-run preview record. */
export function formatBackfillPreviewLine(preview: RoutingBackfillPreview): string {
  const { previous, resolved, routing } = preview;
  const oldLoc = [previous.barangay, previous.city, previous.province, previous.region]
    .filter(Boolean)
    .join(', ');
  const newLoc = [
    resolved.barangay ? `${resolved.barangay} (${resolved.barangayCode || '-'})` : '-',
    `${resolved.city} (${resolved.cityCode})`,
    resolved.province,
    resolved.region,
  ]
    .filter(Boolean)
    .join(', ');
  return (
    `[backfill] dry report=${preview.id} status=${preview.status} action=${preview.action}` +
    `${preview.reason ? ` reason=${preview.reason}` : ''} old="${oldLoc}" new="${newLoc}" ` +
    `title="${preview.correctedTitle}" old_title="${previous.title}" ` +
    `agency=${routing.agencyCode} rule=${routing.rule} tier=${routing.tier} ` +
    `to=${routing.to.join(',') || '-'}${routing.cc.length ? ` cc=${routing.cc.join(',')}` : ''}`
  );
}
