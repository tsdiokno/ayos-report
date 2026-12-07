import { APP_NAME } from './brand';
import { SHARE_CARD_MIME, SHARE_TEXT_MAX_CHARS } from './constants';
import type { UrbanReport } from './types';

/**
 * Share payload helpers for the native share sheet (`navigator.share`).
 *
 * DOM-free on purpose: the same payload feeds a file share, a text-only share, and the
 * copy-link fallback, and it is the single source of the summary sent to social targets.
 */

export interface ReportSharePayload {
  title: string;
  /** Concise, social-friendly summary; the permalink is appended by `buildReportShareMessage`. */
  text: string;
  /**
   * Absolute permalink when the origin is known, otherwise the short path. Never sent as a
   * separate `url` member next to `files` — see `buildReportShareMessage`.
   */
  url: string;
  /** Suggested download filename for the fallback path. */
  fileName: string;
}

/** Structural view of the Web Share API so capability checks stay testable. */
export interface ShareCapableNavigator {
  share?: (data: { files?: File[]; title?: string; text?: string; url?: string }) => Promise<void>;
  canShare?: (data?: { files?: File[] }) => boolean;
}

export function buildReportPermalink(reportId: string, origin?: string): string {
  return origin ? `${origin}/r/${reportId}` : `/r/${reportId}`;
}

/** Clips `text` to `maxChars` on a word boundary, adding an ellipsis when it is cut. */
export function truncateShareText(text: string, maxChars: number = SHARE_TEXT_MAX_CHARS): string {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (normalized.length <= maxChars) return normalized;
  const clipped = normalized.slice(0, Math.max(0, maxChars - 1));
  const lastSpace = clipped.lastIndexOf(' ');
  const head = lastSpace > maxChars * 0.6 ? clipped.slice(0, lastSpace) : clipped;
  return `${head.trimEnd()}…`;
}

/**
 * One-sentence summary for social sharing: what the issue is, whether it is fixed, and how
 * many neighbors confirmed it. The permalink is carried separately so it is never duplicated
 * inside truncated text.
 */
export function buildReportShareSummary(
  report: UrbanReport,
  maxChars: number = SHARE_TEXT_MAX_CHARS
): string {
  const count = Math.max(0, Math.floor(report.verificationsCount || 0));
  const confirmed =
    count === 0
      ? 'Not yet confirmed on the ground.'
      : `${count} ${count === 1 ? 'neighbor has' : 'neighbors have'} confirmed it.`;
  const resolved = report.isLikelyFixed ? 'Marked fixed. ' : '';
  return truncateShareText(
    `#${report.id} ${report.displayTitle} — ${resolved}${confirmed}`,
    maxChars
  );
}

export function buildShareFileName(report: UrbanReport, extension = 'jpg'): string {
  const safeId = (report.id || 'report').replace(/[^a-zA-Z0-9._-]+/g, '-').slice(0, 48);
  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  return `ayosreport-${safeId}-${stamp}.${extension}`;
}

export function buildReportSharePayload(report: UrbanReport, origin?: string): ReportSharePayload {
  return {
    title: `${APP_NAME} · Report #${report.id}`,
    text: buildReportShareSummary(report),
    url: buildReportPermalink(report.id, origin),
    fileName: buildShareFileName(report),
  };
}

/**
 * The message body a share target receives: the summary plus the permalink.
 *
 * The permalink must ride inside `text`, never as a separate `url` member next to `files`.
 * A file share reaches Android as one send intent carrying the card as the media stream and
 * `text` + `url` as the text payload; Facebook, Telegram, Messenger, and WhatsApp read the
 * text, find the link, and post a preview — the attached card is dropped. Keeping the
 * permalink in the caption leaves the file as the primary payload while the link travels.
 */
export function buildReportShareMessage(payload: ReportSharePayload): string {
  const text = payload.text.trim();
  const url = payload.url.trim();
  if (!text) return url;
  if (!url) return text;
  return `${text}\n${url}`;
}

/** The one type pair a shared card file may carry, so its name and MIME cannot disagree. */
export interface ShareCardFileType {
  mime: 'image/png' | 'image/jpeg';
  extension: 'png' | 'jpg';
}

/**
 * Pins the shared card's MIME type and filename extension to the bytes the encoder produced.
 *
 * `canvas.toBlob` honours `SHARE_CARD_MIME` and falls back to PNG; anything else (an empty
 * `type`, a `;charset` suffix, the unregistered `image/jpg`) is normalised here. Deriving
 * the extension and the MIME separately is what breaks the attachment: a target handed a
 * `.jpg`-named file typed `image/png`, or a file typed `image/jpg`, refuses it.
 */
export function resolveShareCardFileType(blobType?: string | null): ShareCardFileType {
  const normalized = (typeof blobType === 'string' ? blobType : '')
    .split(';')[0]
    .trim()
    .toLowerCase();
  if (normalized === 'image/png') return { mime: 'image/png', extension: 'png' };
  return { mime: SHARE_CARD_MIME, extension: 'jpg' };
}

/** True when the browser exposes any Web Share entry point at all. */
export function canUseWebShare(nav?: ShareCapableNavigator | null): boolean {
  return Boolean(nav && typeof nav.share === 'function');
}

/**
 * True only when this browser can share *files* — Web Share Level 2. `canShare` is the
 * authoritative check: it also covers platform file-type limits, so a browser that only
 * shares links is routed to the download + copy fallback instead of throwing.
 */
export function supportsFileShare(
  nav: ShareCapableNavigator | null | undefined,
  files: File[]
): boolean {
  if (!canUseWebShare(nav) || !files.length) return false;
  if (typeof nav?.canShare !== 'function') return false;
  try {
    return Boolean(nav.canShare({ files }));
  } catch {
    return false;
  }
}

function hasErrorName(err: unknown, name: string): boolean {
  return typeof err === 'object' && err !== null && (err as { name?: unknown }).name === name;
}

/** The citizen dismissed the share sheet: never fall back, that would be hostile. */
export function isShareCancellation(err: unknown): boolean {
  return hasErrorName(err, 'AbortError');
}

/** Transient activation was lost (Safari) or the sheet is blocked by policy. */
export function isShareActivationError(err: unknown): boolean {
  return hasErrorName(err, 'NotAllowedError') || hasErrorName(err, 'SecurityError');
}

/** A share target rejected the file type/payload, so the fallback should take over. */
export function isShareUnsupportedError(err: unknown): boolean {
  return (
    hasErrorName(err, 'TypeError') ||
    hasErrorName(err, 'NotSupportedError') ||
    hasErrorName(err, 'DataError')
  );
}
