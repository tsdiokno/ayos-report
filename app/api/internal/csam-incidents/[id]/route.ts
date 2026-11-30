export const runtime = 'edge';

import { NextRequest, NextResponse } from 'next/server';
import { getCsamAdminSecret } from '@/lib/csam/config';
import { getCsamIncidentById } from '@/lib/csam/incidentStore';
import { verifyConstantTimeBearer } from '@/lib/csam/tokens';

export const dynamic = 'force-dynamic';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const adminSecret = getCsamAdminSecret();
  if (!adminSecret) {
    return NextResponse.json(
      { ok: false, error: 'Developer CSAM incident console is not configured.' },
      { status: 503 }
    );
  }

  if (!verifyConstantTimeBearer(req, adminSecret)) {
    return NextResponse.json(
      { ok: false, error: 'Unauthorized.' },
      { status: 401, headers: { 'Cache-Control': 'no-store, max-age=0' } }
    );
  }

  const { id } = await context.params;
  if (!/^CSAM-\d{8}-[A-Z0-9]{6,16}$/i.test(id)) {
    return NextResponse.json({ ok: false, error: 'Invalid incident ID format.' }, { status: 400 });
  }

  const record = await getCsamIncidentById(id.toUpperCase());
  if (!record) {
    return NextResponse.json({ ok: false, error: 'Incident not found.' }, { status: 404 });
  }

  const format = (req.nextUrl.searchParams.get('format') || 'json').toLowerCase();
  if (format === 'markdown' || format === 'md') {
    return new NextResponse(record.incidentReportMarkdown, {
      status: 200,
      headers: {
        'Content-Type': 'text/markdown; charset=utf-8',
        'Content-Disposition': `attachment; filename="${record.incidentId}-report.md"`,
        'Cache-Control': 'no-store, max-age=0',
      },
    });
  }

  return NextResponse.json(
    {
      ok: true,
      incident: record,
    },
    { headers: { 'Cache-Control': 'no-store, max-age=0' } }
  );
}
