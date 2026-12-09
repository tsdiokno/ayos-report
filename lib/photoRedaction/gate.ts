import { REDACTION_POLICY } from '@/lib/constants';
import type {
  RedactionOutcome,
  RedactionPolicy,
  RedactionSkipReason,
  RedactionStatus,
} from './types';

/**
 * What the upload pipeline is allowed to do with one redaction outcome.
 *
 * The one rule this encodes: an unredacted photo may only leave the device after the client
 * has exhausted its own recovery *and* the citizen has been told which step was skipped. That
 * is why `best_effort` never returns `block` — a citizen on a 2G phone must still be able to
 * file a report — while `require` exists for a deployment where a warm session (first-visit
 * preload) makes a block a rare, actionable event instead of a phone-shaped dead end.
 *
 * Pure and DOM-free: the policy matrix is unit-tested rather than reasoned about at runtime.
 */
export type RedactionGate =
  | { action: 'allow'; unredacted: boolean }
  | { action: 'block'; reason: RedactionSkipReason; retryable: boolean };

/** Outcomes where the detectors genuinely ran: nothing left to blur, nothing to announce. */
const RESOLVED_REASONS: readonly RedactionSkipReason[] = ['no_detections', 'disabled'];

/**
 * Reasons where re-running the step on the retained photo can plausibly succeed.
 *
 * The upload pipeline pairs this with "the setup is warm on this client": a warm setup that
 * still could not blur *this* photo is retried before compression, while a setup that never
 * completed here and `unsupported` (no canvas at all) keep the best-effort advisory, because a
 * retry would only fail again.
 */
const RETRYABLE_FAILURES: readonly RedactionSkipReason[] = [
  'models_unavailable',
  'budget_exceeded',
  'detect_failed',
];

/** True for a status that a retry on the same photo can fix. `applied` is not a failure. */
export function isRetryableRedactionFailure(status: RedactionStatus): boolean {
  return RETRYABLE_FAILURES.includes(status as RedactionSkipReason);
}

export function decideRedactionGate(
  outcome: Pick<RedactionOutcome, 'applied'> & { reason?: RedactionSkipReason; recovered?: boolean },
  policy: RedactionPolicy = REDACTION_POLICY
): RedactionGate {
  if (outcome.applied) return { action: 'allow', unredacted: false };

  const reason = outcome.reason ?? 'models_unavailable';
  // `disabled` means this deployment ships no weights at all, so blocking would make every
  // photo unpostable; `no_detections` means the step did run.
  if (RESOLVED_REASONS.includes(reason)) {
    return { action: 'allow', unredacted: reason === 'disabled' };
  }

  // The step already rebuilt the detector and retried this failure, so a tap cannot fix it: this
  // client simply cannot blur, which is the one thing `best_effort` is for. `require` still blocks,
  // but as a non-retryable block so the citizen is not offered a loop that always fails.
  if (outcome.recovered) {
    return policy === 'best_effort'
      ? { action: 'allow', unredacted: true }
      : { action: 'block', reason, retryable: false };
  }

  if (policy === 'best_effort') return { action: 'allow', unredacted: true };

  // `unsupported` is the only non-retryable block: no canvas means retrying cannot help.
  return { action: 'block', reason, retryable: reason !== 'unsupported' };
}
