import type { CompressionResult } from './imageCompressor';
import { getSignedDeviceHeaders } from './deviceAuth';
import { getVerifySessionHeaders } from './verifySession';
import { PHOTO_UPLOAD_FAILED_MESSAGE, TERMINAL_BLOCK_FALLBACK_MESSAGE } from './constants';
import { resolveStage2Plan } from './imageStoragePolicy';
import { describeUpstreamError, withUpstreamRetry } from './upstreamRetry';
import { markSystemQuotaReached } from '@/hooks/useSystemStatus';
import { removeProofFromLocalCache, removeReportFromLocalCache } from './storage/localCache';

export interface UploadedPhotoInput {
  blob?: Blob | null;
  dataUrl: string;
  sizeBytes?: number;
}

export interface DraftR2UploadMeta {
  r2Key: string;
  publicUrl: string;
  bytes: number;
  draftDeleteToken: string;
  csamProbeToken?: string;
  photoClearanceToken?: string;
}

export type DirectUploadResult =
  | {
      ok: true;
      mode: 'r2' | 'inline';
      urls: string[];
      bytes: number[];
    }
  | {
      ok: false;
      error: string;
      technicalDetail?: string;
      readOnly?: boolean;
    };

/**
 * Stage 2 outcome. R2 and CSAM are independent: `draft` exists whenever the photo
 * was uploaded to R2 (the end storage), while `csamProbeRequired` only reports
 * whether the optional 451 probe ran.
 */
export type Stage2ProbeResult =
  | {
      ok: true;
      mode: 'r2';
      draft: DraftR2UploadMeta;
      csamProbeRequired: boolean;
    }
  | {
      ok: true;
      mode: 'inline';
      draft?: undefined;
      csamProbeRequired?: undefined;
    }
  | {
      ok: false;
      error: string;
      technicalDetail?: string;
      terminal?: boolean;
      readOnly?: boolean;
    };

/** PUT to a presigned R2 URL. Retries transient failures (5xx, 429, network) before giving up. */
async function putBlobToPresignedUrl(
  uploadUrl: string,
  blob: Blob,
  contentType: string
): Promise<{ ok: true } | { ok: false; diagnostic: string }> {
  try {
    await withUpstreamRetry('R2 upload', async () => {
      const putRes = await fetch(uploadUrl, {
        method: 'PUT',
        headers: { 'Content-Type': contentType || 'image/webp' },
        body: blob,
      });
      if (!putRes.ok) {
        throw Object.assign(new Error(`R2 PUT rejected with HTTP ${putRes.status}`), {
          status: putRes.status,
        });
      }
    });
    return { ok: true };
  } catch (err) {
    return { ok: false, diagnostic: describeUpstreamError(err) };
  }
}

/**
 * Stage 2 (when Cloudflare CSAM scanning is configured):
 * Requests presigned R2 URL, uploads compressed WebP once, and probes Cloudflare cache for HTTP 451.
 * The R2 upload happens whenever R2 is configured, independently of CSAM. The 451
 * cache probe only runs when Cloudflare CSAM scanning is configured; its absence
 * skips that single step and nothing else.
 */
