import type { ActivityActionType, ActivityEventRecord, UrbanReport } from './types';
import { formatReportTitle, formatSimpleLocationReadout } from './reportTitle';

export function getActivityActionPhrase(action: ActivityActionType): string {
  switch (action) {
    case 'reported':
      return 'filed a report';
    case 'verified':
      return 'confirmed a sighting';
    case 'fixed':
      return 'submitted a fix update';
    case 'saved':
      return 'saved a bookmark';
  }
}

function formatRelativeAge(isoString: string, nowMs: number = Date.now()): string {
  const date = new Date(isoString);
  const timeMs = date.getTime();
  if (Number.isNaN(timeMs)) return 'recently';

  const diffMs = Math.max(0, nowMs - timeMs);
  const diffSec = Math.floor(diffMs / 1000);
  if (diffSec < 60) return 'just now';

  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;

  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours}h ago`;

  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 7) return `${diffDays}d ago`;

  const diffWeeks = Math.floor(diffDays / 7);
  if (diffWeeks < 5) return `${diffWeeks}w ago`;

  const diffMonths = Math.max(1, Math.floor(diffDays / 30));
  return `${diffMonths}mo ago`;
}

const ACTIVITY_MONTHS = [
  'Jan.',
  'Feb.',
  'Mar.',
  'Apr.',
  'May',
  'Jun.',
  'Jul.',
  'Aug.',
  'Sep.',
  'Oct.',
  'Nov.',
  'Dec.',
];

/**
 * Formats an ISO timestamp into `"10m ago (hh:mm am/pm, Nov. 16, 2026)"`.
 */
export function formatActivityTimestamp(
  isoString: string,
  nowMs: number = Date.now()
): string {
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) {
    return 'recently';
  }

  const relative = formatRelativeAge(isoString, nowMs);
  const hours24 = d.getHours();
  const ampm = hours24 >= 12 ? 'pm' : 'am';
  const hours12 = hours24 % 12 === 0 ? 12 : hours24 % 12;
  const hh = String(hours12).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const monthLabel = ACTIVITY_MONTHS[d.getMonth()] ?? '';
  const day = d.getDate();
  const year = d.getFullYear();

  return `${relative} (${hh}:${mm} ${ampm}, ${monthLabel} ${day}, ${year})`;
}

function formatCompactLocation(location?: UrbanReport['location']): string {
  return formatSimpleLocationReadout(location);
}

export function activityTitleIncludesLocation(title: string, location: string): boolean {
  if (!title || !location) return false;
  return title.trim().toLowerCase().endsWith(`at ${location.trim().toLowerCase()}`);
}

export interface ActivityTimelineEntry {
  id: string;
  reportId: string;
  action: ActivityActionType;
  occurredAt: string;
  title: string;
  location: string;
  report: UrbanReport;
}

/**
 * Combines explicit timestamped client activityEvents with legacy ID-array backfill
 * so multiple actions on the same report each appear chronologically.
 */
export function buildActivityTimelineEntries(params: {
  reports: UrbanReport[];
  authoredReportIds: string[];
  activityEvents: ActivityEventRecord[];
  normalizedDeviceAlias?: string;
}): ActivityTimelineEntry[] {
  const { reports, authoredReportIds, activityEvents, normalizedDeviceAlias = '' } = params;
  const reportsMap = new Map<string, UrbanReport>();
  for (const report of reports) {
    reportsMap.set(report.id, report);
  }

  const authoredSet = new Set(authoredReportIds);
  const existingActionKeys = new Set<string>();
  const entries: ActivityTimelineEntry[] = [];

  for (const evt of activityEvents) {
    const report = reportsMap.get(evt.reportId);
    if (!report) continue;
    // Skip stale 'saved' events if user no longer has report bookmarked
    if (evt.action === 'saved' && !report.userSaved) continue;

    existingActionKeys.add(`${evt.reportId}:${evt.action}`);
    entries.push({
      id: evt.id,
      reportId: evt.reportId,
      action: evt.action,
      occurredAt: evt.occurredAt,
      title: formatReportTitle(report.category, report.location) || evt.titleSnapshot || 'Civic issue',
      location: formatCompactLocation(report.location) || evt.locationSnapshot || 'Philippines',
      report,
    });
  }

  // Backfill legacy interaction IDs that predate per-action event logging
  for (const report of reports) {
    const title = formatReportTitle(report.category, report.location);
    const location = formatCompactLocation(report.location);
    const isSubmitted =
      authoredSet.has(report.id) ||
      (Boolean(normalizedDeviceAlias) &&
        report.anonymousAlias.trim().toLowerCase() === normalizedDeviceAlias);

    if (isSubmitted && !existingActionKeys.has(`${report.id}:reported`)) {
      entries.push({
        id: `legacy-${report.id}-reported`,
        reportId: report.id,
        action: 'reported',
        occurredAt: report.createdAt,
        title,
        location,
        report,
      });
    }

    if (report.userVerified && !isSubmitted && !existingActionKeys.has(`${report.id}:verified`)) {
      entries.push({
        id: `legacy-${report.id}-verified`,
        reportId: report.id,
        action: 'verified',
        occurredAt: report.updatedAt || report.createdAt,
        title,
        location,
        report,
      });
    }

    if (report.userVotedFixed && !existingActionKeys.has(`${report.id}:fixed`)) {
      const latestProofAt =
        report.fixProofs && report.fixProofs.length > 0
          ? report.fixProofs[report.fixProofs.length - 1].submittedAt
          : undefined;
      entries.push({
        id: `legacy-${report.id}-fixed`,
        reportId: report.id,
        action: 'fixed',
        occurredAt: latestProofAt || report.updatedAt || report.createdAt,
        title,
        location,
        report,
      });
    }

    if (report.userSaved && !existingActionKeys.has(`${report.id}:saved`)) {
      entries.push({
        id: `legacy-${report.id}-saved`,
        reportId: report.id,
        action: 'saved',
        occurredAt: report.updatedAt || report.createdAt,
        title,
        location,
        report,
      });
    }
  }

  return entries.sort(
    (a, b) => new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime()
  );
}
