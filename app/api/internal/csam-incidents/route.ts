import { NextRequest, NextResponse } from 'next/server';
import { enforceCsamAdminAccess } from '@/lib/csam/adminGate';
import { listCsamIncidents } from '@/lib/csam/incidentStore';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const denied = enforceCsamAdminAccess(req);
  if (denied) return denied;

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
