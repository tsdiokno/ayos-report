import { DISPATCH_FOLLOWUP_MILESTONES } from '../constants';
import { listServerVerificationEvents } from '../db/serverStore';
import type { ReportRecord } from '../types';
import { resolveAgencyDispatchConfig } from './config';
import type { DispatchOutcome } from './dispatch';
import {
  computeEffectiveConfirmationScore,
  selectEligibleFollowUpMilestone,
} from './followupScore';
import { claimDispatch, getInitialDispatchDecision, listClaimedMilestones } from './ledger';
import {
  resolveDispatchRecipient,
  resolveDispatchTargetFromSaved,
  type DispatchTarget,
  type DispatchTier,
} from './recipients';
import { buildAgencyDispatchEmail } from './template';
import { sendAgencyDispatchEmail } from './transport';

/**
 * The one orchestrator for confirmation-milestone follow-up e-mails.
 *
 * Triggered only from the confirmation-vote path (`POST /api/reports/[id]/verify`), never from fix
 * votes, reads or a timer. Eligibility is the deterministic, server-only effective score in
 * `followupScore.ts` crossing 5 → 15 → 45 after 24 h / 72 h / 7 d from report creation, and each
 * milestone is claimed once in `dispatch_ledger` (shared delivery caps still apply). A skip or
 * send failure never affects the voter; a ledger failure skips (never sends unclaimed), and one
 * `[dispatch]` line names what happened.
 */
const FIRST_MILESTONE = DISPATCH_FOLLOWUP_MILESTONES[0];

function failureName(err: unknown): string {
  const name = (err as { name?: unknown } | null)?.name;
  return typeof name === 'string' && name ? name : 'unknown';
}

function logFollowUp(params: {
  reportId: string;
  agencyCode?: string;
  tier?: DispatchTier;
  milestone?: number;
  outcome: string;
  reason?: string;
  ledger?: string;
  startedAt: number;
}): void {
  console.info(
    `[dispatch] report=${params.reportId} agency=${params.agencyCode || '-'} tier=${
      params.tier || '-'
    } kind=followup milestone=${params.milestone ?? '-'} outcome=${params.outcome}${
      params.reason ? ` reason=${params.reason}` : ''
    }${params.ledger ? ` ledger=${params.ledger}` : ''} ms=${Date.now() - params.startedAt}`
  );
}

