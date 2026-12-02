import { NextRequest, NextResponse } from 'next/server';
import { PersistenceConfigError, toggleServerVerification } from '@/lib/db/serverStore';
import { checkReportIpDeviceBurst } from '@/lib/serverDeviceAuth';
import { getClientIp } from '@/lib/serverSecurity';
import { VerifyReportRequestSchema } from '@/lib/moderation/schemas';
import { moderateText } from '@/lib/moderation/text';
import {
  buildModeration422Response,
  zodErrorTo422Response,
} from '@/lib/moderation/serverResponse';
import { API_BODY_LIMITS, API_RATE_LIMITS } from '@/lib/constants';
import {
  attachResolvedDeviceCookie,
  enforceWriteRateLimit,
  parseWriteBody,
  resolveCanonicalReportIdParam,
  resolveIdentityForRequest,
  serializePublicDeviceIdentity,
} from '@/lib/api/writeGuard';
import { enforceVerifiedSubmission } from '@/lib/api/verifySessionGate';
import { syncReportsFeedToR2 } from '@/lib/feedSync';
import { recordAbuseRejectionSignal } from '@/lib/spikeProtection';

export const dynamic = 'force-dynamic';

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ip = getClientIp(req);
    const rateLimited = enforceWriteRateLimit(
      `reports-verify:${ip}`,
      API_RATE_LIMITS.VERIFY_REPORT.max,
      API_RATE_LIMITS.VERIFY_REPORT.windowMs
    );
    if (rateLimited) return rateLimited;

    const { id: rawId } = await context.params;
    const idCheck = resolveCanonicalReportIdParam(rawId);
    if (!idCheck.ok) return idCheck.response;
    const id = idCheck.id;

    const parsed = await parseWriteBody({
      req,
      maxBytes: API_BODY_LIMITS.VERIFY_BYTES,
      ip,
      verifyTurnstile: 'optional',
    });
    if (!parsed.ok) return parsed.response;

    // Un-confirming ("No, I haven't") only removes a confirmation, so it stays ungated.
    if (parsed.data.verified !== false) {
      const verifyBlock = enforceVerifiedSubmission({
        req,
        body: parsed.data,
        turnstileVerified: parsed.turnstileVerified,
      });
      if (verifyBlock) return verifyBlock;
    }

    const schemaCheck = VerifyReportRequestSchema.safeParse(parsed.data);
    if (!schemaCheck.success) {
      return zodErrorTo422Response(schemaCheck.error, 'username');
    }

    const validated = schemaCheck.data;
    if (validated.registeredUsername) {
      const usernameGate = moderateText({
        field: 'username',
        value: validated.registeredUsername,
      });
      if (!usernameGate.ok) {
        return buildModeration422Response(usernameGate);
      }
    }

    const candidateUsername =
      typeof validated.registeredUsername === 'string'
        ? validated.registeredUsername
        : null;

    const identityRes = await resolveIdentityForRequest({
      req,
      ip,
      clientId: parsed.data.clientId,
      candidateUsername,
    });
    if (!identityRes.ok) return identityRes.response;

    const verified =
      typeof validated.verified === 'boolean' ? validated.verified : undefined;

    if (verified !== false) {
      const burstCheck = checkReportIpDeviceBurst(
        ip,
        id,
        identityRes.identity.deviceId,
        API_RATE_LIMITS.PER_REPORT_BURST.max
      );
      if (!burstCheck.allowed) {
        recordAbuseRejectionSignal();
        return NextResponse.json(
          {
            error:
              'Too many confirmations from this network for this report. Please try again later.',
          },
          {
            status: 429,
            headers: {
              'Retry-After': String(API_RATE_LIMITS.PER_REPORT_BURST.retryAfterSeconds),
            },
          }
        );
      }

      if (!identityRes.identity.username) {
        return buildModeration422Response({
          ok: false,
          field: 'username',
          code: 'TOO_SHORT',
          message: 'A username or alias (at least 2 characters) is required before confirming.',
        });
      }
    }

    const updated = await toggleServerVerification({
      reportId: id,
      clientId: identityRes.identity.deviceId,
      verified,
    });

    if (!updated) {
      return NextResponse.json({ error: 'Report not found.' }, { status: 404 });
    }

    void syncReportsFeedToR2();

    const res = NextResponse.json({
      report: updated,
      deviceIdentity: serializePublicDeviceIdentity(identityRes.identity),
    });

    attachResolvedDeviceCookie(res, identityRes.identity);
    return res;
  } catch (error) {
    console.error('POST /api/reports/[id]/verify error:', error);
    const status = error instanceof PersistenceConfigError ? error.status : 500;
    return NextResponse.json(
      {
        error:
          error instanceof PersistenceConfigError
            ? error.message
            : 'Failed to update verification state.',
      },
      { status }
    );
  }
}
