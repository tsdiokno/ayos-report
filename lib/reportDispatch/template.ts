import { APP_NAME } from '../brand';
import { CATEGORY_LABELS } from '../agencies';
import { resolvePublicAssetUrl } from '../assetUrl';
import { deriveReportDisplayTitle, formatFullLocationReadout } from '../reportTitle';
import type { ReportRecord } from '../types';
import type { DispatchTarget } from './recipients';

/**
 * The plain-text body an agency receives.
 *
 * Built only from the public, already-redacted report record, so a handle, device id or token
 * can never reach an inbox. Plain text is deliberate: government ticket systems and spam
 * filters prefer it, and it needs no template engine.
 */

export interface AgencyDispatchEmail {
  subject: string;
  text: string;
}

const PHT_FORMATTER = new Intl.DateTimeFormat('en-PH', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Asia/Manila',
});

function formatPht(iso: string): string {
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return 'Not recorded';
  return PHT_FORMATTER.format(date);
}

function absoluteAssetUrl(imageUrl: string, origin: string): string {
  const resolved = resolvePublicAssetUrl(imageUrl);
  if (!resolved || resolved.startsWith('data:')) return '';
  if (/^https?:\/\//i.test(resolved)) return resolved;
  const base = origin.replace(/\/+$/, '');
  return `${base}${resolved.startsWith('/') ? '' : '/'}${resolved}`;
}

export function buildAgencyDispatchEmail(params: {
  report: ReportRecord;
  target: DispatchTarget;
  origin: string;
  /** Present only for a confirmation-milestone follow-up mail. */
  followUp?: { milestone: number } | null;
}): AgencyDispatchEmail {
  const { report, target, followUp } = params;
  const origin = params.origin.replace(/\/+$/, '');
  const categoryLabel = CATEGORY_LABELS[report.category]?.label || 'Infrastructure';
  const title = deriveReportDisplayTitle({ category: report.category, location: report.location });
  const locationReadout = formatFullLocationReadout(report.location);
  const coordinates = report.location.coordinates;
  const mapLink = coordinates
    ? `https://www.google.com/maps?q=${coordinates.lat},${coordinates.lng}`
    : '';
  const permalink = `${origin}/r/${report.id}`;
  const photoUrl = absoluteAssetUrl(report.imageUrl, origin);
  const description = (report.description || '').trim() || title;
  const shortLocation =
    report.location.street || report.location.barangay || report.location.city || 'Location not resolved';
  const city = report.location.city?.trim();
  const subjectLocation =
    city && city.toLowerCase() !== shortLocation.toLowerCase()
      ? `${shortLocation}, ${city}`
      : shortLocation;

  const subject = followUp
    ? `[${APP_NAME} #${report.id}] Update: ${followUp.milestone} neighbors confirmed — ${subjectLocation}`
    : `[${APP_NAME} #${report.id}] ${categoryLabel} — ${subjectLocation}`;

  const text = [
    `To: ${target.officeName}`,
    `Jurisdiction: ${target.jurisdiction}`,
    '',
    `This is an automated citizen infrastructure report forwarded via ${APP_NAME} (${origin}), a`,
    'public civic-reporting platform that routes geo-tagged community issues to the local',
    'government office responsible for them. No account or portal login is required to receive',
    'or respond to this report.',
    followUp
      ? `This is a follow-up update: at least ${followUp.milestone} neighbors have now confirmed this issue.`
      : 'It is sent once, when the report is first submitted; a follow-up update may follow if enough neighbors later confirm it.',
    '',
    '==================================================',
    'INCIDENT SUMMARY',
    '==================================================',
    `Report ID:      #${report.id}`,
    `Category:       ${categoryLabel}`,
    `Severity:       ${report.severity}`,
    `Date/Time:      ${formatPht(report.createdAt)} (PHT)`,
    '',
    '==================================================',
    'LOCATION DETAILS',
    '==================================================',
    `Address:        ${locationReadout}`,
    `Coordinates:    ${coordinates ? `${coordinates.lat}, ${coordinates.lng}` : 'Not recorded'}`,
    `Map Link:       ${mapLink || 'Not available'}`,
    '',
    '==================================================',
    'DESCRIPTION',
    '==================================================',
    description,
    '',
    '==================================================',
    'AGENCY RATIONALE',
    '==================================================',
    report.agencyRationale || 'Assigned based on local civic infrastructure jurisdiction.',
    '',
    '==================================================',
    'EVIDENCE',
    '==================================================',
    followUp
      ? 'Evidence:       the reported photo is linked below.'
      : `Attached:       ${APP_NAME} evidence card (the reported photo with report metadata).`,
    `Report Link:    ${permalink}`,
    `Photo Link:     ${photoUrl || 'Not available'}`,
    '',
    '---',
    followUp
      ? `Sent automatically by ${APP_NAME} Dispatch when a confirmation milestone was reached.`
      : `Sent automatically by ${APP_NAME} Dispatch on first submission; a milestone update may follow if neighbors confirm this issue.`,
    'Reply to this message to reach the AyosReport team with a ticket number or status update.',
  ].join('\n');

  return { subject, text };
}
