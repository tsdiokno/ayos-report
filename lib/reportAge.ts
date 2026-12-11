import type { UrbanReport } from './types';
import { formatReportDate } from './reportTitle';
import { formatDurationBreakdown } from './relativeTime';

type ReportAgeInput = Pick<UrbanReport, 'createdAt' | 'isLikelyFixed'>;

/**
 * The report card's age line, in the two states the feed distinguishes:
 * `Likely unresolved for 2y 3mo 1w 5d` and `Likely fixed after 2y 3mo 1w 5d`.
 *
 * Both states measure the age of `createdAt`, because a report model carries no
 * trustworthy "fixed at" timestamp — the quorum is derived on read from votes and
 * proofs. The wording therefore claims only what the data supports: the fixed line
 * says the fix came *after* that many years/months/weeks/days, never that it happened
 * exactly then. The exact posted date stays available in the details sheet, so a
 * malformed timestamp falls back to it rather than inventing a duration.
 */
export function formatReportAgeLabel(
  report: ReportAgeInput,
  nowMs: number = Date.now()
): string {
  const createdAtMs = new Date(report.createdAt).getTime();
  if (Number.isNaN(createdAtMs)) {
    return `Posted ${formatReportDate(report.createdAt)}`;
  }

  const age = formatDurationBreakdown(Math.max(0, nowMs - createdAtMs));
  return report.isLikelyFixed ? `Likely fixed after ${age}` : `Likely unresolved for ${age}`;
}
