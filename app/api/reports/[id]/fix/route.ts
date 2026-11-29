import { NextRequest, NextResponse } from 'next/server';
import { extractR2MediaKey } from '@/lib/assetUrl';
import { isMediaKeyReferencedActive } from '@/lib/csam/archiveMedia';
import { isCloudflareCsamScanEnabled } from '@/lib/csam/config';
import { probeCloudflareCacheFor451 } from '@/lib/csam/probe';
import { verifyCsamProbeClearanceToken, verifyDraftDeleteToken } from '@/lib/csam/tokens';
import { PersistenceConfigError, recordServerFix } from '@/lib/db/serverStore';
import { deleteR2Object } from '@/lib/r2Storage';
import { isValidSafeId, validateSafeUploadedImage } from '@/lib/security';
import { checkReportIpDeviceBurst } from '@/lib/serverDeviceAuth';
import { getClientIp } from '@/lib/serverSecurity';
import { FixReportRequestSchema } from '@/lib/moderation/schemas';
import { moderateText } from '@/lib/moderation/text';
import { moderateServerImage } from '@/lib/moderation/image/serverImageModeration';
import {
  buildModeration422Response,
  zodErrorTo422Response,
} from '@/lib/moderation/serverResponse';
import { API_BODY_LIMITS, API_RATE_LIMITS, TERMINAL_BLOCK_FALLBACK_MESSAGE } from '@/lib/constants';
import {
  attachResolvedDeviceCookie,
  enforceWriteRateLimit,
  parseWriteBody,
  resolveCanonicalReportIdParam,
  resolveIdentityForRequest,
  serializePublicDeviceIdentity,
} from '@/lib/api/writeGuard';
import { enforceSubmissionQuotaAndIp, invalidateSystemStatusCache } from '@/lib/systemConfig';
import { recordAbuseRejectionSignal } from '@/lib/spikeProtection';
import { syncReportsFeedToR2 } from '@/lib/feedSync';

export const dynamic = 'force-dynamic';

function estimateDataUrlBytes(url?: string): number {
  if (!url || !url.startsWith('data:')) return 0;
  const commaIdx = url.indexOf(',');
  if (commaIdx === -1) return 0;
  return Math.floor(((url.length - commaIdx - 1) * 3) / 4);
}

