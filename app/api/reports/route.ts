import { NextRequest, NextResponse } from 'next/server';
import {
  getServerDatabaseSnapshot,
  insertServerReport,
  PersistenceConfigError,
} from '@/lib/db/serverStore';
import { extractR2MediaKey } from '@/lib/assetUrl';
import { enforceCloudflareCsamRouteProbe } from '@/lib/csam/routeProbeGate';
import { verifyDraftDeleteToken } from '@/lib/csam/tokens';
import { cleanupRejectedDraftIfOwned, estimateDataUrlBytes } from '@/lib/api/rejectedDraftCleanup';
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
import { API_BODY_LIMITS, API_RATE_LIMITS } from '@/lib/constants';
import {
  attachResolvedDeviceCookie,
  enforceWriteRateLimit,
  parseWriteBody,
  resolveIdentityForRequest,
  serializePublicDeviceIdentity,
} from '@/lib/api/writeGuard';
import { enforceVerifiedSubmission } from '@/lib/api/verifySessionGate';
import { reverseGeocodeOnServer } from '@/lib/serverGeocoding';
import { mergeLocationLayers } from '@/lib/geo/adminBoundary';
import { PH_REGIONS } from '@/lib/phLocations';
import { deleteR2Object } from '@/lib/r2Storage';
import { enforceSubmissionQuotaAndIp, recordIpSubmission } from '@/lib/systemConfig';
import { syncReportsFeedToR2 } from '@/lib/feedSync';

export const dynamic = 'force-dynamic';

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
      verifyTurnstile: 'optional',
    });
    if (!parsed.ok) return parsed.response;

    const verifyBlock = enforceVerifiedSubmission({
      req,
      body: parsed.data,
      turnstileVerified: parsed.turnstileVerified,
    });
    if (verifyBlock) return verifyBlock;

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

    const resolvedR2Key = validated.r2Key || extractR2MediaKey(validatedImage) || undefined;
    const probeBlock = await enforceCloudflareCsamRouteProbe({
      key: resolvedR2Key,
      probeToken: validated.csamProbeToken,
      ipHash: quota.ipHash,
      uploaderDeviceId: identityRes.identity.deviceId,
      uploaderAlias: identityRes.identity.username,
      userAgent: req.headers.get('user-agent'),
    });
    if (probeBlock) return probeBlock;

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
    // Precedence lives in exactly one place (`lib/geo/adminBoundary.ts`): the address the pin
    // resolved (PSGC polygons, or a citizen's own correction) beats an OpenStreetMap tag, which
    // beats nothing. The route used to hand every field to Nominatim whenever it answered, so a
    // correct barangay could be overwritten by an OSM district name ("Cubao", "Tondo").
    //
    // The client does the polygon work: 42,049 barangay polygons cannot be tested inside a
    // Workers Free 10 ms CPU budget, and this request already waited on one Nominatim call.
    const merged = mergeLocationLayers({ citizen: validated.location, osm: geocoded });
    const resolvedRegionLabel =
      merged.region ||
      PH_REGIONS.find((region) => region.id === merged.regionId)?.shortName ||
      validated.location.region ||
      '';
    const enrichedLocation = {
      ...validated.location,
      street: merged.street || '',
      barangay: merged.barangay,
      city: merged.city || '',
      province: merged.province || '',
      regionId: merged.regionId || '',
      region: resolvedRegionLabel,
      landmark: merged.landmark || undefined,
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
    // Rebuild + purge the public feed *inside* this request. A fire-and-forget task can be
    // dropped when the Worker returns, which left `/cdn/reports.json` (the document every
    // client merges on load) serving a pre-write snapshot for hours.
    await syncReportsFeedToR2({ origin: req.nextUrl.origin });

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
