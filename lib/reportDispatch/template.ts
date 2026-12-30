import { APP_NAME } from '../brand';
import { CATEGORY_LABELS } from '../agencies';
import { resolvePublicAssetUrl } from '../assetUrl';
import { deriveReportDisplayTitle, formatFullLocationReadout } from '../reportTitle';
import type { ReportRecord } from '../types';
import { NATIONAL_FALLBACK_NOTE } from './defaultRecipients';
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

function buildRoutingNote(params: {
  report: ReportRecord;
  target: DispatchTarget;
  categoryLabel: string;
  location: string;
}): string {
  const { report, target, categoryLabel, location } = params;
  const recipient = target.to[0] || target.officeName;
  const city = report.location.city?.trim() || target.jurisdiction;

  if (target.basis === 'city_category') {
    return `Why you are receiving this: This ${categoryLabel} concern was reported in ${location}. We routed it to ${recipient} as the ${city} contact that handles this type of issue.`;
  }
  if (target.basis === 'national_road_dpwh') {
    const copied = target.cc.length ? ` and copied ${target.cc.join(', ')} for coordination` : '';
    const note = `Why you are receiving this: This ${categoryLabel} concern was confirmed on a national road in ${location}. We routed it to ${recipient}${copied}.`;
    return target.isNationalFallback ? `${note}\n\n${NATIONAL_FALLBACK_NOTE}` : note;
  }
  if (target.basis === 'verified_utility') {
    const copied = target.cc.length ? ` and copied ${target.cc.join(', ')}` : '';
    return `Why you are receiving this: This ${categoryLabel} concern was reported in ${location}. We routed it to ${recipient}, the utility verified for this service area,${copied}.`;
  }
  if (target.basis === 'triage') {
    return `Why you are receiving this: We could not match this ${categoryLabel} concern in ${location} to a local or agency contact. This report is flagged for manual routing.`;
  }
  if (target.isNationalFallback) {
    return NATIONAL_FALLBACK_NOTE;
  }
  return `Why you are receiving this: We could not find a direct local or agency email for this ${categoryLabel} concern in ${location}, so we are forwarding it to the Contact Center ng Bayan to help direct it to the proper office.`;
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

  const location = locationReadout || 'the reported area';

  const text = [
    `To: ${target.officeName}`,
    `Jurisdiction: ${target.jurisdiction}`,
    '',
    'Hello,',
    '',
    `A resident has reported a local infrastructure issue through ${APP_NAME} (${origin}), a public civic-reporting platform, and we are forwarding the details below for your office's attention. You do not need an account or login to review or reply to this email.`,
    '',
    followUp
      ? `This is a follow-up update to our earlier report—at least ${followUp.milestone} residents have now confirmed that this issue is still affecting the area.`
      : 'We only send this initial notice once. If additional residents confirm the same issue, we will send a brief follow-up update.',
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
    'ROUTING NOTE',
    '==================================================',
    buildRoutingNote({ report, target, categoryLabel, location }),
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
      ? `Sent by ${APP_NAME} Dispatch when a neighbor confirmation milestone was reached.`
      : `Sent by ${APP_NAME} Dispatch when this report was first submitted; a milestone update may follow if neighbors confirm the issue.`,
    'Reply to this message to reach the AyosReport team with a ticket number or status update.',
  ].join('\n');

  return { subject, text };
}
