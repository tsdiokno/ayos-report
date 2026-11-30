export const runtime = 'edge';

import { NextResponse } from 'next/server';
import { getSystemStatus } from '@/lib/systemConfig';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const status = await getSystemStatus();
    return NextResponse.json(status, {
      headers: {
        'Cache-Control': 'public, s-maxage=15, stale-while-revalidate=30',
      },
    });
  } catch (err) {
    console.error('GET /api/system-status error:', err);
    return NextResponse.json(
      {
        canSubmit: true,
        readOnly: false,
      },
      {
        status: 200,
        headers: {
          'Cache-Control': 'public, s-maxage=15, stale-while-revalidate=30',
        },
      }
    );
  }
}
