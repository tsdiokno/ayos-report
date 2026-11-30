export const runtime = 'edge';

import { NextRequest, NextResponse } from 'next/server';
import {
  ARCHIVE_COMPACT_AGE_DAYS,
  ARCHIVE_COMPACT_MAX_PX,
  ARCHIVE_COMPACT_QUALITY,
} from '@/lib/constants';
import { extractR2MediaKey, resolvePublicAssetUrl } from '@/lib/assetUrl';
import { getSupabaseClient, isSupabaseConfigured } from '@/lib/db/supabaseStore';
import { syncReportsFeedToR2 } from '@/lib/feedSync';
import { isR2Configured, putR2Object } from '@/lib/r2Storage';
import { verifyCronBearerToken } from '@/lib/serverSecurity';
import { invalidateSystemStatusCache } from '@/lib/systemConfig';

export const dynamic = 'force-dynamic';

const MAX_BATCH = 25;

async function compactViaCloudflareImages(
  reqOrigin: string,
  imageUrl: string
): Promise<Uint8Array | null> {
  const sourceUrl = imageUrl.startsWith('http')
    ? imageUrl
    : `${reqOrigin}${resolvePublicAssetUrl(imageUrl)}`;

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
    const reqOrigin = new URL(req.url).origin;
    const nowIso = new Date().toISOString();

    for (const row of rows) {
      const urls = [row.image_url, row.secondary_image_url].filter((u): u is string => Boolean(u));
      let nextBytes = 0;
      let anyTransformed = false;

      for (const rawUrl of urls) {
        const key = extractR2MediaKey(rawUrl);
        if (!key) continue;

        const transformed = await compactViaCloudflareImages(reqOrigin, rawUrl).catch(() => null);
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

    if (compactedCount > 0) {
      invalidateSystemStatusCache();
      await syncReportsFeedToR2();
    }

    return NextResponse.json(
      {
        ok: true,
        inspected: rows.length,
        compacted: compactedCount,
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
