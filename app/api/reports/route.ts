import { NextRequest, NextResponse } from 'next/server';
import {
  getServerDatabaseSnapshot,
  insertServerReport,
  PersistenceConfigError,
} from '@/lib/db/serverStore';
import { extractR2MediaKey } from '@/lib/assetUrl';
import { isMediaKeyReferencedActive } from '@/lib/csam/archiveMedia';
import { isCloudflareCsamScanEnabled } from '@/lib/csam/config';
import { probeCloudflareCacheFor451 } from '@/lib/csam/probe';
import { verifyCsamProbeClearanceToken, verifyDraftDeleteToken } from '@/lib/csam/tokens';
import { getClientIp } from '@/lib/serverSecurity';
import { sanitizeSafeImageUrl } from '@/lib/security';
import { isWithinPhilippines } from '@/lib/phBounds';
import { CreateReportRequestSchema } from '@/lib/moderation/schemas';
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
  resolveIdentityForRequest,
  serializePublicDeviceIdentity,
} from '@/lib/api/writeGuard';
import { reverseGeocodeOnServer } from '@/lib/serverGeocoding';
import { deleteR2Object } from '@/lib/r2Storage';
import { enforceSubmissionQuotaAndIp, recordIpSubmission } from '@/lib/systemConfig';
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

export async function GET() {
  try {
    const snapshot = await getServerDatabaseSnapshot();
    return NextResponse.json(snapshot, {
      headers: { 'Cache-Control': 'no-store, max-age=0' },
    });
  } catch (error) {
    console.error('GET /api/reports error:', error);
    const status = error instanceof PersistenceConfigError ? error.status : 500;
    return NextResponse.json(
      {
        error:
          error instanceof PersistenceConfigError
            ? error.message
            : 'Failed to load reports database snapshot.',
      },
      { status }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    const rateLimited = enforceWriteRateLimit(
      `reports-create:${ip}`,
      API_RATE_LIMITS.CREATE_REPORT.max,
      API_RATE_LIMITS.CREATE_REPORT.windowMs,
      'Too many report submissions. Please wait before submitting again.'
    );
    if (rateLimited) return rateLimited;

    const parsed = await parseWriteBody({
      req,
      maxBytes: API_BODY_LIMITS.REPORT_BYTES,
      ip,
      verifyTurnstile: true,
    });
    if (!parsed.ok) return parsed.response;

    const schemaCheck = CreateReportRequestSchema.safeParse(parsed.data);
    if (!schemaCheck.success) {
      return zodErrorTo422Response(schemaCheck.error, 'description');
    }

    const validated = schemaCheck.data;
    const userDescription = (validated.description || validated.title || '').trim();
    const descriptionGate = moderateText({ field: 'description', value: userDescription });
    if (!descriptionGate.ok) {
      return buildModeration422Response(descriptionGate);
    }

    const incomingUsername =
      validated.registeredUsername || validated.anonymousAlias || undefined;
    if (incomingUsername) {
      const usernameGate = moderateText({ field: 'username', value: incomingUsername });
      if (!usernameGate.ok) {
        return buildModeration422Response(usernameGate);
      }
    }

    const coords = validated.location.coordinates;
    if (!isWithinPhilippines(coords.lat, coords.lng)) {
      return NextResponse.json(
        { error: 'Reports must be pinned within the Philippines.' },
        { status: 400 }
      );
    }

    const validatedImage = sanitizeSafeImageUrl(validated.imageUrl, '');
    if (!validatedImage) {
      return buildModeration422Response({
        ok: false,
        field: 'photo',
        code: 'VALIDATION_ERROR',
        message: 'Invalid or unsupported report photo format/size.',
      });
    }

    const totalImageBytes = Math.max(
      0,
      validated.imageBytes ??
        (estimateDataUrlBytes(validatedImage) || Math.round((validated.imageSizeKb || 48) * 1024))
    );

    const quota = await enforceSubmissionQuotaAndIp({
      ip,
      incomingBytes: totalImageBytes,
      checkIpLimit: true,
    });
    if (!quota.ok) {
      return NextResponse.json(quota.body, { status: quota.status });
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

    if (!identityRes.identity.username) {
      return buildModeration422Response({
        ok: false,
        field: 'username',
        code: 'TOO_SHORT',
        message: 'A submitter username or alias (at least 2 characters) is required.',
      });
    }

    const resolvedR2Key = validated.r2Key || extractR2MediaKey(validatedImage) || undefined;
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
      imageDataUrl: validatedImage,
      moderationImageDataUrl: validated.moderationImageDataUrl,
      clientClipChecked: validated.clientClipChecked,
      r2Key: resolvedR2Key,
      photoClearanceToken: validated.photoClearanceToken,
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

    const geocoded = await reverseGeocodeOnServer(coords.lat, coords.lng);
    const enrichedLocation = {
      ...validated.location,
      street:
        geocoded.source === 'osm_nominatim' && geocoded.street
          ? geocoded.street
          : validated.location.street || geocoded.street,
      barangay:
        geocoded.source === 'osm_nominatim' && geocoded.barangay
          ? geocoded.barangay
          : validated.location.barangay || geocoded.barangay,
      city:
        geocoded.source === 'osm_nominatim' && geocoded.city
          ? geocoded.city
          : validated.location.city || geocoded.city,
      province:
        geocoded.source === 'osm_nominatim' && geocoded.province
          ? geocoded.province
          : validated.location.province || geocoded.province,
      regionId:
        geocoded.source === 'osm_nominatim' && geocoded.regionId && geocoded.regionId !== 'OUTSIDE_PH'
          ? geocoded.regionId
          : validated.location.regionId ||
            (geocoded.regionId !== 'OUTSIDE_PH' ? geocoded.regionId : undefined),
      landmark: validated.location.landmark || geocoded.landmark,
    };

    const insertPayload = {
      ...parsed.data,
      location: enrichedLocation,
      imageUrl: validatedImage,
      imageBytes: totalImageBytes,
      imageSizeKb: Math.max(1, Math.round(totalImageBytes / 1024)),
    };

    const result = await insertServerReport(insertPayload, {
      deviceId: identityRes.identity.deviceId,
      lockedUsername: identityRes.identity.username,
    });
    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }

    await recordIpSubmission(quota.ipHash);
    void syncReportsFeedToR2();

    const res = NextResponse.json(
      {
        schemaVersion: result.report.schemaVersion,
        report: result.report,
        deviceIdentity: serializePublicDeviceIdentity(identityRes.identity),
      },
      { status: 201 }
    );

    attachResolvedDeviceCookie(res, identityRes.identity);
    return res;
  } catch (error) {
    console.error('POST /api/reports error:', error);
    const status = error instanceof PersistenceConfigError ? error.status : 500;
    return NextResponse.json(
      {
        error:
          error instanceof PersistenceConfigError
            ? error.message
            : 'Failed to save report.',
      },
      { status }
    );
  }
}
