export const runtime = 'edge';

import { NextRequest, NextResponse } from 'next/server';
import { getServerReportById, PersistenceConfigError } from '@/lib/db/serverStore';
import { hydrateUrbanReport } from '@/lib/db/migrations';

export const dynamic = 'force-dynamic';

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const found = await getServerReportById(id);

    if (!found) {
      return NextResponse.json({ error: 'Report not found.' }, { status: 404 });
    }

    const hydrated = hydrateUrbanReport(found.report, found.fixProofs);
    return NextResponse.json(
      {
        report: hydrated,
        fixProofs: found.fixProofs,
      },
      {
        headers: {
          'Cache-Control': 'no-store, max-age=0',
        },
      }
    );
  } catch (error) {
    console.error('GET /api/reports/[id] error:', error);
    const status = error instanceof PersistenceConfigError ? error.status : 500;
    return NextResponse.json(
      {
        error:
          error instanceof PersistenceConfigError
            ? error.message
            : 'Failed to load report.',
      },
      { status }
    );
  }
}
