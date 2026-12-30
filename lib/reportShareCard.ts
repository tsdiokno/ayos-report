import { APP_NAME } from './brand';
import { MAP_PIN_COLORS, SHARE_CARD_FONT_READY_TIMEOUT_MS, SHARE_CARD_MAX_PX } from './constants';
import { formatReportDate } from './reportTitle';

/**
 * Canvas rasterisation for the report share card.
 *
 * Deliberately primitive-based (one `<canvas>`, no DOM cloning library): the card is the
 * report photo plus two overlays, so a single draw pass is cheaper and more predictable than
 * serialising the detail view. Layout and text fitting are pure functions of measured text so
 * they stay verifiable without a browser.
 */

const CARD_HEADER_INK = 'rgba(12,10,9,0.58)';
const CARD_SCRIM_INK = 'rgba(12,10,9,0.94)';
const CARD_PLACEHOLDER_INK = '#78716c';

// Geometry of `public/icon.svg`, redrawn from its own path data so the mark stays vector-crisp
// and costs no extra network request (and therefore cannot taint the canvas). Exported so the
// server-side card renderer (`lib/reportShareCardServer.ts`) draws the identical mark.
export const SHARE_CARD_LOGO = {
  viewBox: 512,
  cornerRadius: 112,
  glyphOffset: { x: 96, y: 106 },
  glyphScale: 13.3333,
  glyphStroke: 2.4,
  glyphPaths: ['m3 11 18-5v12L3 14v-3z', 'M11.6 16.8a3 3 0 1 1-5.8-1.6'],
} as const;

export interface ShareCardLayout {
  width: number;
  height: number;
  /** Source-to-card scale, always <= 1 (a small photo is never upscaled). */
  scale: number;
  padding: number;
  logoSize: number;
  headerTextSize: number;
  headerHeight: number;
  scrimHeight: number;
  titleSize: number;
  titleLineHeight: number;
  titleMaxLines: number;
  dateSize: number;
  linkSize: number;
}

function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, Math.round(value)));
}

/**
 * Card geometry from the photo's native pixel size.
 *
 * The long side is capped (`SHARE_CARD_MAX_PX`) so a 12 MP phone photo does not allocate a
 * 48 MB canvas; the aspect ratio is preserved exactly, which is what keeps the photo
 * uncropped. Typography is derived from the card width and then clamped, so a narrow portrait
 * card and a wide landscape card read with the same hierarchy.
 */
export function computeShareCardLayout(
  source: { width: number; height: number },
  maxPx: number = SHARE_CARD_MAX_PX
): ShareCardLayout {
  const sourceWidth = clampInt(source.width, 1, 200_000);
  const sourceHeight = clampInt(source.height, 1, 200_000);
  const cap = clampInt(maxPx, 320, 4096);
  const longSide = Math.max(sourceWidth, sourceHeight);
  const scale = longSide > cap ? cap / longSide : 1;

  const width = Math.max(1, Math.round(sourceWidth * scale));
  const height = Math.max(1, Math.round(sourceHeight * scale));

  const padding = clampInt(width * 0.048, 16, 64);
  const logoSize = clampInt(width * 0.04, 20, 56);
  const headerTextSize = clampInt(logoSize * 0.72, 13, 34);
  const headerMin = logoSize + clampInt(padding * 1.2, 12, 64);
  const headerHeight = Math.max(
    headerMin,
    Math.min(Math.round(height * 0.3), Math.round(height * 0.12))
  );

  const titleSize = clampInt(width * 0.052, 20, 72);
  const titleLineHeight = Math.round(titleSize * 1.2);
  const dateSize = clampInt(width * 0.028, 13, 34);
  const linkSize = clampInt(width * 0.024, 12, 30);

  // The scrim must be tall enough for its own content, never so tall that it swallows the photo.
  const oneLineBlock = padding * 2 + titleLineHeight + dateSize * 1.7 + linkSize * 1.7;
  const twoLineBlock = oneLineBlock + titleLineHeight;
  const scrimFloor = Math.round(height * 0.42);
  const scrimCeiling = Math.round(height * 0.74);
  const scrimHeight = Math.min(scrimCeiling, Math.max(scrimFloor, oneLineBlock));
  const titleMaxLines = twoLineBlock <= scrimHeight ? 2 : 1;

  return {
    width,
    height,
    scale,
    padding,
    logoSize,
    headerTextSize,
    headerHeight,
    scrimHeight,
    titleSize,
    titleLineHeight,
    titleMaxLines,
    dateSize,
    linkSize,
  };
}

