import { APP_NAME } from './brand';
import {
  DISPATCH_CARD_MAX_BYTES,
  DISPATCH_CARD_MAX_PX,
  DISPATCH_CARD_RETRY_PX,
  MAP_PIN_COLORS,
  ROUTING_BACKFILL_CARD_QUALITIES,
} from './constants';
import { buildReportPermalink } from './reportShare';
import {
  SHARE_CARD_LOGO,
  buildShareDateLabel,
  computeShareCardLayout,
  fitTextToWidth,
  fitTextToWidthMiddle,
  wrapTextLines,
  type ShareCardLayout,
} from './reportShareCard';
import { deriveReportDisplayTitle } from './reportTitle';
import type { ReportRecord } from './types';

/**
 * Server-side (Node) share-card rasteriser for the armed weekly routing backfill.
 *
 * The dispatch path's normal card is rendered on the citizen's device
 * (`lib/reportShareCardRaster.ts`, canvas-only). The backfill mails old reports with no browser
 * involved, so this composes the *same* card — same geometry (`computeShareCardLayout`), same
 * title/date/permalink fitting (`wrapTextLines` / `fitTextToWidth` / `fitTextToWidthMiddle`),
 * same logo (`SHARE_CARD_LOGO`), same lower-third scrim and placeholder plate — as a fixed SVG
 * overlay rasterised by sharp over the stored photo. Only the photo draw is different (sharp
 * instead of `<canvas>`); nothing here is browser-reachable (sharp is a script-only dependency).
 *
 * Failure mode: throws. The caller (`lib/reportRoutingBackfill/run.ts`) treats a failed render
 * as a failed record and never sends a card-less or stale-location mail.
 */

const CARD_HEADER_INK = 'rgba(12,10,9,0.58)';
const CARD_SCRIM_INK = 'rgba(12,10,9,0.94)';
const CARD_PLACEHOLDER_INK = '#78716c';
const SERVER_CARD_FONT_FAMILY = "Inter, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";
const PLACEHOLDER_SIZE = { width: 1440, height: 900 } as const;