export async function maybeDispatchFollowUp(params: {
  report: ReportRecord;
  origin: string;
}): Promise<DispatchOutcome> {
  const startedAt = Date.now();
  const report = params.report;
  const reportId = report.id;

  const config = resolveAgencyDispatchConfig();
  if (config.status !== 'ready') {
    return { status: 'skipped', reason: config.status === 'disabled' ? 'disabled' : config.reason };
  }
  if (report.isDemo) return { status: 'skipped', reason: 'demo' };
  if (report.archivedAt || report.status === 'resolved') {
    return { status: 'skipped', reason: 'closed' };
  }

  const createdMs = new Date(report.createdAt).getTime();
  const nowMs = Date.now();
  if (!Number.isFinite(createdMs)) return { status: 'skipped', reason: 'no_created_at' };

  // Cheap gates before any extra read: the effective score can never exceed the raw count, and
  // the first milestone carries the earliest floor.
  if (nowMs - createdMs < FIRST_MILESTONE.floorMs) {
    return { status: 'skipped', reason: 'too_new' };
  }
  if ((report.verificationsCount || 0) < FIRST_MILESTONE.threshold) {
    return { status: 'skipped', reason: 'below_milestone' };
  }

  let events;
  try {
    events = await listServerVerificationEvents(reportId);
  } catch (err) {
    logFollowUp({
      reportId,
      outcome: 'skipped',
      reason: 'storage',
      ledger: `read_failed:${failureName(err)}`,
      startedAt,
    });
    return { status: 'skipped', reason: 'storage' };
  }

  const score = computeEffectiveConfirmationScore({
    votes: events,
    reportCreatedAt: report.createdAt,
  });

  let claimedMilestones: number[] = [];
  try {
    claimedMilestones = await listClaimedMilestones(reportId);
  } catch {
    // Fail open: claimDispatch below is the durable lock and reports its own degradation.
    claimedMilestones = [];
  }

  const milestone = selectEligibleFollowUpMilestone({
    score,
    reportCreatedAt: report.createdAt,
    nowMs,
    claimedMilestones,
  });
  if (!milestone) return { status: 'skipped', reason: 'no_milestone' };

  let savedDecision = null;
  try {
    savedDecision = await getInitialDispatchDecision(reportId);
  } catch {
    // Legacy/unavailable ledger read: fall back to the same resolver on the report.
    savedDecision = null;
  }
  const target =
    savedDecision && savedDecision.rule
      ? resolveDispatchTargetFromSaved(report, {
          recipient: savedDecision.recipient,
          cc: savedDecision.ccEmails,
          rule: savedDecision.rule as DispatchTarget['basis'],
        })
      : resolveDispatchRecipient(report);
  if (target.to.length === 0 || target.basis === 'triage') {
    logFollowUp({
      reportId,
      agencyCode: target.agencyCode,
      tier: target.tier,
      milestone: milestone.threshold,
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
    milestone: milestone.threshold,
    kind: 'followup',
  });
  if (claim.decision === 'skipped') {
    logFollowUp({
      reportId,
      agencyCode: target.agencyCode,
      tier: target.tier,
      milestone: milestone.threshold,
      outcome: 'skipped',
      reason: claim.reason,
      startedAt,
    });
    return { status: 'skipped', reason: claim.reason, tier: target.tier };
  }
  if (claim.degraded) {
    // Unlike the one-shot initial mail, a follow-up must never send without a recorded claim:
    // that record is the once-per-milestone lock, so a ledger outage skips instead of resending.
    logFollowUp({
      reportId,
      agencyCode: target.agencyCode,
      tier: target.tier,
      milestone: milestone.threshold,
      outcome: 'skipped',
      reason: 'ledger_unavailable',
      ledger: claim.degraded,
      startedAt,
    });
    return { status: 'skipped', reason: 'ledger_unavailable', tier: target.tier };
  }

  const email = buildAgencyDispatchEmail({
    report,
    target,
    origin: params.origin,
    followUp: { milestone: milestone.threshold },
  });

  const result = await sendAgencyDispatchEmail({
    apiKey: config.apiKey,
    from: config.from,
    replyTo: config.replyTo,
    to: target.to,
    cc: target.cc,
    subject: email.subject,
    text: email.text,
    idempotencyKey: `report-dispatch/${reportId}/followup/${milestone.threshold}`,
  });

  if (result.status === 'sent') {
    logFollowUp({
      reportId,
      agencyCode: target.agencyCode,
      tier: target.tier,
      milestone: milestone.threshold,
      outcome: 'sent',
      startedAt,
    });
    return { status: 'sent', tier: target.tier, providerId: result.providerId };
  }

  logFollowUp({
    reportId,
    agencyCode: target.agencyCode,
    tier: target.tier,
    milestone: milestone.threshold,
    outcome: 'failed',
    reason: result.reason,
    startedAt,
  });
  return {
    status: 'failed',
    reason: result.reason,
    tier: target.tier,
    detail: result.detail,
  };
}

/**
 * Runs `maybeDispatchFollowUp` off the voter's response. On Cloudflare Workers the promise is
 * registered with `ctx.waitUntil` so the isolate stays alive for the bounded send; elsewhere it
 * simply runs in-process. Never throws.
 */
export async function scheduleFollowUpDispatch(params: {
  report: ReportRecord;
  origin: string;
}): Promise<void> {
  const task = maybeDispatchFollowUp(params).catch((err) => {
    console.info(
      `[dispatch] report=${params.report.id} kind=followup outcome=failed reason=internal err=${failureName(err)}`
    );
    return { status: 'failed', reason: 'internal' } satisfies DispatchOutcome;
  });

  try {
    const { getCloudflareContext } = await import('@opennextjs/cloudflare');
    const context = await getCloudflareContext({ async: true });
    context.ctx.waitUntil(task);
  } catch {
    // Local dev or a non-Worker runtime: the bounded promise still runs in-process.
  }
}
