import type { ActivityEventRecord, UrbanReport } from './types';
import { AGENCIES } from './agencies';
import { getActivityActionPhrase } from './activityFormat';
import { getStoredActivityEvents } from './storage';
import { APP_NAME } from './brand';

export interface MediaSlide {
  id: string;
  kind: 'issue' | 'proof';
  label: string;
  imageUrl: string;
  contributorAlias: string;
  submittedAt: string;
  notes?: string;
}

export interface HistoryTimelineItem {
  id: string;
  label: string;
  occurredAt: string;
  isProof?: boolean;
}

export function buildReportMediaSlides(report: UrbanReport): MediaSlide[] {
  const proofs = report.fixProofs || [];
  const slides: MediaSlide[] = [
    {
      id: `issue-${report.id}`,
      kind: 'issue',
      label: report.secondaryImageUrl ? 'Reported Issue (1)' : 'Reported Issue',
      imageUrl: report.imageUrl,
      contributorAlias: report.anonymousAlias || 'Citizen',
      submittedAt: report.createdAt,
      notes: report.description?.trim() || undefined,
    },
  ];

  if (report.secondaryImageUrl) {
    slides.push({
      id: `issue-2-${report.id}`,
      kind: 'issue',
      label: 'Reported Issue (2)',
      imageUrl: report.secondaryImageUrl,
      contributorAlias: report.anonymousAlias || 'Citizen',
      submittedAt: report.createdAt,
      notes: report.description?.trim() || undefined,
    });
  }

  proofs.forEach((proof, idx) => {
    slides.push({
      id: proof.id || `proof-${idx}`,
      kind: 'proof',
      label: proofs.length === 1 ? 'Fix Proof' : `Fix Proof ${idx + 1}`,
      imageUrl: proof.imageUrl,
      contributorAlias: proof.contributorAlias || 'Citizen',
      submittedAt: proof.submittedAt,
      notes: proof.notes?.trim() || undefined,
    });
  });

  return slides;
}

export function buildReportHistoryTimeline(
  report: UrbanReport,
  activityEvents?: ActivityEventRecord[]
): HistoryTimelineItem[] {
  const deviceEvents = (
    activityEvents ?? (typeof window !== 'undefined' ? getStoredActivityEvents() : [])
  ).filter((evt) => evt.reportId === report.id);

  const items: HistoryTimelineItem[] = [];

  const hasUserReportedEvent = deviceEvents.some((evt) => evt.action === 'reported');
  if (!hasUserReportedEvent) {
    items.push({
      id: `created-${report.id}`,
      label: `${report.anonymousAlias || 'Citizen'} filed this issue`,
      occurredAt: report.createdAt,
    });
  }

  (report.fixProofs || []).forEach((proof, idx) => {
    items.push({
      id: `proof-hist-${proof.id || idx}`,
      label: `${proof.contributorAlias || 'Citizen'} uploaded a fix proof photo`,
      occurredAt: proof.submittedAt,
      isProof: true,
    });
  });

  deviceEvents.forEach((evt) => {
    items.push({
      id: `dev-${evt.id}`,
      label: `You ${getActivityActionPhrase(evt.action)}`,
      occurredAt: evt.occurredAt,
      isProof: evt.action === 'fixed',
    });
  });

  return items.sort(
    (a, b) => new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime()
  );
}

export function getDistinctDescription(report: UrbanReport): string | null {
  if (
    report.description &&
    report.description.trim().toLowerCase() !== report.displayTitle.trim().toLowerCase()
  ) {
    return report.description.trim();
  }
  return null;
}

export function buildReportShareText(report: UrbanReport, origin?: string): string {
  const agency = AGENCIES[report.primaryAgency] || AGENCIES.LGU_BARANGAY;
  const shortUrl = origin ? `${origin}/r/${report.id}` : `/r/${report.id}`;
  return `🚨 Report #${report.id}: ${report.displayTitle}
📍 ${report.location.street}, ${report.location.barangay}, ${report.location.city}
🏛️ Responsible: ${agency.fullName} (${agency.code})
📞 Hotline: ${agency.hotline}
🔺 ${report.verificationsCount} verified on ${APP_NAME}
🔗 ${shortUrl}`;
}