export async function uploadDraftPhotoAndProbe451(params: {
  folder: 'reports' | 'fixes';
  blob: Blob | null;
  sizeBytes: number;
}): Promise<Stage2ProbeResult> {
  if (!params.blob) {
    return { ok: true, mode: 'inline' };
  }

  try {
    const signedHeaders = await getSignedDeviceHeaders('POST', '/api/uploads/presign');
    const presignRes = await fetch('/api/uploads/presign', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...signedHeaders,
        ...getVerifySessionHeaders(),
      },
      credentials: 'same-origin',
      body: JSON.stringify({
        folder: params.folder,
        files: [
          {
            contentType: 'image/webp',
            bytes: Math.max(1, Math.round(params.blob.size || params.sizeBytes || 4096)),
          },
        ],
      }),
    });

    if (presignRes.status === 429) {
      const data = (await presignRes.json().catch(() => ({}))) as {
        error?: string;
        reason?: string;
        readOnly?: boolean;
      };
      const reason =
        data.reason ||
        data.error ||
        'Submissions are temporarily paused while traffic cools down.';
      if (data.readOnly) markSystemQuotaReached(reason);
      return { ok: false, error: reason, readOnly: Boolean(data.readOnly) };
    }

    if (!presignRes.ok) {
      // R2 is the end storage whenever it is configured, so a presign rejection is a
      // real storage failure (retryable), not a reason to embed an inline image.
      const data = (await presignRes.json().catch(() => ({}))) as { error?: string };
      return {
        ok: false,
        error: PHOTO_UPLOAD_FAILED_MESSAGE,
        technicalDetail: `presign HTTP ${presignRes.status}${data.error ? `: ${data.error}` : ''}`,
      };
    }

    const payload = (await presignRes.json()) as {
      mode?: 'r2' | 'inline';
      csamScanEnabled?: boolean;
      uploads?: Array<{
        key: string;
        uploadUrl: string;
        publicUrl: string;
        contentType: string;
        draftDeleteToken?: string;
      }>;
    };

    const uploads = Array.isArray(payload.uploads) ? payload.uploads : [];
    const plan = resolveStage2Plan({
      mode: payload.mode,
      csamScanEnabled: payload.csamScanEnabled,
      uploadCount: uploads.length,
    });
    const target = uploads[0];

    if (plan.action === 'inline' || !target) {
      // R2 is not configured: this deployment stores the compressed data URL itself.
      return { ok: true, mode: 'inline' };
    }

    const uploaded = await putBlobToPresignedUrl(
      target.uploadUrl,
      params.blob,
      target.contentType
    );
    if (!uploaded.ok) {
      return {
        ok: false,
        error: PHOTO_UPLOAD_FAILED_MESSAGE,
        technicalDetail: uploaded.diagnostic,
      };
    }

    const draft: DraftR2UploadMeta = {
      r2Key: target.key,
      publicUrl: target.publicUrl,
      bytes: params.blob.size,
      draftDeleteToken: target.draftDeleteToken || '',
    };

    // CSAM is optional: without it the uploaded R2 object is the final artifact and
    // the 451 probe (the only CSAM-specific step) is skipped.
    if (!plan.probe) {
      return { ok: true, mode: 'r2', draft, csamProbeRequired: false };
    }

    const probeHeaders = await getSignedDeviceHeaders('POST', '/api/uploads/csam-probe');
    const probeRes = await fetch('/api/uploads/csam-probe', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...probeHeaders,
        ...getVerifySessionHeaders(),
      },
      credentials: 'same-origin',
      body: JSON.stringify({
        r2Key: target.key,
        draftDeleteToken: target.draftDeleteToken || '',
      }),
    });

    const probeData = (await probeRes.json().catch(() => ({}))) as {
      ok?: boolean;
      csamProbeToken?: string;
      message?: string;
      error?: string;
      terminal?: boolean;
    };

    if (probeRes.status === 451 || probeData.terminal) {
      return {
        ok: false,
        terminal: true,
        error: probeData.message || probeData.error || TERMINAL_BLOCK_FALLBACK_MESSAGE,
      };
    }

    return {
      ok: true,
      mode: 'r2',
      draft: { ...draft, csamProbeToken: probeData.csamProbeToken },
      csamProbeRequired: true,
    };
  } catch (err) {
    // Network/exception during storage: report a retryable storage failure. Silently
    // switching to an inline data URL would move the photo out of R2 end storage.
    console.warn('Stage 2 upload failed:', err);
    return {
      ok: false,
      error: PHOTO_UPLOAD_FAILED_MESSAGE,
      technicalDetail: describeUpstreamError(err),
    };
  }
}

export async function deleteUnsubmittedDraftPhoto(params: {
  r2Key?: string | null;
  draftDeleteToken?: string | null;
}): Promise<void> {
  if (!params.r2Key || !params.draftDeleteToken) return;
  try {
    const signedHeaders = await getSignedDeviceHeaders('DELETE', '/api/uploads/draft');
    await fetch('/api/uploads/draft', {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        ...signedHeaders,
      },
      credentials: 'same-origin',
      keepalive: true,
      body: JSON.stringify({
        r2Key: params.r2Key,
        draftDeleteToken: params.draftDeleteToken,
      }),
    });
  } catch {
    // Non-fatal best-effort cleanup
  }
}

/**
 * Requests short-lived R2 presigned PUT URLs (when configured in production)
 * and uploads compressed WebP blobs directly from browser to Cloudflare R2.
 * Falls back transparently to compressed inline WebP data URLs in local dev.
 */
