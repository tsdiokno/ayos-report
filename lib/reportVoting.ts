/**
 * The two crowd votes a citizen can cast on one report, decided in one place.
 *
 * Ownership is client-side (`report.userAuthored` / `report.userVotedFixed`, hydrated from the
 * handle-scoped `authoredReportIds` / `fixedVoteReportIds` sets in `lib/db/reportHydration.ts`),
 * so this module never asks the server who wrote a report — it answers only what the current
 * device may still do.
 *
 * - "I saw this too" is a witness vote. The author already saw it, so they can never cast — and
 *   therefore never undo — a confirmation on their own report. The same decision runs inside
 *   `toggleUpvote`, because a cold client (handle recovery has not restored `authoredReportIds`
 *   yet) must not be able to write a vote its UI would hide.
 * - "Fixed" on the author's own report is allowed exactly once and is irrevocable: once
 *   `userVotedFixed` is true the control is gone and `voteReportFixed` refuses a second
 *   submission. Everyone else keeps the existing votes-until-quorum behaviour.
 *
 * Every surface that renders the two actions and both vote mutations read this module, so a
 * hidden control and a refused write can never disagree.
 */
import type { UrbanReport } from './types';

/** Why a vote is unavailable, so a caller can give the right answer (and copy). */
export type VoteBlockReason = 'own_report' | 'own_report_already_fixed' | 'resolved';

export type VoteDecision = { allowed: true } | { allowed: false; reason: VoteBlockReason };

/** Shown when the author reaches for a confirmation on their own report. */
export const OWN_REPORT_CONFIRM_MESSAGE =
  'This is your report, so you can’t confirm it. Mark it fixed once instead.';

/** Shown when the author already spent the one "Fixed" vote their own report accepts. */
export const OWN_REPORT_ALREADY_FIXED_MESSAGE =
  'You already marked your own report as fixed. That vote can’t be changed.';

/**
 * Whether the current device may cast (or undo) "I saw this too" on `report`.
 * `resolved` is the pre-existing quorum lock; `own_report` is the authorship rule.
 */
export function resolveBeenHereVote(
  report: Pick<UrbanReport, 'userAuthored' | 'isLikelyFixed'>
): VoteDecision {
  if (report.userAuthored) return { allowed: false, reason: 'own_report' };
  if (report.isLikelyFixed) return { allowed: false, reason: 'resolved' };
  return { allowed: true };
}

/**
 * Whether the current device may cast "Fixed" on `report`. Only the author's own vote is
 * single-use; other witnesses keep voting until quorum closes the report.
 */
export function resolveFixedVote(
  report: Pick<UrbanReport, 'userAuthored' | 'userVotedFixed'>
): VoteDecision {
  if (report.userAuthored && report.userVotedFixed) {
    return { allowed: false, reason: 'own_report_already_fixed' };
  }
  return { allowed: true };
}
