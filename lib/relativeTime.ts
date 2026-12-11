/**
 * The single home for relative-age copy.
 *
 * Two shapes live here because two surfaces ask two different questions:
 * `formatRelativeAge` answers "when did this happen?" in one unit for activity rows
 * (`10m ago`), while `formatDurationBreakdown` answers "how long has this been going
 * on?" for the report card (`2y 3mo 1w 5d`). Both share the same fixed-unit maths
 * (365 d/y, 30 d/mo, 7 d/w) and are timezone-neutral: a duration is the same number
 * in every timezone, which is why this never touches `toLocaleDateString`.
 *
 * Callers pass `nowMs` so a render can reuse one clock read for every row; the
 * default keeps every existing call site unchanged. A future timestamp (clock skew
 * between a device and the server) clamps at zero instead of rendering `-3d`.
 */

const MS_PER_MINUTE = 60_000;
const MS_PER_HOUR = 60 * MS_PER_MINUTE;
const MS_PER_DAY = 24 * MS_PER_HOUR;

const DAYS_PER_YEAR = 365;
const DAYS_PER_MONTH = 30;
const DAYS_PER_WEEK = 7;

/**
 * Formats an ISO timestamp as a single-unit relative age:
 * `just now`, `10m ago`, `3h ago`, `5d ago`, `4w ago`, `12mo ago`.
 */
export function formatRelativeAge(isoString: string, nowMs: number = Date.now()): string {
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

/**
 * Formats an elapsed span as the card's compact multi-unit readout:
 * `2y 3mo 1w 5d`, `3mo 1w 5d`, `1w 5d`, `5d`, then `5h 20m`, `12m`, and
 * `less than a minute` under one minute. Zero units are dropped, so the
 * string never carries `0d` padding.
 */
export function formatDurationBreakdown(diffMs: number): string {
  if (!Number.isFinite(diffMs) || diffMs < MS_PER_MINUTE) {
    return 'less than a minute';
  }

  if (diffMs < MS_PER_HOUR) {
    return `${Math.floor(diffMs / MS_PER_MINUTE)}m`;
  }

  if (diffMs < MS_PER_DAY) {
    const hours = Math.floor(diffMs / MS_PER_HOUR);
    const minutes = Math.floor((diffMs % MS_PER_HOUR) / MS_PER_MINUTE);
    return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
  }

  let remainingDays = Math.floor(diffMs / MS_PER_DAY);
  const years = Math.floor(remainingDays / DAYS_PER_YEAR);
  remainingDays -= years * DAYS_PER_YEAR;
  const months = Math.floor(remainingDays / DAYS_PER_MONTH);
  remainingDays -= months * DAYS_PER_MONTH;
  const weeks = Math.floor(remainingDays / DAYS_PER_WEEK);
  remainingDays -= weeks * DAYS_PER_WEEK;

  return [
    years > 0 ? `${years}y` : '',
    months > 0 ? `${months}mo` : '',
    weeks > 0 ? `${weeks}w` : '',
    remainingDays > 0 ? `${remainingDays}d` : '',
  ]
    .filter(Boolean)
    .join(' ');
}
