export const runtime = 'edge';

import { NextRequest, NextResponse } from 'next/server';
import { getCsamAdminSecret } from '@/lib/csam/config';
import { listCsamIncidents } from '@/lib/csam/incidentStore';
import { verifyConstantTimeBearer } from '@/lib/csam/tokens';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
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

  const limitParam = Number(req.nextUrl.searchParams.get('limit') || '50');
  const limit = Number.isFinite(limitParam) ? Math.min(200, Math.max(1, Math.floor(limitParam))) : 50;
  const records = await listCsamIncidents(limit);

  const summaries = records.map((rec) => ({
    incidentId: rec.incidentId,
    triggerSource: rec.triggerSource,
    status: rec.status,
    detectedAtUtc: rec.detectedAtUtc,
    detectedAtPht: rec.detectedAtPht,
    preservationExpiresAtUtc: rec.preservationExpiresAtUtc,
    reportId: rec.reportId,
    proofId: rec.proofId,
    r2PublicKey: rec.r2PublicKey,
    quarantineKey: rec.quarantineKey,
    sha256Digest: rec.sha256Digest,
    contentLengthBytes: rec.contentLengthBytes,
  }));

  return NextResponse.json(
    { ok: true, count: summaries.length, incidents: summaries },
    { headers: { 'Cache-Control': 'no-store, max-age=0' } }
  );
}
