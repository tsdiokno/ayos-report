import { NextResponse } from 'next/server';
import { TERMINAL_BLOCK_FALLBACK_MESSAGE } from '../constants';
import { isCloudflareCsamScanEnabled } from './config';
import { probeCloudflareCacheFor451 } from './probe';
import { verifyCsamProbeClearanceToken } from './tokens';

/**
 * Route-level gate for the Cloudflare cache 451 probe. Returns a terminal 451 response when the
 * probe blocks the media key, or `null` when the request may continue. The probe itself is unchanged.
 */
export async function enforceCloudflareCsamRouteProbe(params: {
  key: string | undefined;
  probeToken?: string | null;
  ipHash?: string | null;
  uploaderDeviceId?: string | null;
  uploaderAlias?: string | null;
  userAgent?: string | null;
}): Promise<NextResponse | null> {
  if (!isCloudflareCsamScanEnabled() || !params.key) return null;

  const probeCleared = Boolean(
    params.probeToken && verifyCsamProbeClearanceToken(params.probeToken, params.key)
  );
  if (probeCleared) return null;

  const probeRes = await probeCloudflareCacheFor451({
    key: params.key,
    ipHash: params.ipHash,
    uploaderDeviceId: params.uploaderDeviceId,
    uploaderAlias: params.uploaderAlias,
    userAgent: params.userAgent,
  });
  if (!probeRes.blocked) return null;

  return buildCsamBlockedResponse();
}

/**
 * The one terminal 451 body returned whenever CSAM enforcement blocks a photo. Shared by the probe
 * gate and by the callers that must read the probe result themselves (the clearance-token minting
 * route, and the local hash-blocklist branch of the analyze route), so the response a citizen sees
 * cannot drift between the paths that produce it.
 */
export function buildCsamBlockedResponse(): NextResponse {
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
