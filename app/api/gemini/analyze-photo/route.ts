import { createHash } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { resolveColo, resolveTraceId, traceSuffix, withTrace } from '@/lib/api/trace';
import { enforceVerifySession, resolveVerifySessionDeviceId } from '@/lib/api/verifySessionGate';
import { API_BODY_LIMITS, IMAGE_ANALYSIS_MAX_PX, PHOTO_CHECK_LIMIT_MESSAGE } from '@/lib/constants';
import { isMediaKeyReferencedActive } from '@/lib/csam/archiveMedia';
import { isCloudflareCsamScanEnabled } from '@/lib/csam/config';
import {
  buildCsamBlockedResponse,
  enforceCloudflareCsamRouteProbe,
} from '@/lib/csam/routeProbeGate';
import { executeCsam451Takedown } from '@/lib/csam/takedown';
import { createPhotoClearanceToken, verifyDraftDeleteToken } from '@/lib/csam/tokens';
import {
  getCachedAnalyzePhotoResult,
  setCachedAnalyzePhotoResult,
} from '@/lib/moderation/image/analyzePhotoVision';
import { resolveVisionProvider } from '@/lib/moderation/image/visionProvider';
import {
  hasLocalCsamHashBlocklist,
  isLocalCsamHashMatch,
  parseDataUrlParts,
} from '@/lib/moderation/image/serverImageModeration';
import { frameExceedsPixelCap } from '@/lib/moderation/image/frameDimensions';
import { AnalyzePhotoRequestSchema } from '@/lib/moderation/schemas';
import {
  completePhotoCheck,
  releasePhotoCheck,
  reservePhotoCheck,
} from '@/lib/photoCheckBudget';
import { buildModeration422Response } from '@/lib/moderation/serverResponse';
import { deleteR2Object, getR2Object } from '@/lib/r2Storage';
import { checkRateLimit, getClientIp, hashClientIp, readJsonBodyWithLimit } from '@/lib/serverSecurity';
import { getEffectiveRateLimitMax, recordAbuseRejectionSignal } from '@/lib/spikeProtection';
import { getCachedThrottleStage, getSystemStatus } from '@/lib/systemConfig';
import { describeUpstreamError } from '@/lib/upstreamRetry';

export const dynamic = 'force-dynamic';

const MAX_ANALYZE_BODY_BYTES = API_BODY_LIMITS.ANALYZE_PHOTO_BYTES;

async function cleanupRejectedR2Draft(r2Key?: string, draftDeleteToken?: string) {
  if (!r2Key || !draftDeleteToken) return;
  if (!verifyDraftDeleteToken(draftDeleteToken, r2Key)) return;
  const active = await isMediaKeyReferencedActive(r2Key).catch(() => true);
  if (!active) {
    await deleteR2Object(r2Key).catch(() => {});
  }
}

/**
 * The one entry point: resolves the trace id before anything can fail, then echoes it on every
 * response (success and every failure branch alike). That header is what lets the browser print
 * the id the Worker logged for the same request — including when the body is a generic error.
 */
export async function POST(req: NextRequest) {
  const traceId = resolveTraceId(req.headers);
  return withTrace(await handleAnalyzePhoto(req, traceId), traceId);
}

