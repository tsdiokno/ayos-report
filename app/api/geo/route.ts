export const runtime = 'edge';

import { NextRequest, NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

const INVALID_COUNTRY_CODES = new Set(['XX', 'T1', 'LOCAL', 'UNKNOWN', '']);

function resolveCountryName(code: string): string {
  try {
    const dn = new Intl.DisplayNames(['en'], { type: 'region' });
    return dn.of(code) || code;
  } catch {
    return code;
  }
}

function decodeHeaderValue(val: string | null): string | null {
  if (!val) return null;
  try {
    return decodeURIComponent(val).trim();
  } catch {
    return val.trim();
  }
}

/**
 * Lightweight, privacy-safe country detection from edge/CDN headers
 * (Vercel, Cloudflare, App Engine) without intrusive location prompts.
 */
export async function GET(req: NextRequest) {
  const rawCountry =
    req.headers.get('x-vercel-ip-country') ||
    req.headers.get('cf-ipcountry') ||
    req.headers.get('x-appengine-country') ||
    req.headers.get('x-country-code') ||
    req.headers.get('x-geo-country') ||
    '';

  const countryCode = rawCountry.trim().toUpperCase();

  if (!countryCode || INVALID_COUNTRY_CODES.has(countryCode) || countryCode.length !== 2) {
    return NextResponse.json(
      {
        detected: false,
        inPhilippines: null,
        countryCode: null,
        countryName: null,
        city: null,
        source: 'none',
      },
      { headers: { 'Cache-Control': 'no-store, max-age=0' } }
    );
  }

  const city =
    decodeHeaderValue(req.headers.get('x-vercel-ip-city')) ||
    decodeHeaderValue(req.headers.get('cf-ipcity')) ||
    null;

  return NextResponse.json(
    {
      detected: true,
      inPhilippines: countryCode === 'PH',
      countryCode,
      countryName: resolveCountryName(countryCode),
      city,
      source: 'edge_header',
    },
    { headers: { 'Cache-Control': 'no-store, max-age=0' } }
  );
}
