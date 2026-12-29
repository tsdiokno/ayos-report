import { NextRequest, NextResponse } from 'next/server';
import {
  ARCHIVE_COMPACT_AGE_DAYS,
  ARCHIVE_COMPACT_MAX_PX,
  ARCHIVE_COMPACT_QUALITY,
} from '@/lib/constants';
import { extractR2MediaKey, getAssetsBaseUrl, getConfiguredAssetOrigin } from '@/lib/assetUrl';
import { getSupabaseClient, isSupabaseConfigured } from '@/lib/db/supabaseStore';
import { syncReportsFeedToR2 } from '@/lib/feedSync';
import { isR2Configured, putR2Object } from '@/lib/r2Storage';
import { verifyCronBearerToken } from '@/lib/serverSecurity';
import { invalidateSystemStatusCache } from '@/lib/systemConfig';

export const dynamic = 'force-dynamic';

const MAX_BATCH = 25;

function toAllowedOrigin(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.origin : null;
  } catch {
    return null;
  }
}

/**
 * Builds the only URL this route will ever fetch: a regex-validated R2 media key placed on an
 * origin that comes from server configuration (`APP_URL`, `NEXT_PUBLIC_ASSETS_BASE_URL`,
 * `R2_PUBLIC_BASE_URL`) — never from the stored row's host and never from the request Host.
 * Returns null when no configured origin can serve the key, so the row is skipped rather than
 * fetched from an untrusted host.
 */
function resolveCompactionSourceUrl(rawUrl: string, key: string): string | null {
  const assetBase = getAssetsBaseUrl();
  const configuredAssetOrigin = getConfiguredAssetOrigin();
  const r2PublicBase = (process.env.R2_PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '');
  const r2PublicOrigin = toAllowedOrigin(r2PublicBase);
  const appOrigin = toAllowedOrigin(process.env.APP_URL || '');

  const allowedOrigins = new Set(
    [configuredAssetOrigin, r2PublicOrigin, appOrigin].filter((o): o is string => Boolean(o))
  );

  // A stored absolute URL is honored only when its origin is allow-listed and its path is the
  // validated key; query, hash and credentials are dropped.
  try {
    const stored = new URL(rawUrl);
    if (
      (stored.protocol === 'https:' || stored.protocol === 'http:') &&
      allowedOrigins.has(stored.origin) &&
      stored.pathname.endsWith(`/${key}`)
    ) {
      return `${stored.origin}${stored.pathname}`;
    }
  } catch {
    // Not an absolute URL; fall through to the configured bases.
  }

  const bases: string[] = [];
  if (!assetBase.startsWith('/') && configuredAssetOrigin) bases.push(assetBase);
  if (r2PublicOrigin) bases.push(r2PublicBase);
  if (appOrigin) bases.push(`${appOrigin}/cdn`);

  for (const base of bases) {
    try {
      const candidate = new URL(`${base}/${key}`);
      if (allowedOrigins.has(candidate.origin) && candidate.pathname.endsWith(`/${key}`)) {
        return candidate.toString();
      }
    } catch {
      // Try the next configured base.
    }
  }
  return null;
}

async function compactViaCloudflareImages(sourceUrl: string): Promise<Uint8Array | null> {
  const res = await fetch(sourceUrl, {
    cf: {
      image: {
        width: ARCHIVE_COMPACT_MAX_PX,
        height: ARCHIVE_COMPACT_MAX_PX,
        fit: 'scale-down',
        format: 'webp',
        quality: Math.round(ARCHIVE_COMPACT_QUALITY * 100),
      },
    },
  } as RequestInit);

  if (!res.ok) return null;
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  if (!contentType.includes('image/webp')) return null;

  const buf = new Uint8Array(await res.arrayBuffer());
  return buf.byteLength > 0 ? buf : null;
}

/**
 * Non-destructive 90-day resolved media compaction worker.
 * Preserves historical records and exact R2 object keys while downsizing aged photos to 480px WebP thumbnails.
 * Runs via Cloudflare Image Transformations when invoked on Cloudflare, or pairs cleanly with `scripts/compact-media.mjs` in GitHub Actions cron.
 */
export async function GET(req: NextRequest) {
  if (!verifyCronBearerToken(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  if (!isSupabaseConfigured() || !isR2Configured()) {
    return NextResponse.json({
      ok: true,
      compacted: 0,
      skipped: true,
      reason: 'requires_supabase_and_r2',
    });
  }

  try {
    const supabase = getSupabaseClient();
    const cutoffIso = new Date(
      Date.now() - ARCHIVE_COMPACT_AGE_DAYS * 24 * 60 * 60 * 1000
    ).toISOString();

    const { data: candidates, error } = await supabase
      .from('reports')
      .select('id, image_url, secondary_image_url, image_bytes')
      .eq('status', 'resolved')
      .eq('is_demo', false)
      .is('archived_at', null)
      .is('compacted_at', null)
      .lte('resolved_at', cutoffIso)
      .limit(MAX_BATCH);

    if (error) {
      return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
    }

    const rows = (candidates || []) as Array<{
      id: string;
      image_url: string;
      secondary_image_url?: string | null;
      image_bytes?: number | null;
    }>;

    let compactedCount = 0;
    let skippedNoOriginCount = 0;
    const nowIso = new Date().toISOString();

    for (const row of rows) {
      const urls = [row.image_url, row.secondary_image_url].filter((u): u is string => Boolean(u));
      let nextBytes = 0;
      let anyTransformed = false;

      for (const rawUrl of urls) {
        const key = extractR2MediaKey(rawUrl);
        if (!key) continue;
        const sourceUrl = resolveCompactionSourceUrl(rawUrl, key);
        if (!sourceUrl) {
          skippedNoOriginCount += 1;
          continue;
        }

        const transformed = await compactViaCloudflareImages(sourceUrl).catch(() => null);
        if (transformed) {
          await putR2Object({
            key,
            body: transformed,
            contentType: 'image/webp',
            cacheControl: 'public, s-maxage=86400, stale-while-revalidate=604800',
          });
          nextBytes += transformed.byteLength;
          anyTransformed = true;
        }
      }

      if (anyTransformed) {
        const updateData: Record<string, unknown> = {
          compacted_at: nowIso,
          updated_at: nowIso,
          ...(nextBytes > 0
            ? {
                image_bytes: nextBytes,
                image_size_kb: Math.max(1, Math.round(nextBytes / 1024)),
              }
            : {}),
        };
        await supabase.from('reports').update(updateData).eq('id', row.id);
        compactedCount += 1;
      }
    }

    if (skippedNoOriginCount > 0) {
      console.warn(
        `[compact-media] skipped=${skippedNoOriginCount} reason=no_configured_asset_origin (set APP_URL, NEXT_PUBLIC_ASSETS_BASE_URL or R2_PUBLIC_BASE_URL)`
      );
    }

    if (compactedCount > 0) {
      invalidateSystemStatusCache();
      await syncReportsFeedToR2();
    }

    return NextResponse.json(
      {
        ok: true,
        inspected: rows.length,
        compacted: compactedCount,
        skippedNoOrigin: skippedNoOriginCount,
      },
      {
        headers: { 'Cache-Control': 'no-store, max-age=0' },
      }
    );
  } catch (err) {
    console.error('GET /api/cron/compact-media error:', err);
    return NextResponse.json({ ok: false, error: 'Compaction run failed.' }, { status: 500 });
  }
}
