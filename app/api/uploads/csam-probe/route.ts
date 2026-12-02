import { NextRequest, NextResponse } from 'next/server';
import { API_BODY_LIMITS, API_RATE_LIMITS, TERMINAL_BLOCK_FALLBACK_MESSAGE } from '@/lib/constants';
import { enforceWriteRateLimit } from '@/lib/api/writeGuard';
import { parseVerifiedPostingBody } from '@/lib/api/verifySessionGate';
import { probeCloudflareCacheFor451 } from '@/lib/csam/probe';
import { verifyDraftDeleteToken } from '@/lib/csam/tokens';
import { CsamProbeRequestSchema } from '@/lib/moderation/schemas';
import { zodErrorTo422Response } from '@/lib/moderation/serverResponse';
import { getClientIp, hashClientIp } from '@/lib/serverSecurity';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    const rateLimited = enforceWriteRateLimit(
      `uploads-csam-probe:${ip}`,
      API_RATE_LIMITS.CREATE_REPORT.max * 3,
      API_RATE_LIMITS.CREATE_REPORT.windowMs,
      'Too many upload verification requests. Please wait a moment.'
    );
    if (rateLimited) return rateLimited;

    const parsed = await parseVerifiedPostingBody({
      req,
      ip,
      maxBytes: API_BODY_LIMITS.PRESIGN_BYTES,
    });
    if (!parsed.ok) return parsed.response;

    const schemaCheck = CsamProbeRequestSchema.safeParse(parsed.data);
    if (!schemaCheck.success) {
      return zodErrorTo422Response(schemaCheck.error, 'photo');
    }

    const { r2Key, draftDeleteToken } = schemaCheck.data;
    const tokenPayload = verifyDraftDeleteToken(draftDeleteToken, r2Key);
    if (!tokenPayload) {
      return NextResponse.json(
        { ok: false, error: 'Invalid or expired draft verification token.' },
        { status: 403 }
      );
    }

    const ipHash = tokenPayload.ipHash || (await hashClientIp(ip));
    const probeRes = await probeCloudflareCacheFor451({
      key: r2Key,
      ipHash,
      userAgent: req.headers.get('user-agent'),
    });

    if (probeRes.blocked) {
      return NextResponse.json(
        {
          ok: false,
          error: TERMINAL_BLOCK_FALLBACK_MESSAGE,
          field: 'photo',
          code: 'SAFETY_POLICY_VIOLATION',
          message: TERMINAL_BLOCK_FALLBACK_MESSAGE,
          terminal: true,
        },
        {
          status: 451,
          headers: { 'Cache-Control': 'no-store, max-age=0' },
        }
      );
    }

    return NextResponse.json(
      {
        ok: true,
        enabled: probeRes.enabled,
        csamProbeToken: probeRes.probeToken,
      },
      { headers: { 'Cache-Control': 'no-store, max-age=0' } }
    );
  } catch (err) {
    console.error('POST /api/uploads/csam-probe error:', err);
    return NextResponse.json(
      { ok: false, error: 'Unable to verify uploaded photo right now.' },
      { status: 500 }
    );
  }
}
