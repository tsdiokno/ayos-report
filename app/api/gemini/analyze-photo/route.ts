import { createHash } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { enforceVerifySession } from '@/lib/api/verifySessionGate';
import {
  TERMINAL_BLOCK_FALLBACK_MESSAGE,
  API_BODY_LIMITS,
  IMAGE_ANALYSIS_MAX_PX,
} from '@/lib/constants';
import { isMediaKeyReferencedActive } from '@/lib/csam/archiveMedia';
import { isCloudflareCsamScanEnabled } from '@/lib/csam/config';
import { probeCloudflareCacheFor451 } from '@/lib/csam/probe';
import { executeCsam451Takedown } from '@/lib/csam/takedown';
import {
  createPhotoClearanceToken,
  verifyCsamProbeClearanceToken,
  verifyDraftDeleteToken,
} from '@/lib/csam/tokens';
import {
  getCachedAnalyzePhotoResult,
  setCachedAnalyzePhotoResult,
} from '@/lib/moderation/image/analyzePhotoVision';
import { resolveVisionProvider } from '@/lib/moderation/image/visionProvider';
import {
  hasLocalCsamHashBlocklist,
  isLocalCsamHashMatch,
} from '@/lib/moderation/image/serverImageModeration';
import { frameExceedsPixelCap } from '@/lib/moderation/image/frameDimensions';
import { AnalyzePhotoRequestSchema } from '@/lib/moderation/schemas';
import { buildModeration422Response } from '@/lib/moderation/serverResponse';
import { deleteR2Object, getR2Object } from '@/lib/r2Storage';
import { checkRateLimit, getClientIp, hashClientIp, readJsonBodyWithLimit } from '@/lib/serverSecurity';
import { getEffectiveRateLimitMax, recordAbuseRejectionSignal } from '@/lib/spikeProtection';
import { getCachedThrottleStage, getSystemStatus } from '@/lib/systemConfig';
import { describeUpstreamError } from '@/lib/upstreamRetry';

export const dynamic = 'force-dynamic';

const MAX_ANALYZE_BODY_BYTES = API_BODY_LIMITS.ANALYZE_PHOTO_BYTES;

function parseDataUrlParts(dataUrl: string): { mimeType: string; base64: string; bytes: Buffer } | null {
  const match = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/i.exec(
    dataUrl.trim()
  );
  if (!match) return null;
  const mimeType = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
  const base64 = match[2].replace(/\s+/g, '');
  if (!base64) return null;
  return { mimeType, base64, bytes: Buffer.from(base64, 'base64') };
}

async function cleanupRejectedR2Draft(r2Key?: string, draftDeleteToken?: string) {
  if (!r2Key || !draftDeleteToken) return;
  if (!verifyDraftDeleteToken(draftDeleteToken, r2Key)) return;
  const active = await isMediaKeyReferencedActive(r2Key).catch(() => true);
  if (!active) {
    await deleteR2Object(r2Key).catch(() => {});
  }
}

export async function POST(req: NextRequest) {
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
      const probeCleared = Boolean(
        csamProbeToken && verifyCsamProbeClearanceToken(csamProbeToken, r2Key)
      );
      if (!probeCleared) {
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
            { status: 451, headers: { 'Cache-Control': 'no-store, max-age=0' } }
          );
        }
      }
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
    const cached = getCachedAnalyzePhotoResult(analysisCacheKey);
    if (cached) {
      const photoClearanceToken = createPhotoClearanceToken({
        imageSha256: imageHash,
        r2Key,
        redaction: redaction?.status,
      });
      return NextResponse.json({
        ok: true,
        category: cached.category,
        description: cached.description,
        visualEnvironment: cached.visualEnvironment,
        ...(cached.visualContextEvidence
          ? { visualContextEvidence: cached.visualContextEvidence }
          : {}),
        photoClearanceToken,
        provider: visionProvider.id,
        cached: true,
      });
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

    const vision = await visionProvider.analyze({
      mimeType: parsedImage.mimeType,
      base64: parsedImage.base64,
      bytes: parsedImage.bytes,
      // A closed modal / new photo aborts the in-flight generation instead of billing a
      // response nobody will read.
      callerSignal: req.signal,
    });

    if (vision.status === 'skipped') {
      return NextResponse.json({
        ok: false,
        skipped: true,
        retryable: vision.retryable ?? true,
        retryReason: 'upstream',
        diagnostic: vision.diagnostic,
        provider: visionProvider.id,
      });
    }

    if (vision.status === 'rejected') {
      await cleanupRejectedR2Draft(r2Key, draftDeleteToken);
      return buildModeration422Response(vision.rejection);
    }

    setCachedAnalyzePhotoResult(analysisCacheKey, {
      category: vision.category,
      description: vision.description,
      visualEnvironment: vision.visualEnvironment,
      visualContextEvidence: vision.visualContextEvidence,
    });

    const photoClearanceToken = createPhotoClearanceToken({
      imageSha256: imageHash,
      r2Key,
      redaction: redaction?.status,
    });
    return NextResponse.json({
      ok: true,
      category: vision.category,
      description: vision.description,
      visualEnvironment: vision.visualEnvironment,
      ...(vision.visualContextEvidence
        ? { visualContextEvidence: vision.visualContextEvidence }
        : {}),
      photoClearanceToken,
      provider: visionProvider.id,
    });
  } catch (err) {
    console.warn('Photo analysis failed open:', err);
    return NextResponse.json({
      ok: false,
      skipped: true,
      retryable: true,
      retryReason: 'upstream',
      diagnostic: `analyze-photo route error: ${describeUpstreamError(err)}`,
    });
  }
}
