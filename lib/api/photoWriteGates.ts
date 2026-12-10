import type { NextResponse } from 'next/server';
import { extractR2MediaKey } from '@/lib/assetUrl';
import { cleanupRejectedDraftIfOwned } from '@/lib/api/rejectedDraftCleanup';
import { enforceCloudflareCsamRouteProbe } from '@/lib/csam/routeProbeGate';
import { moderateServerImage } from '@/lib/moderation/image/serverImageModeration';
import { buildModeration422Response } from '@/lib/moderation/serverResponse';

/** The photo half of a validated write body: exactly the fields these gates consume. */
export interface PhotoWritePayload {
  r2Key?: string;
  moderationImageDataUrl?: string;
  csamProbeToken?: string;
  photoClearanceToken?: string;
  draftDeleteToken?: string;
}

/**
 * The photo checks a report or fix write must pass, in the one order that is correct:
 *
 * 1. the Cloudflare 451 probe, so a blocked media key never reaches the paid vision call;
 * 2. the combined vision gate (safety, relevance, category, description);
 * 3. draft cleanup, but only for a retryable rejection — a terminal one keeps nothing worth
 *    deleting and must not spend a storage round-trip on the way out.
 *
 * Shared by `POST /api/reports` and `POST /api/reports/[id]/fix` so the ordering and the draft
 * cleanup rule cannot drift between the two write paths. Returns the response to short-circuit on,
 * or `null` when the write may continue.
 */
export async function enforcePhotoWriteGates(params: {
  /** The bytes the citizen is submitting (the compressed display photo, not the analysis frame). */
  imageDataUrl: string;
  photo: PhotoWritePayload;
  ipHash?: string | null;
  uploaderDeviceId?: string | null;
  uploaderAlias?: string | null;
  userAgent?: string | null;
}): Promise<NextResponse | null> {
  const resolvedR2Key = params.photo.r2Key || extractR2MediaKey(params.imageDataUrl) || undefined;

  const probeBlock = await enforceCloudflareCsamRouteProbe({
    key: resolvedR2Key,
    probeToken: params.photo.csamProbeToken,
    ipHash: params.ipHash,
    uploaderDeviceId: params.uploaderDeviceId,
    uploaderAlias: params.uploaderAlias,
    userAgent: params.userAgent,
  });
  if (probeBlock) return probeBlock;

  const imageGate = await moderateServerImage({
    imageDataUrl: params.imageDataUrl,
    moderationImageDataUrl: params.photo.moderationImageDataUrl,
    r2Key: resolvedR2Key,
    photoClearanceToken: params.photo.photoClearanceToken,
    ipHash: params.ipHash,
    uploaderDeviceId: params.uploaderDeviceId,
    uploaderAlias: params.uploaderAlias,
  });
  if (imageGate.ok) return null;

  if (!imageGate.terminal) {
    await cleanupRejectedDraftIfOwned(resolvedR2Key, params.photo.draftDeleteToken);
  }
  return buildModeration422Response(imageGate);
}
