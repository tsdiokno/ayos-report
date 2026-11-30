export const runtime = 'edge';

import { NextRequest, NextResponse } from 'next/server';
import { syncReportsFeedToR2 } from '@/lib/feedSync';
import { verifyCronBearerToken } from '@/lib/serverSecurity';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  if (!verifyCronBearerToken(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const result = await syncReportsFeedToR2();
  return NextResponse.json(result, {
    status: result.ok ? 200 : 500,
    headers: { 'Cache-Control': 'no-store, max-age=0' },
  });
}