/** The loaded Inter stack (hashed next/font family included), so canvas text matches the UI. */
export function resolveCanvasFontFamily(): string {
  const fallback = "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";
  if (typeof window === 'undefined' || typeof document === 'undefined') return fallback;
  try {
    const computed = window.getComputedStyle(document.body).fontFamily?.trim();
    return computed || fallback;
  } catch {
    return fallback;
  }
}

/**
 * Awaits the exact face weights the card draws, bounded by `timeoutMs`.
 *
 * The card must never wait on `document.fonts.ready` (that settles every face on the page) and
 * must never hang on a cold font cache: past the budget the card draws with the fallback stack.
 */
export async function loadShareCardFonts(
  fontFamily: string,
  layout: ShareCardLayout,
  timeoutMs: number = SHARE_CARD_FONT_READY_TIMEOUT_MS
): Promise<void> {
  if (typeof document === 'undefined' || typeof document.fonts?.load !== 'function') return;

  const specs = [
    `900 ${layout.titleSize}px ${fontFamily}`,
    `600 ${layout.dateSize}px ${fontFamily}`,
    `500 ${layout.linkSize}px ${fontFamily}`,
  ];

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      Promise.all(specs.map((spec) => document.fonts.load(spec).catch(() => []))),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, Math.max(200, timeoutMs));
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

type LetterSpacingContext = CanvasRenderingContext2D & { letterSpacing?: string };

function setLetterSpacing(ctx: CanvasRenderingContext2D, value: string): void {
  try {
    (ctx as LetterSpacingContext).letterSpacing = value;
  } catch {
    // Older engines ignore letter spacing on canvas; the layout already tolerates it.
  }
}

/** Cuts `text` to one line that fits `maxWidth`, trimming from the end with an ellipsis. */
export function fitTextToWidth(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string {
  const trimmed = text.trim();
  if (!trimmed || maxWidth <= 0) return '';
  if (ctx.measureText(trimmed).width <= maxWidth) return trimmed;

  const ellipsis = '…';
  let low = 0;
  let high = trimmed.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    const candidate = `${trimmed.slice(0, mid).trimEnd()}${ellipsis}`;
    if (ctx.measureText(candidate).width <= maxWidth) low = mid;
    else high = mid - 1;
  }
  return low === 0 ? ellipsis : `${trimmed.slice(0, low).trimEnd()}${ellipsis}`;
}

/**
 * Cuts `text` to one line keeping its tail (`…r/abc123`), so a long asset origin can never hide
 * the report id, which is the only part of a permalink a reader needs.
 */
export function fitTextToWidthMiddle(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string {
  const trimmed = text.trim();
  if (!trimmed || maxWidth <= 0) return '';
  if (ctx.measureText(trimmed).width <= maxWidth) return trimmed;

  for (let keep = trimmed.length - 1; keep > 0; keep--) {
    const candidate = `…${trimmed.slice(-keep)}`;
    if (ctx.measureText(candidate).width <= maxWidth) return candidate;
  }
  return '…';
}



/** Greedy word wrap limited to `maxLines`, ellipsising whatever does not fit. */
export function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number
): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (!words.length || maxLines < 1 || maxWidth <= 0) return [];

  const lines: string[] = [];
  let current = '';

  for (let index = 0; index < words.length; index++) {
    const word = words[index];
    const candidate = current ? `${current} ${word}` : word;

    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
      continue;
    }

    if (current) {
      lines.push(current);
      if (lines.length === maxLines - 1) {
        lines.push(fitTextToWidth(ctx, words.slice(index).join(' '), maxWidth));
        return lines;
      }
      current = word;
      continue;
    }

    // A single word wider than the line box: clip it rather than overflow the card.
    lines.push(fitTextToWidth(ctx, word, maxWidth));
    if (lines.length === maxLines) return lines;
  }

  if (current) lines.push(fitTextToWidth(ctx, current, maxWidth));
  return lines.slice(0, maxLines);
}

function roundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  radius: number
): void {
  const r = Math.max(0, Math.min(radius, size / 2));
  ctx.beginPath();
  if (typeof ctx.roundRect === 'function') {
    ctx.roundRect(x, y, size, size, r);
    return;
  }
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + size - r, y);
  ctx.arcTo(x + size, y, x + size, y + r, r);
  ctx.lineTo(x + size, y + size - r);
  ctx.arcTo(x + size, y + size, x + size - r, y + size, r);
  ctx.lineTo(x + r, y + size);
  ctx.arcTo(x, y + size, x, y + size - r, r);
  ctx.lineTo(x, y + r);
  ctx.arcTo(x, y, x + r, y, r);
  ctx.closePath();
}

/** Draws the app mark (rounded accent square + white megaphone) at `size` px. */
export function drawShareLogo(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  accent: string = MAP_PIN_COLORS.accent
): void {
  const logo = SHARE_CARD_LOGO;
  const unit = size / logo.viewBox;
  ctx.save();

  roundedRectPath(ctx, x, y, size, logo.cornerRadius * unit);
  ctx.fillStyle = accent;
  ctx.fill();

  if (typeof Path2D === 'function') {
    ctx.translate(x + logo.glyphOffset.x * unit, y + logo.glyphOffset.y * unit);
    ctx.scale(logo.glyphScale * unit, logo.glyphScale * unit);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = logo.glyphStroke;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const pathData of logo.glyphPaths) {
      ctx.stroke(new Path2D(pathData));
    }
  }

  ctx.restore();
}

export interface ShareCardDrawParams {
  ctx: CanvasRenderingContext2D;
  layout: ShareCardLayout;
  fontFamily: string;
  title: string;
  /** Pre-formatted secondary line, e.g. `Posted Jan 4, 2026`. */
  dateLabel: string;
  permalink: string;
  /** Photo to rasterize; omitted/null renders the labelled placeholder plate. */
  image?: CanvasImageSource | null;
  appName?: string;
  accent?: string;
}

/** Convenience label for the secondary line, shared by every caller. */
export function buildShareDateLabel(createdAt: string): string {
  return `Posted ${formatReportDate(createdAt)}`;
}


function drawPhotoPlaceholder(
  ctx: CanvasRenderingContext2D,
  layout: ShareCardLayout,
  fontFamily: string,
  accent: string
): void {
  ctx.fillStyle = MAP_PIN_COLORS.neutralLight;
  ctx.fillRect(0, 0, layout.width, layout.height);

  const markSize = Math.round(Math.min(layout.width, layout.height) * 0.22);
  const markX = Math.round((layout.width - markSize) / 2);
  const markY = Math.round((layout.height - markSize) / 2 - layout.scrimHeight * 0.25);
  drawShareLogo(ctx, markX, markY, markSize, accent);

  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `600 ${Math.max(13, Math.round(markSize * 0.18))}px ${fontFamily}`;
  ctx.fillStyle = CARD_PLACEHOLDER_INK;
  ctx.fillText('Photo unavailable', layout.width / 2, markY + markSize + markSize * 0.24);
  ctx.restore();
}

function drawAttributionHeader(
  ctx: CanvasRenderingContext2D,
  layout: ShareCardLayout,
  fontFamily: string,
  appName: string,
  accent: string
): void {
  const headerGradient = ctx.createLinearGradient(0, 0, 0, layout.headerHeight);
  headerGradient.addColorStop(0, CARD_HEADER_INK);
  headerGradient.addColorStop(1, 'rgba(12,10,9,0)');
  ctx.fillStyle = headerGradient;
  ctx.fillRect(0, 0, layout.width, layout.headerHeight);

  const logoSize = layout.logoSize;
  const logoY = Math.max(
    Math.round(layout.padding * 0.6),
    Math.round((layout.headerHeight - logoSize) / 2)
  );
  const centerY = logoY + logoSize / 2;
  const availableWidth = layout.width - layout.padding * 2;
  const gap = Math.round(layout.headerTextSize * 0.6);

  ctx.save();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';

  ctx.font = `500 ${layout.headerTextSize}px ${fontFamily}`;
  const prefix = fitTextToWidth(ctx, 'Reported through', Math.round(availableWidth * 0.42));
  const prefixWidth = ctx.measureText(prefix).width;

  ctx.font = `900 ${layout.headerTextSize}px ${fontFamily}`;
  const name = fitTextToWidth(
    ctx,
    appName,
    Math.max(0, availableWidth - prefixWidth - logoSize - gap * 2)
  );
  const nameWidth = ctx.measureText(name).width;

  // Center the whole attribution block (`Reported through [mark] AppName`) in the header band.
  const blockWidth = prefixWidth + gap + logoSize + gap + nameWidth;
  let cursorX = Math.max(layout.padding, Math.round((layout.width - blockWidth) / 2));

  ctx.font = `500 ${layout.headerTextSize}px ${fontFamily}`;
  ctx.fillStyle = 'rgba(255,255,255,0.9)';
  if (prefix) ctx.fillText(prefix, cursorX, centerY);
  cursorX += prefixWidth + gap;

  drawShareLogo(ctx, cursorX, logoY, logoSize, accent);
  cursorX += logoSize + gap;

  ctx.font = `900 ${layout.headerTextSize}px ${fontFamily}`;
  ctx.fillStyle = '#ffffff';
  ctx.fillText(name, cursorX, centerY);
  ctx.restore();
}


