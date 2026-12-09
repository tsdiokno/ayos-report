import { REDACTION_POLICY } from '@/lib/constants';
import type { RedactionOutcome, RedactionPolicy, RedactionSkipReason } from './types';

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

export function decideRedactionGate(
  outcome: Pick<RedactionOutcome, 'applied'> & { reason?: RedactionSkipReason },
  policy: RedactionPolicy = REDACTION_POLICY
): RedactionGate {
  if (outcome.applied) return { action: 'allow', unredacted: false };

  const reason = outcome.reason ?? 'models_unavailable';
  // `disabled` means this deployment ships no weights at all, so blocking would make every
  // photo unpostable; `no_detections` means the step did run.
  if (RESOLVED_REASONS.includes(reason)) {
    return { action: 'allow', unredacted: reason === 'disabled' };
  }

  if (policy === 'best_effort') return { action: 'allow', unredacted: true };

  // `unsupported` is the only non-retryable block: no canvas means retrying cannot help.
  return { action: 'block', reason, retryable: reason !== 'unsupported' };
}
