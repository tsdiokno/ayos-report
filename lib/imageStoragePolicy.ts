/**
 * Pure Stage 2 (storage + optional security probe) planning.
 *
 * R2 and Cloudflare CSAM are independent configurations:
 * - R2 configured (`mode: 'r2'`) → the photo is uploaded to R2, which is the end
 *   storage for every photo, regardless of whether CSAM scanning is enabled.
 * - CSAM configured → an extra HTTP 451 cache probe runs after the upload.
 * - R2 absent (`mode: 'inline'`) → the compressed data URL stays the record's image
 *   (local/dev fallback only).
 */
export type Stage2Plan = { action: 'inline' } | { action: 'upload'; probe: boolean };

export function resolveStage2Plan(params: {
  mode?: 'r2' | 'inline' | null;
  csamScanEnabled?: boolean | null;
  uploadCount?: number;
}): Stage2Plan {
  const canUpload = params.mode === 'r2' && (params.uploadCount ?? 0) > 0;
  if (!canUpload) return { action: 'inline' };
  return { action: 'upload', probe: Boolean(params.csamScanEnabled) };
}