export async function uploadCompressedPhotosToStorage(params: {
  folder: 'reports' | 'fixes';
  photos: UploadedPhotoInput[];
}): Promise<DirectUploadResult> {
  const { folder, photos } = params;
  if (photos.length === 0) {
    return { ok: true, mode: 'inline', urls: [], bytes: [] };
  }

  const needsUpload = photos.some((p) => p.blob && p.dataUrl.startsWith('data:'));
  if (!needsUpload) {
    return {
      ok: true,
      mode: 'inline',
      urls: photos.map((p) => p.dataUrl),
      bytes: photos.map((p) => p.sizeBytes ?? 0),
    };
  }

  try {
    const signedHeaders = await getSignedDeviceHeaders('POST', '/api/uploads/presign');
    const res = await fetch('/api/uploads/presign', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...signedHeaders,
        ...getVerifySessionHeaders(),
      },
      credentials: 'same-origin',
      body: JSON.stringify({
        folder,
        files: photos.map((p) => ({
          contentType: 'image/webp',
          bytes: Math.max(1, Math.round(p.blob?.size || p.sizeBytes || 4096)),
        })),
      }),
    });

    if (res.status === 429) {
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        reason?: string;
        readOnly?: boolean;
      };
      const reason =
        data.reason ||
        data.error ||
        'Submissions are temporarily paused while traffic cools down.';
      if (data.readOnly) {
        markSystemQuotaReached(reason);
      }
      return { ok: false, error: reason, readOnly: Boolean(data.readOnly) };
    }

    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      return {
        ok: false,
        error: data.error || 'Could not prepare image upload.',
      };
    }

    const payload = (await res.json()) as {
      mode?: 'r2' | 'inline';
      uploads?: Array<{
        key: string;
        uploadUrl: string;
        publicUrl: string;
        contentType: string;
      }>;
    };

    if (payload.mode !== 'r2' || !Array.isArray(payload.uploads) || payload.uploads.length !== photos.length) {
      return {
        ok: true,
        mode: 'inline',
        urls: photos.map((p) => p.dataUrl),
        bytes: photos.map((p) => p.blob?.size || p.sizeBytes || 0),
      };
    }

    const uploadedUrls: string[] = [];
    const uploadedBytes: number[] = [];

    for (let i = 0; i < photos.length; i++) {
      const photo = photos[i];
      const target = payload.uploads[i];
      if (!photo.blob) {
        uploadedUrls.push(photo.dataUrl);
        uploadedBytes.push(photo.sizeBytes || 0);
        continue;
      }

      const uploaded = await putBlobToPresignedUrl(target.uploadUrl, photo.blob, target.contentType);
      if (!uploaded.ok) {
        return {
          ok: false,
          error: 'Photo upload to storage failed. Please try again.',
          technicalDetail: uploaded.diagnostic,
        };
      }

      uploadedUrls.push(target.publicUrl);
      uploadedBytes.push(photo.blob.size);
    }

    return {
      ok: true,
      mode: 'r2',
      urls: uploadedUrls,
      bytes: uploadedBytes,
    };
  } catch (err) {
    console.warn('Direct R2 upload fell back to inline payload:', err);
    return {
      ok: true,
      mode: 'inline',
      urls: photos.map((p) => p.dataUrl),
      bytes: photos.map((p) => p.blob?.size || p.sizeBytes || 0),
    };
  }
}

export function compressionToUploadInput(c: CompressionResult): UploadedPhotoInput {
  return {
    blob: c.blob,
    dataUrl: c.dataUrl,
    sizeBytes: c.compressedSizeBytes,
  };
}

/**
 * Checks whether an image load error was caused by an HTTP 451 takedown and
 * immediately purges the affected report or fix proof from localStorage cache.
 */
export async function purgeCachedMediaIf451(params: {
  url?: string;
  reportId: string;
  proofId?: string;
}): Promise<boolean> {
  if (typeof window === 'undefined' || !params.url) return false;
  if (params.url.startsWith('data:') || params.url.startsWith('blob:')) return false;

  try {
    const res = await fetch(params.url, { method: 'GET', cache: 'no-store' });
    if (res.status === 451) {
      if (params.proofId) {
        removeProofFromLocalCache(params.proofId, params.reportId);
      } else {
        removeReportFromLocalCache(params.reportId);
      }
      return true;
    }
  } catch {
    // Ignore transient offline/network errors
  }

  return false;
}