async function handleAnalyzePhoto(req: NextRequest, traceId: string) {
  try {
    const ip = getClientIp(req);
    const effectiveMax = getEffectiveRateLimitMax(12, getCachedThrottleStage());
    const limit = checkRateLimit(`gemini-analyze:${ip}`, effectiveMax, 60_000);
    if (!limit.allowed) {
      recordAbuseRejectionSignal();
      return NextResponse.json(
        {
          ok: false,
          skipped: true,
          retryable: true,
          retryReason: 'rate_limit',
          retryAfterMs: limit.retryAfterSeconds * 1000,
          error: 'Photo analysis rate limit reached.',
          diagnostic: 'analyze-photo HTTP 429 (rate limited)',
        },
        { status: 429, headers: { 'Retry-After': String(limit.retryAfterSeconds) } }
      );
    }

    const parsedBody = await readJsonBodyWithLimit(req, MAX_ANALYZE_BODY_BYTES);
    if (!parsedBody.ok) {
      return NextResponse.json(
        {
          ok: false,
          retryable: true,
          error: parsedBody.error,
          diagnostic: `analyze-photo HTTP ${parsedBody.status} (body limit ${Math.round(
            MAX_ANALYZE_BODY_BYTES / 1024
          )} KB)`,
        },
        { status: parsedBody.status }
      );
    }

    const verifyBlock = enforceVerifySession({ req, body: parsedBody.data });
    if (verifyBlock) return verifyBlock;

    // The identity the photo-check budget is keyed on: the session payload's device when it
    // verified, the signed header otherwise (Turnstile unconfigured). Both are absent in tests,
    // where the budget stays un-metered and the per-IP limiter is the bound.
    const deviceId = resolveVerifySessionDeviceId(req, parsedBody.data);

    const reqCheck = AnalyzePhotoRequestSchema.safeParse(parsedBody.data);
    if (!reqCheck.success) {
      // Name the rejected field: a bare "HTTP 400" sent one investigation to the upstream vision
      // ladder, which this request had not reached yet. Field path only — never the payload.
      const rejectedField = reqCheck.error.issues[0]?.path.join('.') || 'request';
      const rejectedReason = reqCheck.error.issues[0]?.message || 'Invalid photo analysis request.';
      return NextResponse.json(
        {
          ok: false,
          retryable: false,
          error: rejectedReason,
          diagnostic: `analyze-photo HTTP 400 (invalid ${rejectedField})`,
        },
        { status: 400 }
      );
    }

    const { imageDataUrl, r2Key, csamProbeToken, draftDeleteToken, redaction } = reqCheck.data;
    const ipHash = await hashClientIp(ip);

    // Stage 2 gate: when Cloudflare CSAM scanning is active, verify or run 451 probe BEFORE Gemini
    if (isCloudflareCsamScanEnabled()) {
      if (!r2Key) {
        // With CSAM enabled R2 must be configured, so a missing key means the upload
        // never reached storage. Treat it as retryable rather than rejecting the photo.
        return NextResponse.json(
          {
            ok: false,
            retryable: true,
            retryReason: 'upstream',
            error: 'Photo security verification could not start. Please try again in a moment.',
            field: 'photo',
            code: 'VALIDATION_ERROR',
            message:
              'Photo security verification could not start. Please try again in a moment.',
          },
          { status: 422 }
        );
      }
      // Canonical gate: verifies the clearance token, runs the 451 probe once and returns the
      // shared terminal body. Inlined here previously, which let this route's response drift from
      // the one every write route serves.
      const probeBlock = await enforceCloudflareCsamRouteProbe({
        key: r2Key,
        probeToken: csamProbeToken,
        ipHash,
        userAgent: req.headers.get('user-agent'),
      });
      if (probeBlock) return probeBlock;
    }

    const parsedImage = imageDataUrl ? parseDataUrlParts(imageDataUrl) : null;
    // The vision call only ever sees the bounded analysis frame. The stored R2 artifact is
    // fetched solely for the local CSAM hash check (a downscaled re-encode can never match a
    // known-image hash) and is never promoted to the analysis image: the stored photo is up
    // to 1200 px, which leaves the 384 px flat-token band and bills 4-40x per photo.
    let artifactBytes: Buffer | null = null;
    if (r2Key && hasLocalCsamHashBlocklist()) {
      const r2Res = await getR2Object(r2Key).catch(() => null);
      if (r2Res && r2Res.ok) {
        const bytes = Buffer.from(await r2Res.arrayBuffer());
        if (bytes.byteLength > 0) artifactBytes = bytes;
      }
    }

    if (!imageDataUrl) {
      // No bounded frame: fail open and retryable so the photo, its preview, and the R2 draft
      // survive for "Check photo again" instead of paying for a full-size analysis.
      return NextResponse.json({
        ok: false,
        skipped: true,
        retryable: true,
        retryReason: 'upstream',
        diagnostic: 'analyze-photo skipped: no bounded analysis frame supplied',
      });
    }

    if (!parsedImage) {
      return NextResponse.json(
        {
          ok: false,
          retryable: false,
          error: 'Unsupported image format for analysis.',
          diagnostic: 'analyze-photo HTTP 400 (unsupported data URL)',
        },
        { status: 400 }
      );
    }

    const hashCandidate = artifactBytes ?? parsedImage.bytes;
    if (isLocalCsamHashMatch(hashCandidate)) {
      await executeCsam451Takedown({
        triggerSource: 'local_hash_blocklist',
        r2PublicKey: r2Key || null,
        rawBytes: hashCandidate,
        mimeType: parsedImage.mimeType,
        ipHash,
        networkMetadata: { userAgent: req.headers.get('user-agent') || undefined },
      }).catch(() => {});
      return buildCsamBlockedResponse();
    }

    // Boundary-level enforcement of the 384 px cap the compressor guarantees on the client.
    // Kept after the local CSAM hash check so blocklist matching always runs first.
    // Header-only read: no decode, no subrequest, and an unreadable header fails open.
    if (frameExceedsPixelCap(parsedImage.bytes, parsedImage.mimeType, IMAGE_ANALYSIS_MAX_PX)) {
      return NextResponse.json(
        {
          ok: false,
          skipped: true,
          retryable: false,
          error: 'The photo analysis frame is larger than the allowed size.',
          diagnostic: `analyze-photo HTTP 400 (frame exceeds ${IMAGE_ANALYSIS_MAX_PX} px)`,
        },
        { status: 400 }
      );
    }

    // Bind the clearance token to the raw image bytes: that is exactly what the submit-time
    // gate recomputes in `moderateServerImage`. Hashing the base64 string here would make the
    // token's `imageSha256` branch unreachable and force a second AI check on every submit
    // whenever R2 is not configured (the `r2Key` branch is the only one that would match).
    const imageHash = createHash('sha256').update(parsedImage.bytes).digest('hex').toLowerCase();
    const visionProvider = resolveVisionProvider();
    // Provider-scoped cache key so switching IMAGE_VISION_PROVIDER never serves a verdict
    // produced by a different provider during A/B comparison.
    const analysisCacheKey = `${imageHash}:${visionProvider.id}`;
    // One response shape for every path that already has a verdict (isolate cache, the device's
    // stored result, a fresh provider answer), so a clearance token is minted in exactly one
    // place and the three cannot drift.
    const respondWithAnalysis = (
      result: {
        category: string;
        description: string;
        visualEnvironment?: string;
        visualContextEvidence?: string;
      },
      opts: { cached: boolean }
    ) =>
      NextResponse.json({
        ok: true,
        category: result.category,
        description: result.description,
        visualEnvironment: result.visualEnvironment,
        ...(result.visualContextEvidence
          ? { visualContextEvidence: result.visualContextEvidence }
          : {}),
        photoClearanceToken: createPhotoClearanceToken({
          imageSha256: imageHash,
          r2Key,
          redaction: redaction?.status,
        }),
        provider: visionProvider.id,
        ...(opts.cached ? { cached: true } : {}),
      });

    const cached = getCachedAnalyzePhotoResult(analysisCacheKey);
    if (cached) {
      return respondWithAnalysis(cached, { cached: true });
    }

    try {
      const status = await getSystemStatus();
      if (!status.canSubmit || status.throttleStage === 'elevated') {
        return NextResponse.json({
          ok: false,
          skipped: true,
          retryable: true,
          retryReason: 'throttle',
          diagnostic: 'analyze-photo skipped: system throttled',
        });
      }
    } catch {
      // Fail open if status check errors
    }

    // Photo-check budget (`lib/photoCheckBudget.ts`): the only gate between a picked photo and
    // the paid call. A photo this device already checked is answered from its stored result, so
    // re-picking it (or recovering from a session reload) costs nothing; a device that keeps
    // validating photos it never posts is answered without a provider call until it settles one
    // through a real submission or the window rolls. Never mints a row for a rejected or
    // unavailable check: those release the reservation below.
    const reservation = await reservePhotoCheck({
      deviceId: deviceId || '',
      imageSha256: imageHash,
      traceId,
    });
    if (reservation.decision === 'reuse') {
      setCachedAnalyzePhotoResult(analysisCacheKey, {
        ...reservation.result,
        visualContextEvidence: reservation.result.visualContextEvidence || '',
      });
      return respondWithAnalysis(reservation.result, { cached: true });
    }
    if (reservation.decision === 'blocked') {
      return NextResponse.json(
        {
          ok: false,
          skipped: true,
          retryable: true,
          retryReason: 'check_limit',
          retryAfterMs: reservation.retryAfterMs,
          error: PHOTO_CHECK_LIMIT_MESSAGE,
          diagnostic: `analyze-photo 429 (photo-check budget: ${reservation.outstanding} outstanding)`,
        },
        {
          status: 429,
          headers: { 'Retry-After': String(Math.ceil(reservation.retryAfterMs / 1000)) },
        }
      );
    }

    const vision = await visionProvider.analyze({
      mimeType: parsedImage.mimeType,
      base64: parsedImage.base64,
      bytes: parsedImage.bytes,
      // A closed modal / new photo aborts the in-flight generation instead of billing a
      // response nobody will read.
      callerSignal: req.signal,
      // Joined onto every `[vision]` ledger line for this request, so the browser's failure
      // line and the Worker log can be matched without a console on either side.
      traceId,
      // The edge that served this request, so a slow attempt can be localised to a colo.
      colo: resolveColo(req.headers),
    });

    if (vision.status === 'skipped') {
      // No answer was produced, so nothing was consumed: release the reservation instead of
      // leaving an outstanding row behind (the same photo can be retried for free).
      await releasePhotoCheck({ deviceId: deviceId || '', imageSha256: imageHash });
      return NextResponse.json({
        ok: false,
        skipped: true,
        retryable: vision.retryable ?? true,
        // A provider-side 429 carries `rate_limit`: the photo can be re-checked, but not by
        // retrying now, so the client must not spend its automatic second pass on it.
        retryReason: vision.retryReason ?? 'upstream',
        diagnostic: vision.diagnostic,
        // The upstream's own error text, for the browser console only: the manifest keeps the
        // terse `diagnostic` grammar, but a production check has to be diagnosable from the
        // tab it ran in (the response body is already client-visible either way).
        ...(vision.detail ? { detail: vision.detail } : {}),
        provider: visionProvider.id,
      });
    }

    if (vision.status === 'rejected') {
      // The provider answered (that call was paid), but a rejected photo is not an abandoned
      // validated one: it must not count against the device's window.
      await releasePhotoCheck({ deviceId: deviceId || '', imageSha256: imageHash });
      await cleanupRejectedR2Draft(r2Key, draftDeleteToken);
      return buildModeration422Response(vision.rejection);
    }

    setCachedAnalyzePhotoResult(analysisCacheKey, {
      category: vision.category,
      description: vision.description,
      visualEnvironment: vision.visualEnvironment,
      visualContextEvidence: vision.visualContextEvidence,
    });

    // The paid answer is the device's now: stored on the row it counts against until a
    // submission settles it (the refund), and reusable without another provider call.
    await completePhotoCheck({
      deviceId: deviceId || '',
      imageSha256: imageHash,
      result: {
        category: vision.category,
        description: vision.description,
        visualEnvironment: vision.visualEnvironment,
        ...(vision.visualContextEvidence
          ? { visualContextEvidence: vision.visualContextEvidence }
          : {}),
      },
    });

    return respondWithAnalysis(vision, { cached: false });
  } catch (err) {
    console.warn(`Photo analysis failed open${traceSuffix(traceId)}:`, err);
    return NextResponse.json({
      ok: false,
      skipped: true,
      retryable: true,
      retryReason: 'upstream',
      diagnostic: `analyze-photo route error: ${describeUpstreamError(err)}`,
    });
  }
}
