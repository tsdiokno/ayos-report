export const runtime = 'edge';

import { NextRequest, NextResponse } from 'next/server';
import { ReverseGeocodeQuerySchema } from '@/lib/moderation/schemas';
import { reverseGeocodeOnServer } from '@/lib/serverGeocoding';
import { checkRateLimit, getClientIp } from '@/lib/serverSecurity';
import { getEffectiveRateLimitMax } from '@/lib/spikeProtection';
import { getCachedThrottleStage } from '@/lib/systemConfig';

export const dynamic = 'force-dynamic';

/**
 * Rate-limited, coordinate-cached reverse geotagging proxy for map pin placement.
 * Uses OSM Nominatim on the server (including highway/road classification) and
 * falls back cleanly to the offline Philippine coordinate index on outages.
 */
export async function GET(req: NextRequest) {
  const ip = getClientIp(req);
  const effectiveMax = getEffectiveRateLimitMax(45, getCachedThrottleStage());
  const limit = checkRateLimit(`geo-reverse:${ip}`, effectiveMax, 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { ok: false, error: 'Reverse geocoding rate limit reached.' },
      {
        status: 429,
        headers: {
          'Retry-After': String(limit.retryAfterSeconds),
          'Cache-Control': 'no-store, max-age=0',
        },
      }
    );
  }

  const parsed = ReverseGeocodeQuerySchema.safeParse({
    lat: req.nextUrl.searchParams.get('lat'),
    lng: req.nextUrl.searchParams.get('lng'),
  });

  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: 'Valid lat and lng query parameters are required.' },
      { status: 400, headers: { 'Cache-Control': 'no-store, max-age=0' } }
    );
  }

  const address = await reverseGeocodeOnServer(parsed.data.lat, parsed.data.lng);

  return NextResponse.json(
    {
      ok: true,
      address,
    },
    {
      headers: {
        'Cache-Control': 'no-store, max-age=0',
      },
    }
  );
}
