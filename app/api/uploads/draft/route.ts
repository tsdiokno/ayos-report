export const runtime = 'edge';

import { NextRequest, NextResponse } from 'next/server';
import { API_BODY_LIMITS, API_RATE_LIMITS } from '@/lib/constants';
import { enforceWriteRateLimit, parseWriteBody } from '@/lib/api/writeGuard';
import { isMediaKeyReferencedActive } from '@/lib/csam/archiveMedia';
import { verifyDraftDeleteToken } from '@/lib/csam/tokens';
import { DeleteDraftRequestSchema } from '@/lib/moderation/schemas';
import { zodErrorTo422Response } from '@/lib/moderation/serverResponse';
import { deleteR2Object } from '@/lib/r2Storage';
import { getClientIp } from '@/lib/serverSecurity';

export const dynamic = 'force-dynamic';

export async function DELETE(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    const rateLimited = enforceWriteRateLimit(
      `uploads-draft-delete:${ip}`,
      API_RATE_LIMITS.CREATE_REPORT.max * 4,
      API_RATE_LIMITS.CREATE_REPORT.windowMs
    );
    if (rateLimited) return rateLimited;

    const parsed = await parseWriteBody({
      req,
      maxBytes: API_BODY_LIMITS.PRESIGN_BYTES,
      ip,
      verifyTurnstile: false,
    });
    if (!parsed.ok) return parsed.response;

    const schemaCheck = DeleteDraftRequestSchema.safeParse(parsed.data);
    if (!schemaCheck.success) {
      return zodErrorTo422Response(schemaCheck.error, 'photo');
    }

    const { r2Key, draftDeleteToken } = schemaCheck.data;
    if (!verifyDraftDeleteToken(draftDeleteToken, r2Key)) {
      return NextResponse.json(
        { ok: false, error: 'Invalid or expired draft cleanup token.' },
        { status: 403 }
      );
    }

    const referenced = await isMediaKeyReferencedActive(r2Key);
    if (referenced) {
      return NextResponse.json(
        { ok: false, error: 'Committed report media cannot be deleted as a draft.' },
        { status: 409 }
      );
    }

    const deleted = await deleteR2Object(r2Key);
    return NextResponse.json({ ok: true, deleted });
  } catch (err) {
    console.error('DELETE /api/uploads/draft error:', err);
    return NextResponse.json({ ok: false, error: 'Draft cleanup failed.' }, { status: 500 });
  }
}