async function cleanupRejectedDraftIfOwned(r2Key?: string, draftDeleteToken?: string) {
  if (!r2Key || !draftDeleteToken) return;
  if (!verifyDraftDeleteToken(draftDeleteToken, r2Key)) return;
  const active = await isMediaKeyReferencedActive(r2Key).catch(() => true);
  if (!active) await deleteR2Object(r2Key).catch(() => {});
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ip = getClientIp(req);
    const rateLimited = enforceWriteRateLimit(
      `reports-fix:${ip}`,
      API_RATE_LIMITS.FIX_REPORT.max,
      API_RATE_LIMITS.FIX_REPORT.windowMs
    );
    if (rateLimited) return rateLimited;

    const { id: rawId } = await context.params;
    const idCheck = resolveCanonicalReportIdParam(rawId);
    if (!idCheck.ok) return idCheck.response;
    const id = idCheck.id;

    const parsed = await parseWriteBody({
      req,
      maxBytes: API_BODY_LIMITS.FIX_BYTES,
      ip,
      verifyTurnstile: true,
    });
    if (!parsed.ok) return parsed.response;

    const body = parsed.data;
    const schemaCheck = FixReportRequestSchema.safeParse(body);
    if (!schemaCheck.success) {
      return zodErrorTo422Response(schemaCheck.error, 'comment');
    }

    const validated = schemaCheck.data;

    if (validated.notes) {
      const notesGate = moderateText({ field: 'comment', value: validated.notes });
      if (!notesGate.ok) {
        return buildModeration422Response(notesGate);
      }
    }

    const incomingUsername =
      validated.registeredUsername || validated.contributorAlias || undefined;
    if (incomingUsername) {
      const usernameGate = moderateText({ field: 'username', value: incomingUsername });
      if (!usernameGate.ok) {
        return buildModeration422Response(usernameGate);
      }
    }

    const hasPhoto = Boolean(validated.hasPhoto);
    const photoDataUrl =
      typeof validated.photoDataUrl === 'string' ? validated.photoDataUrl : undefined;
    const incomingBytes = hasPhoto
      ? validated.imageBytes ?? estimateDataUrlBytes(photoDataUrl)
      : 0;

    const quota = await enforceSubmissionQuotaAndIp({
      ip,
      incomingBytes,
      checkIpLimit: false,
    });
    if (!quota.ok) {
      return NextResponse.json(quota.body, { status: quota.status });
    }

    const contributorAlias =
      typeof validated.contributorAlias === 'string' ? validated.contributorAlias : undefined;
    const candidateUsername =
      typeof validated.registeredUsername === 'string'
        ? validated.registeredUsername
        : contributorAlias || null;

    const identityRes = await resolveIdentityForRequest({
      req,
      ip,
      clientId: body.clientId,
      candidateUsername,
    });
    if (!identityRes.ok) return identityRes.response;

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
            'Too many fix submissions from this network for this report. Please try again later.',
        },
        {
          status: 429,
          headers: {
            'Retry-After': String(API_RATE_LIMITS.PER_REPORT_BURST.retryAfterSeconds),
          },
        }
      );
    }

    if (hasPhoto && !validateSafeUploadedImage(photoDataUrl)) {
      return buildModeration422Response({
        ok: false,
        field: 'photo',
        code: 'VALIDATION_ERROR',
        message: 'Invalid or unsupported proof image format/size.',
      });
    }

    if (!identityRes.identity.username) {
      return buildModeration422Response({
        ok: false,
        field: 'username',
        code: 'TOO_SHORT',
        message: 'A submitter username or alias (at least 2 characters) is required.',
      });
    }

    if (hasPhoto && photoDataUrl) {
      const resolvedR2Key = validated.r2Key || extractR2MediaKey(photoDataUrl) || undefined;
      if (isCloudflareCsamScanEnabled() && resolvedR2Key) {
        const probeCleared = Boolean(
          validated.csamProbeToken &&
            verifyCsamProbeClearanceToken(validated.csamProbeToken, resolvedR2Key)
        );
        if (!probeCleared) {
          const probeRes = await probeCloudflareCacheFor451({
            key: resolvedR2Key,
            ipHash: quota.ipHash,
            uploaderDeviceId: identityRes.identity.deviceId,
            uploaderAlias: identityRes.identity.username,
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
              { status: 451, headers: { 'Cache-Control': 'no-store, max-age=0' } }
            );
          }
        }
      }

      const imageGate = await moderateServerImage({
        imageDataUrl: photoDataUrl,
        moderationImageDataUrl: validated.moderationImageDataUrl,
        clientClipChecked: validated.clientClipChecked,
        r2Key: resolvedR2Key,
        photoClearanceToken: validated.photoClearanceToken,
        requireAiAntiSpam: true,
        ipHash: quota.ipHash,
        uploaderDeviceId: identityRes.identity.deviceId,
        uploaderAlias: identityRes.identity.username,
      });
      if (!imageGate.ok) {
        if (!imageGate.terminal) {
          await cleanupRejectedDraftIfOwned(resolvedR2Key, validated.draftDeleteToken);
        }
        return buildModeration422Response(imageGate);
      }
    }

    const notes = typeof validated.notes === 'string' ? validated.notes : undefined;
    const proofId = isValidSafeId(validated.proofId) ? validated.proofId : undefined;

    const result = await recordServerFix({
      reportId: id,
      clientId: identityRes.identity.deviceId,
      hasPhoto,
      photoDataUrl,
      imageBytes: incomingBytes,
      notes,
      contributorAlias,
      lockedUsername: identityRes.identity.username,
      proofId,
    });

    if (!result) {
      return NextResponse.json({ error: 'Report not found.' }, { status: 404 });
    }

    if (hasPhoto) {
      invalidateSystemStatusCache();
    }
    void syncReportsFeedToR2();

    const res = NextResponse.json({
      ...result,
      deviceIdentity: serializePublicDeviceIdentity(identityRes.identity),
    });

    attachResolvedDeviceCookie(res, identityRes.identity);
    return res;
  } catch (error) {
    console.error('POST /api/reports/[id]/fix error:', error);
    const status = error instanceof PersistenceConfigError ? error.status : 500;
    return NextResponse.json(
      {
        error:
          error instanceof PersistenceConfigError
            ? error.message
            : 'Failed to record fix confirmation.',
      },
      { status }
    );
  }
}
