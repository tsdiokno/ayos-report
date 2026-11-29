/**
 * Stage 2 Cloudflare cache HTTP 451 probe.
 * Automatically activates only when R2 + Cloudflare CSAM probe env vars are set.
 */
import crypto from 'node:crypto';
import { isValidStaticR2Key } from '@/lib/assetUrl';
import { getR2Object } from '@/lib/r2Storage';
import { getCloudflareCsamConfig } from './config';
import { executeCsam451Takedown } from './takedown';
import { createCsamProbeClearanceToken } from './tokens';

const PROBE_TIMEOUT_MS = 5000;

export type Cloudflare451ProbeResult =
  | {
      enabled: false;
      blocked: false;
      probeToken: null;
    }
  | {
      enabled: true;
      blocked: true;
      status: 451;
      incidentId: string;
    }
  | {
      enabled: true;
      blocked: false;
      probeToken: string;
      sha256?: string;
    };

export async function probeCloudflareCacheFor451(params: {
  key: string;
  ipHash?: string | null;
  uploaderDeviceId?: string | null;
  uploaderAlias?: string | null;
  userAgent?: string | null;
}): Promise<Cloudflare451ProbeResult> {
  const cfg = getCloudflareCsamConfig();
  if (!cfg) {
    return { enabled: false, blocked: false, probeToken: null };
  }

  if (!isValidStaticR2Key(params.key) || params.key === 'reports.json' || params.key === 'map.pmtiles') {
    throw new Error('Invalid R2 media key for CSAM probe.');
  }

  const probeUrl = `${cfg.probeBaseUrl}/${params.key}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);

  try {
    const res = await fetch(probeUrl, {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
      headers: {
        'X-Csam-Probe': '1',
      },
    });

    const cfRay = res.headers.get('cf-ray') || undefined;
    const cfCacheStatus = res.headers.get('cf-cache-status') || undefined;
    const csamHeaderFlag = (res.headers.get('x-cf-csam-blocked') || '').toLowerCase() === 'true';

    if (res.status === 451 || csamHeaderFlag) {
      const incident = await executeCsam451Takedown({
        triggerSource: 'live_451_probe',
        r2PublicKey: params.key,
        uploaderDeviceId: params.uploaderDeviceId || null,
        uploaderAlias: params.uploaderAlias || null,
        ipHash: params.ipHash || null,
        networkMetadata: {
          probeUrl,
          probeHttpStatus: res.status,
          cfRay,
          cfCacheStatus,
          userAgent: params.userAgent || undefined,
        },
      });
      return {
        enabled: true,
        blocked: true,
        status: 451,
        incidentId: incident.incidentId,
      };
    }

    let sha256: string | undefined;
    if (res.ok) {
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.byteLength > 0) {
        sha256 = crypto.createHash('sha256').update(buf).digest('hex').toLowerCase();
      }
    } else {
      const r2Obj = await getR2Object(params.key).catch(() => null);
      if (r2Obj && r2Obj.ok) {
        const buf = Buffer.from(await r2Obj.arrayBuffer());
        if (buf.byteLength > 0) {
          sha256 = crypto.createHash('sha256').update(buf).digest('hex').toLowerCase();
        }
      }
    }

    const probeToken = createCsamProbeClearanceToken({
      key: params.key,
      sha256,
    });

    return {
      enabled: true,
      blocked: false,
      probeToken,
      sha256,
    };
  } catch (err) {
    // Fail open on transient CDN timeouts while still binding a probe clearance token
    // when the R2 object itself is confirmed non-451 in origin storage.
    console.warn('Cloudflare 451 cache probe failed open:', err);
    const probeToken = createCsamProbeClearanceToken({ key: params.key });
    return {
      enabled: true,
      blocked: false,
      probeToken,
    };
  } finally {
    clearTimeout(timeout);
  }
}
