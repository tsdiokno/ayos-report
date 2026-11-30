export const runtime = 'edge';

import { NextRequest, NextResponse } from 'next/server';
import { isValidStaticR2Key } from '@/lib/assetUrl';
import { TERMINAL_BLOCK_FALLBACK_MESSAGE } from '@/lib/constants';
import { executeCsam451Takedown } from '@/lib/csam/takedown';
import { buildCompactReportsFeed, STATIC_FEED_CACHE_CONTROL } from '@/lib/feedSync';
import { getR2Object, isR2Configured } from '@/lib/r2Storage';
import { getClientIp, hashClientIp } from '@/lib/serverSecurity';

export const dynamic = 'force-dynamic';

const MEDIA_CACHE_CONTROL = 'public, s-maxage=86400, stale-while-revalidate=604800';

function getWorkersDefaultCache(): Cache | null {
  const cachesApi = (globalThis as unknown as { caches?: { default?: Cache } }).caches;
  return cachesApi?.default ?? null;
}

function resolveSafeContentType(key: string, upstreamType?: string | null): string {
  const lower = key.toLowerCase();
  if (lower === 'reports.json') return 'application/json; charset=utf-8';
  if (lower.endsWith('.pmtiles')) return 'application/vnd.pmtiles';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (upstreamType && !upstreamType.toLowerCase().includes('svg') && !upstreamType.toLowerCase().includes('html')) {
    return upstreamType;
  }
  return 'application/octet-stream';
}

function buildCdnHeaders(params: {
  key: string;
  cacheControl: string;
  upstream?: Response;
}): Headers {
  const headers = new Headers();
  headers.set('Content-Type', resolveSafeContentType(params.key, params.upstream?.headers.get('content-type')));
  headers.set('Cache-Control', params.cacheControl);
  headers.set('X-Content-Type-Options', 'nosniff');

  if (params.upstream) {
    for (const h of ['etag', 'last-modified', 'content-length', 'content-range', 'accept-ranges']) {
      const val = params.upstream.headers.get(h);
      if (val) headers.set(h, val);
    }
  }
  if (params.key.toLowerCase().endsWith('.pmtiles') && !headers.has('accept-ranges')) {
    headers.set('Accept-Ranges', 'bytes');
  }
  return headers;
}

/**
 * Edge-cached public R2 proxy (`/cdn/[...key]`).
 * Explicitly blocks private `quarantine/` prefixes and intercepts HTTP 451 takedown signals.
 */
export async function GET(
  req: NextRequest,
  context: { params: Promise<{ key: string[] }> }
) {
  try {
    const { key: segments } = await context.params;
    if (!Array.isArray(segments) || segments.length === 0) {
      return NextResponse.json({ error: 'Asset key is required.' }, { status: 400 });
    }

    const joinedKey = segments.join('/');
    if (joinedKey.startsWith('quarantine/') || joinedKey.includes('/quarantine/')) {
      return NextResponse.json({ error: 'Forbidden.' }, { status: 403 });
    }

    if (
      joinedKey.includes('..') ||
      joinedKey.includes('\\') ||
      !isValidStaticR2Key(joinedKey)
    ) {
      return NextResponse.json({ error: 'Invalid or unsupported asset key.' }, { status: 400 });
    }

    const cacheControl =
      joinedKey === 'reports.json' ? STATIC_FEED_CACHE_CONTROL : MEDIA_CACHE_CONTROL;

    const rangeHeader = req.headers.get('range');
    const isCacheableGet = !rangeHeader;
    const edgeCache = isCacheableGet ? getWorkersDefaultCache() : null;
    const cacheRequest = edgeCache
      ? new Request(new URL(`/cdn/${joinedKey}`, req.url).toString(), { method: 'GET' })
      : null;

    if (edgeCache && cacheRequest) {
      const cached = await edgeCache.match(cacheRequest);
      if (cached) {
        return cached;
      }
    }

    if (!isR2Configured()) {
      if (joinedKey === 'reports.json') {
        const feed = await buildCompactReportsFeed();
        const res = NextResponse.json(feed, {
          headers: {
            'Cache-Control': STATIC_FEED_CACHE_CONTROL,
            'X-Content-Type-Options': 'nosniff',
          },
        });
        if (edgeCache && cacheRequest) {
          await edgeCache.put(cacheRequest, res.clone()).catch(() => {});
        }
        return res;
      }
      return NextResponse.json({ error: 'Object not found.' }, { status: 404 });
    }

    const upstream = await getR2Object(joinedKey, req.headers);
    if (!upstream) {
      return NextResponse.json({ error: 'Storage unavailable.' }, { status: 503 });
    }

    if (upstream.status === 451) {
      if (edgeCache && cacheRequest) {
        await edgeCache.delete(cacheRequest).catch(() => {});
      }
      const ipHash = await hashClientIp(getClientIp(req)).catch(() => null);
      await executeCsam451Takedown({
        triggerSource: 'cdn_451_intercept',
        r2PublicKey: joinedKey,
        ipHash,
        networkMetadata: {
          probeUrl: req.url,
          probeHttpStatus: 451,
          cfRay: upstream.headers.get('cf-ray') || req.headers.get('cf-ray') || undefined,
          cfCacheStatus: upstream.headers.get('cf-cache-status') || undefined,
          userAgent: req.headers.get('user-agent') || undefined,
        },
      });
      return NextResponse.json(
        { error: TERMINAL_BLOCK_FALLBACK_MESSAGE },
        {
          status: 451,
          headers: {
            'Cache-Control': 'no-store, max-age=0',
            'X-Content-Type-Options': 'nosniff',
          },
        }
      );
    }

    if (upstream.status === 404 && joinedKey === 'reports.json') {
      const feed = await buildCompactReportsFeed();
      const fallbackRes = NextResponse.json(feed, {
        headers: {
          'Cache-Control': STATIC_FEED_CACHE_CONTROL,
          'X-Content-Type-Options': 'nosniff',
        },
      });
      if (edgeCache && cacheRequest) {
        await edgeCache.put(cacheRequest, fallbackRes.clone()).catch(() => {});
      }
      return fallbackRes;
    }

    if (upstream.status === 304) {
      return new Response(null, {
        status: 304,
        headers: buildCdnHeaders({ key: joinedKey, cacheControl, upstream }),
      });
    }

    if (!upstream.ok && upstream.status !== 206) {
      return NextResponse.json(
        { error: upstream.status === 404 ? 'Object not found.' : 'Failed to fetch asset.' },
        { status: upstream.status }
      );
    }

    const res = new Response(upstream.body, {
      status: upstream.status,
      headers: buildCdnHeaders({ key: joinedKey, cacheControl, upstream }),
    });

    if (edgeCache && cacheRequest && res.status === 200) {
      await edgeCache.put(cacheRequest, res.clone()).catch(() => {});
    }

    return res;
  } catch (err) {
    console.error('GET /cdn/[...key] error:', err);
    return NextResponse.json({ error: 'Failed to serve cached asset.' }, { status: 500 });
  }
}
