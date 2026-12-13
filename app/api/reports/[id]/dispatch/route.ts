import { NextRequest, NextResponse } from 'next/server';
import { getServerReportById } from '@/lib/db/serverStore';
import { API_BODY_LIMITS, API_RATE_LIMITS } from '@/lib/constants';
import { getClientIp } from '@/lib/serverSecurity';
import {
  enforceWriteRateLimit,
  parseWriteBody,
  resolveCanonicalReportIdParam,
} from '@/lib/api/writeGuard';
import { enforceVerifiedSubmission } from '@/lib/api/verifySessionGate';
import { DispatchAgencyEmailRequestSchema } from '@/lib/reportDispatch/schema';
import { dispatchReportEmail } from '@/lib/reportDispatch/dispatch';

export const dynamic = 'force-dynamic';

const NO_STORE_HEADERS = { 'Cache-Control': 'no-store, max-age=0' } as const;

/**
 * Sends the agency e-mail for a report that is already stored.
 *
 * Called exactly once, from the successful create flow, so verifications and fix votes can
 * never trigger another mail. Every failure is absorbed here: the citizen's report succeeded,
 * so this endpoint answers 200 with the dispatch outcome instead of turning a mail problem
 * into a submission problem.
 */
export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const ip = getClientIp(req);
    const rateLimited = enforceWriteRateLimit(
      `reports-dispatch:${ip}`,
      API_RATE_LIMITS.DISPATCH_REPORT.max,
      API_RATE_LIMITS.DISPATCH_REPORT.windowMs
    );
    if (rateLimited) return rateLimited;

    const { id: rawId } = await context.params;
    const idCheck = resolveCanonicalReportIdParam(rawId);
    if (!idCheck.ok) return idCheck.response;

    const parsed = await parseWriteBody({
      req,
      maxBytes: API_BODY_LIMITS.DISPATCH_BYTES,
      ip,
      verifyTurnstile: 'optional',
    });
    if (!parsed.ok) return parsed.response;

    const verifyBlock = enforceVerifiedSubmission({
      req,
      body: parsed.data,
      turnstileVerified: parsed.turnstileVerified,
    });
    if (verifyBlock) return verifyBlock;

    const schemaCheck = DispatchAgencyEmailRequestSchema.safeParse(parsed.data);
    if (!schemaCheck.success) {
      return NextResponse.json(
        { error: 'Invalid dispatch payload.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const found = await getServerReportById(idCheck.id);
    if (!found) {
      return NextResponse.json(
        { error: 'Report not found.' },
        { status: 404, headers: NO_STORE_HEADERS }
      );
    }

    const dispatch = await dispatchReportEmail({
      report: found.report,
      origin: req.nextUrl.origin,
      cardDataUrl: schemaCheck.data.cardDataUrl,
    });

    return NextResponse.json({ ok: true, dispatch }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    console.error('POST /api/reports/[id]/dispatch error:', error);
    // The report is already posted; a dispatch fault is reported, never escalated.
    return NextResponse.json(
      { ok: true, dispatch: { status: 'failed', reason: 'internal' } },
      { headers: NO_STORE_HEADERS }
    );
  }
}