function drawLowerThird(
  ctx: CanvasRenderingContext2D,
  layout: ShareCardLayout,
  params: Pick<ShareCardDrawParams, 'title' | 'dateLabel' | 'permalink' | 'fontFamily'>
): void {
  const { width, height, padding } = layout;
  const { fontFamily } = params;
  const contentWidth = width - padding * 2;
  const scrimTop = height - layout.scrimHeight;

  const scrim = ctx.createLinearGradient(0, scrimTop, 0, height);
  scrim.addColorStop(0, 'rgba(12,10,9,0)');
  scrim.addColorStop(0.45, 'rgba(12,10,9,0.62)');
  scrim.addColorStop(1, CARD_SCRIM_INK);
  ctx.fillStyle = scrim;
  ctx.fillRect(0, scrimTop, width, layout.scrimHeight);

  ctx.save();
  ctx.beginPath();
  ctx.rect(padding, scrimTop, contentWidth, layout.scrimHeight);
  ctx.clip();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';

  // Stacked from the bottom edge so the permalink always sits on the padding baseline.
  const linkBaseline = height - padding - Math.round(layout.linkSize * 0.2);
  const dateBaseline = linkBaseline - Math.round(layout.linkSize * 1.7);
  const titleLastBaseline = dateBaseline - Math.round(layout.dateSize * 1.7);

  // Primary: report title, weighted like the detail heading (font-black, tight tracking).
  ctx.font = `900 ${layout.titleSize}px ${fontFamily}`;
  setLetterSpacing(ctx, '-0.02em');
  const titleLines = wrapTextLines(ctx, params.title, contentWidth, layout.titleMaxLines);
  const titleFirstBaseline = titleLastBaseline - (titleLines.length - 1) * layout.titleLineHeight;
  ctx.fillStyle = '#ffffff';
  titleLines.forEach((line, index) => {
    ctx.fillText(line, padding, titleFirstBaseline + index * layout.titleLineHeight);
  });
  setLetterSpacing(ctx, '0px');

  // Secondary: posted date.
  ctx.font = `600 ${layout.dateSize}px ${fontFamily}`;
  ctx.fillStyle = 'rgba(255,255,255,0.82)';
  ctx.fillText(fitTextToWidth(ctx, params.dateLabel, contentWidth), padding, dateBaseline);

  // Tertiary: permanent link.
  ctx.font = `500 ${layout.linkSize}px ${fontFamily}`;
  ctx.fillStyle = 'rgba(255,255,255,0.72)';
  ctx.fillText(fitTextToWidthMiddle(ctx, params.permalink, contentWidth), padding, linkBaseline);

  ctx.restore();
}

/**
 * Draws the full card: photo (or placeholder plate), attribution header, lower-third scrim and
 * the report title / posted date / permalink block.
 */
export function drawShareCard(params: ShareCardDrawParams): void {
  const { ctx, layout, fontFamily } = params;
  const appName = params.appName || APP_NAME;
  const accent = params.accent || MAP_PIN_COLORS.accent;

  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  if (params.image) {
    // A neutral base under the photo keeps a transparent source from showing through the JPEG.
    ctx.fillStyle = MAP_PIN_COLORS.neutralLight;
    ctx.fillRect(0, 0, layout.width, layout.height);
    ctx.drawImage(params.image, 0, 0, layout.width, layout.height);
  } else {
    drawPhotoPlaceholder(ctx, layout, fontFamily, accent);
  }

  ctx.restore();

  drawAttributionHeader(ctx, layout, fontFamily, appName, accent);
  drawLowerThird(ctx, layout, params);
}

