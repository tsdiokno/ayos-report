import { DISPATCH_CARD_MAX_BYTES, DISPATCH_MAX_REPORT_AGE_MS } from '../constants';
import type { ReportRecord } from '../types';
import { resolveAgencyDispatchConfig } from './config';
import { claimDispatch } from './ledger';
import { resolveDispatchRecipient, type DispatchTier } from './recipients';
import { buildAgencyDispatchEmail } from './template';
import { sendAgencyDispatchEmail, type DispatchAttachment } from './transport';

/**
 * The one orchestrator for the initial automated agency e-mail. Called only by the dispatch
 * route, which is in turn called only by the successful create flow; confirmation-milestone
 * follow-ups live in `followup.ts` and fix votes never mail. The provider idempotency key makes a
 * client retry harmless.
 *
 * Every outcome is fail-open: the report is already stored, so a skip or a send failure never
 * becomes the citizen's problem. One `[dispatch]` line names what happened without an address.
 */

export type DispatchOutcome =
  | { status: 'sent'; tier: DispatchTier; providerId?: string }
  | { status: 'skipped'; reason: string; tier?: DispatchTier }
  | { status: 'failed'; reason: string; tier?: DispatchTier; detail?: string };

const CARD_DATA_URL_PATTERN = /^data:(image\/(?:jpeg|png));base64,([A-Za-z0-9+/=\s]+)$/;

function parseCardDataUrl(raw: string, reportId: string): DispatchAttachment | null {
  const match = CARD_DATA_URL_PATTERN.exec((raw || '').trim());
  if (!match) return null;

  const contentType = match[1];
  const content = match[2].replace(/\s+/g, '');
  if (!content) return null;

  const padding = content.endsWith('==') ? 2 : content.endsWith('=') ? 1 : 0;
  const bytes = Math.floor((content.length * 3) / 4) - padding;
  if (bytes <= 0 || bytes > DISPATCH_CARD_MAX_BYTES) return null;

  const extension = contentType === 'image/png' ? 'png' : 'jpg';
  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  return {
    filename: `ayosreport-${reportId}-${stamp}.${extension}`,
    content,
    contentType,
  };
}

function logDispatch(params: {
  reportId: string;
  agencyCode?: string;
  tier?: DispatchTier;
  outcome: string;
  reason?: string;
  ledger?: string;
  startedAt: number;
}): void {
  console.info(
    `[dispatch] report=${params.reportId} agency=${params.agencyCode || '-'} tier=${
      params.tier || '-'
    } outcome=${params.outcome}${params.reason ? ` reason=${params.reason}` : ''}${
      params.ledger ? ` ledger=${params.ledger}` : ''
    } ms=${Date.now() - params.startedAt}`
  );
}

export async function dispatchReportEmail(params: {
  report: ReportRecord;
  origin: string;
  cardDataUrl: string;
  /**
   * Bypasses the 1 h staleness gate. Set ONLY by the armed weekly routing backfill
   * (`lib/reportRoutingBackfill/run.ts`): it bounds its own batch with a creation-time anchor and
   * still claims the same milestone-0 ledger row and provider idempotency key, so a backfilled
   * report can never be mailed twice. Every other caller leaves this unset.
   */
  allowStale?: boolean;
}): Promise<DispatchOutcome> {
  const startedAt = Date.now();
  const reportId = params.report.id;

  const config = resolveAgencyDispatchConfig();
  if (config.status !== 'ready') {
    const reason = config.status === 'disabled' ? 'disabled' : config.reason;
    logDispatch({ reportId, outcome: 'skipped', reason, startedAt });
    return { status: 'skipped', reason };
  }

  if (params.report.isDemo) {
    logDispatch({ reportId, outcome: 'skipped', reason: 'demo', startedAt });
    return { status: 'skipped', reason: 'demo' };
  }

  // Dispatch runs immediately after the create flow; a report old enough that the create-flow
  // caller is gone must never be mailed by a later, unattended request. The one exception is
  // the armed routing backfill, which explicitly opts in via `allowStale`.
  const createdMs = new Date(params.report.createdAt).getTime();
  if (
    !params.allowStale &&
    Number.isFinite(createdMs) &&
    Date.now() - createdMs > DISPATCH_MAX_REPORT_AGE_MS
  ) {
    logDispatch({ reportId, outcome: 'skipped', reason: 'stale', startedAt });
    return { status: 'skipped', reason: 'stale' };
  }

  const attachment = parseCardDataUrl(params.cardDataUrl, reportId);
  if (!attachment) {
    logDispatch({ reportId, outcome: 'skipped', reason: 'no_card', startedAt });
    return { status: 'skipped', reason: 'no_card' };
  }

  const target = resolveDispatchRecipient(params.report);
  if (target.to.length === 0 || target.basis === 'triage') {
    logDispatch({
      reportId,
      agencyCode: target.agencyCode,
      tier: target.tier,
      outcome: 'skipped',
      reason: 'triage',
      startedAt,
    });
    return { status: 'skipped', reason: 'triage', tier: target.tier };
  }
  const claim = await claimDispatch({
    reportId,
    agencyEmail: target.to[0] || '',
    ccEmails: target.cc,
    rule: target.basis,
    tier: target.tier,
  });
  if (claim.decision === 'skipped') {
    logDispatch({
      reportId,
      agencyCode: target.agencyCode,
      tier: target.tier,
      outcome: 'skipped',
      reason: claim.reason,
      startedAt,
    });
    return { status: 'skipped', reason: claim.reason, tier: target.tier };
  }

  const email = buildAgencyDispatchEmail({
    report: params.report,
    target,
    origin: params.origin,
  });

  const result = await sendAgencyDispatchEmail({
    apiKey: config.apiKey,
    from: config.from,
    replyTo: config.replyTo,
    to: target.to,
    cc: target.cc,
    subject: email.subject,
    text: email.text,
    attachment,
    idempotencyKey: `report-dispatch/${reportId}`,
  });

  if (result.status === 'sent') {
    logDispatch({
      reportId,
      agencyCode: target.agencyCode,
      tier: target.tier,
      outcome: 'sent',
      ledger: claim.degraded,
      startedAt,
    });
    return { status: 'sent', tier: target.tier, providerId: result.providerId };
  }

  logDispatch({
    reportId,
    agencyCode: target.agencyCode,
    tier: target.tier,
    outcome: 'failed',
    reason: result.reason,
    ledger: claim.degraded,
    startedAt,
  });
  return {
    status: 'failed',
    reason: result.reason,
    tier: target.tier,
    detail: result.detail,
  };
}