export interface ServerShareCard {
  dataUrl: string;
  bytes: number;
  contentType: 'image/jpeg';
  width: number;
  height: number;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Minimal `CanvasRenderingContext2D` stand-in exposing only `font` + `measureText`, so the pure
 * wrapping/ellipsis helpers in `reportShareCard.ts` run unchanged on the server. Widths are a
 * deterministic per-weight heuristic (no font rasterisation in Node); the helpers only use it
 * to decide where to break/ellipsise.
 */
function createTextMeasurer(): CanvasRenderingContext2D {
  let px = 16;
  let weight = 500;
  const stub = {
    get font(): string {
      return `${weight} ${px}px ${SERVER_CARD_FONT_FAMILY}`;
    },
    set font(value: string) {
      const pxMatch = /(\d+(?:\.\d+)?)px/.exec(value);
      if (pxMatch) px = Number(pxMatch[1]) || px;
      const weightMatch = /^\s*(400|500|600|700|800|900)\b/.exec(value);
      weight = weightMatch ? Number(weightMatch[1]) : 500;
    },
    measureText(text: string) {
      const factor = weight >= 800 ? 0.6 : weight >= 600 ? 0.56 : 0.52;
      return { width: text.length * px * factor } as TextMetrics;
    },
  };
  return stub as unknown as CanvasRenderingContext2D;
}

function svgLogo(x: number, y: number, size: number, accent: string): string {
  const logo = SHARE_CARD_LOGO;
  const unit = size / logo.viewBox;
  const glyphTransform =
    `translate(${(x + logo.glyphOffset.x * unit).toFixed(2)} ${(y + logo.glyphOffset.y * unit).toFixed(2)}) ` +
    `scale(${(logo.glyphScale * unit).toFixed(4)})`;
  return [
    `<rect x="${x}" y="${y}" width="${size}" height="${size}" rx="${(logo.cornerRadius * unit).toFixed(2)}" fill="${escapeXml(accent)}"/>`,
    `<g transform="${glyphTransform}" fill="none" stroke="#ffffff" stroke-width="${logo.glyphStroke}" stroke-linecap="round" stroke-linejoin="round">`,
    ...logo.glyphPaths.map((d) => `<path d="${escapeXml(d)}"/>`),
    '</g>',
  ].join('');
}

function buildCardOverlaySvg(params: {
  layout: ShareCardLayout;
  title: string;
  dateLabel: string;
  permalink: string;
  hasPhoto: boolean;
  appName?: string;
  accent?: string;
}): string {
  const { layout } = params;
  const { width, height, padding } = layout;
  const appName = params.appName || APP_NAME;
  const accent = params.accent || MAP_PIN_COLORS.accent;
  const ctx = createTextMeasurer();
  const parts: string[] = [];

  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="${escapeXml(SERVER_CARD_FONT_FAMILY)}">`
  );
  parts.push(
    '<defs>',
    '<linearGradient id="card-header" x1="0" y1="0" x2="0" y2="1">',
    `<stop offset="0" stop-color="${CARD_HEADER_INK}"/>`,
    '<stop offset="1" stop-color="rgba(12,10,9,0)"/>',
    '</linearGradient>',
    '<linearGradient id="card-scrim" x1="0" y1="0" x2="0" y2="1">',
    '<stop offset="0" stop-color="rgba(12,10,9,0)"/>',
    '<stop offset="0.45" stop-color="rgba(12,10,9,0.62)"/>',
    `<stop offset="1" stop-color="${CARD_SCRIM_INK}"/>`,
    '</linearGradient>',
    '</defs>'
  );

  if (!params.hasPhoto) {
    // Same labelled placeholder plate the canvas draws when the photo is unreachable.
    const markSize = Math.round(Math.min(width, height) * 0.22);
    const markX = Math.round((width - markSize) / 2);
    const markY = Math.round((height - markSize) / 2 - layout.scrimHeight * 0.25);
    const labelSize = Math.max(13, Math.round(markSize * 0.18));
    parts.push(
      svgLogo(markX, markY, markSize, accent),
      `<text x="${(width / 2).toFixed(1)}" y="${(markY + markSize + markSize * 0.24).toFixed(1)}" text-anchor="middle" dominant-baseline="middle" font-size="${labelSize}" font-weight="600" fill="${CARD_PLACEHOLDER_INK}">Photo unavailable</text>`
    );
  }

  // --- attribution header (same block math as drawAttributionHeader) ---
  parts.push(
    `<rect x="0" y="0" width="${width}" height="${layout.headerHeight}" fill="url(#card-header)"/>`
  );
  const logoSize = layout.logoSize;
  const logoY = Math.max(
    Math.round(padding * 0.6),
    Math.round((layout.headerHeight - logoSize) / 2)
  );
  const centerY = logoY + logoSize / 2;
  const availableWidth = width - padding * 2;
  const gap = Math.round(layout.headerTextSize * 0.6);

  ctx.font = `500 ${layout.headerTextSize}px ${SERVER_CARD_FONT_FAMILY}`;
  const prefix = fitTextToWidth(ctx, 'Reported through', Math.round(availableWidth * 0.42));
  const prefixWidth = ctx.measureText(prefix).width;

  ctx.font = `900 ${layout.headerTextSize}px ${SERVER_CARD_FONT_FAMILY}`;
  const name = fitTextToWidth(
    ctx,
    appName,
    Math.max(0, availableWidth - prefixWidth - logoSize - gap * 2)
  );
  const nameWidth = ctx.measureText(name).width;

  const blockWidth = prefixWidth + gap + logoSize + gap + nameWidth;
  let cursorX = Math.max(padding, Math.round((width - blockWidth) / 2));

  parts.push(
    `<text x="${cursorX.toFixed(1)}" y="${centerY.toFixed(1)}" dominant-baseline="middle" font-size="${layout.headerTextSize}" font-weight="500" fill="rgba(255,255,255,0.9)">${escapeXml(prefix)}</text>`
  );
  cursorX += prefixWidth + gap;
  parts.push(svgLogo(Math.round(cursorX), logoY, logoSize, accent));
  cursorX += logoSize + gap;
  parts.push(
    `<text x="${cursorX.toFixed(1)}" y="${centerY.toFixed(1)}" dominant-baseline="middle" font-size="${layout.headerTextSize}" font-weight="900" fill="#ffffff">${escapeXml(name)}</text>`
  );

  // --- lower third (same baselines and fitting as drawLowerThird) ---
  const scrimTop = height - layout.scrimHeight;
  const contentWidth = width - padding * 2;
  parts.push(
    `<rect x="0" y="${scrimTop}" width="${width}" height="${layout.scrimHeight}" fill="url(#card-scrim)"/>`
  );

  const linkBaseline = height - padding - Math.round(layout.linkSize * 0.2);
  const dateBaseline = linkBaseline - Math.round(layout.linkSize * 1.7);
  const titleLastBaseline = dateBaseline - Math.round(layout.dateSize * 1.7);

  ctx.font = `900 ${layout.titleSize}px ${SERVER_CARD_FONT_FAMILY}`;
  const titleLines = wrapTextLines(ctx, params.title, contentWidth, layout.titleMaxLines);
  const titleFirstBaseline = titleLastBaseline - (titleLines.length - 1) * layout.titleLineHeight;
  const titleLetterSpacing = (-0.02 * layout.titleSize).toFixed(2);
  titleLines.forEach((line, index) => {
    const baseline = titleFirstBaseline + index * layout.titleLineHeight;
    parts.push(
      `<text x="${padding}" y="${baseline}" font-size="${layout.titleSize}" font-weight="900" letter-spacing="${titleLetterSpacing}" fill="#ffffff">${escapeXml(line)}</text>`
    );
  });

  ctx.font = `600 ${layout.dateSize}px ${SERVER_CARD_FONT_FAMILY}`;
  const dateText = fitTextToWidth(ctx, params.dateLabel, contentWidth);
  parts.push(
    `<text x="${padding}" y="${dateBaseline}" font-size="${layout.dateSize}" font-weight="600" fill="rgba(255,255,255,0.82)">${escapeXml(dateText)}</text>`
  );

  ctx.font = `500 ${layout.linkSize}px ${SERVER_CARD_FONT_FAMILY}`;
  const linkText = fitTextToWidthMiddle(ctx, params.permalink, contentWidth);
  parts.push(
    `<text x="${padding}" y="${linkBaseline}" font-size="${layout.linkSize}" font-weight="500" fill="rgba(255,255,255,0.72)">${escapeXml(linkText)}</text>`
  );

  parts.push('</svg>');
  return parts.join('');
}

export interface RenderServerShareCardParams {
  report: ReportRecord;
  origin: string;
  /** Report photo bytes; `null` renders the labelled placeholder plate. */
  photoBytes?: Buffer | null;
  maxBytes?: number;
}

/**
 * Draws the report share card on the server and returns it as a JPEG data URL sized for the
 * dispatch attachment (same shape `POST /api/reports/[id]/dispatch` accepts). Tries descending
 * JPEG qualities at the dispatch cap, then the smaller retry cap; throws when nothing fits.
 */
export async function renderReportShareCardDataUrl(
  params: RenderServerShareCardParams
): Promise<ServerShareCard> {
  const { report, origin } = params;
  const maxBytes = params.maxBytes ?? DISPATCH_CARD_MAX_BYTES;
  const sharpModule = await import('sharp');
  const sharp = sharpModule.default;

  let photoBytes = params.photoBytes ?? null;
  let sourceSize: { width: number; height: number } = PLACEHOLDER_SIZE;
  if (photoBytes && photoBytes.byteLength > 0) {
    try {
      const meta = await sharp(photoBytes).metadata();
      if (meta.width && meta.height) sourceSize = { width: meta.width, height: meta.height };
    } catch {
      // Unreadable photo: fall through to the placeholder plate rather than fail the row here.
      photoBytes = null;
    }
  }

  const title = deriveReportDisplayTitle({ category: report.category, location: report.location });
  const dateLabel = buildShareDateLabel(report.createdAt);
  const permalink = buildReportPermalink(report.id, origin.replace(/\/+$/, ''));

  const attempts: Array<{ maxPx: number; quality: number }> = [
    ...ROUTING_BACKFILL_CARD_QUALITIES.map((quality) => ({
      maxPx: DISPATCH_CARD_MAX_PX,
      quality,
    })),
    ...ROUTING_BACKFILL_CARD_QUALITIES.map((quality) => ({
      maxPx: DISPATCH_CARD_RETRY_PX,
      quality,
    })),
  ];

  let lastBytes = 0;
  for (const attempt of attempts) {
    const layout = computeShareCardLayout(sourceSize, attempt.maxPx);
    const overlay = buildCardOverlaySvg({
      layout,
      title,
      dateLabel,
      permalink,
      hasPhoto: Boolean(photoBytes),
    });

    const base = photoBytes
      ? sharp(photoBytes).rotate().resize(layout.width, layout.height, { fit: 'cover' })
      : sharp({
          create: {
            width: layout.width,
            height: layout.height,
            channels: 3,
            background: MAP_PIN_COLORS.neutralLight,
          },
        });

    const rendered = await base
      .composite([{ input: Buffer.from(overlay, 'utf8') }])
      .jpeg({ quality: Math.round(attempt.quality * 100) })
      .toBuffer();

    lastBytes = rendered.byteLength;
    if (rendered.byteLength <= maxBytes) {
      return {
        dataUrl: `data:image/jpeg;base64,${rendered.toString('base64')}`,
        bytes: rendered.byteLength,
        contentType: 'image/jpeg',
        width: layout.width,
        height: layout.height,
      };
    }
  }

  throw new Error(`card_too_large (${lastBytes} bytes > ${maxBytes})`);
}
