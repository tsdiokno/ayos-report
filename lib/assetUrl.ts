/**
 * Shared public asset URL resolver supporting same-origin `/cdn/[...key]` proxy paths
 * and instant migration to a custom Cloudflare R2 domain via `NEXT_PUBLIC_ASSETS_BASE_URL`.
 */

const SAFE_CDN_KEY_REGEX = /^(reports|fixes)\/[a-zA-Z0-9._-]{4,160}\.(webp|jpg|jpeg|png)$/i;
const SAFE_STATIC_ASSET_KEY_REGEX = /^(reports\.json|map\.pmtiles)$/i;

export function getAssetsBaseUrl(): string {
  const configured = (process.env.NEXT_PUBLIC_ASSETS_BASE_URL || '/cdn').trim();
  if (!configured) return '/cdn';
  return configured.replace(/\/+$/, '');
}

export function getConfiguredAssetOrigin(): string | null {
  const base = getAssetsBaseUrl();
  if (base.startsWith('/')) return null;
  try {
    return new URL(base).origin;
  } catch {
    return null;
  }
}

export function extractR2MediaKey(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.startsWith('quarantine/') || trimmed.includes('/quarantine/')) {
    return null;
  }

  if (SAFE_CDN_KEY_REGEX.test(trimmed)) {
    return trimmed;
  }

  if (trimmed.startsWith('/cdn/')) {
    const key = trimmed.slice('/cdn/'.length);
    return SAFE_CDN_KEY_REGEX.test(key) ? key : null;
  }

  const base = getAssetsBaseUrl();
  if (!base.startsWith('/') && trimmed.startsWith(`${base}/`)) {
    const key = trimmed.slice(base.length + 1);
    return SAFE_CDN_KEY_REGEX.test(key) ? key : null;
  }

  const r2PublicBase = (process.env.R2_PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '');
  if (r2PublicBase && trimmed.startsWith(`${r2PublicBase}/`)) {
    const key = trimmed.slice(r2PublicBase.length + 1);
    return SAFE_CDN_KEY_REGEX.test(key) ? key : null;
  }

  return null;
}

export function isValidStaticR2Key(key: string): boolean {
  if (!key || key.startsWith('quarantine/') || key.includes('/quarantine/')) {
    return false;
  }
  return SAFE_CDN_KEY_REGEX.test(key) || SAFE_STATIC_ASSET_KEY_REGEX.test(key);
}

/**
 * Resolves any stored `/cdn/...` path, bare R2 key, or absolute URL to the active public asset base.
 * Leaves `data:` URIs and bundled `/images/*` assets untouched.
 */
export function resolvePublicAssetUrl(rawUrl?: string | null): string {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';

  if (trimmed.startsWith('data:') || trimmed.startsWith('/images/')) {
    return trimmed;
  }

  const base = getAssetsBaseUrl();
  if (trimmed.startsWith('/cdn/')) {
    const key = trimmed.slice('/cdn/'.length);
    return base === '/cdn' ? trimmed : `${base}/${key}`;
  }

  if (SAFE_CDN_KEY_REGEX.test(trimmed) || SAFE_STATIC_ASSET_KEY_REGEX.test(trimmed)) {
    return `${base}/${trimmed}`;
  }

  return trimmed;
}

export function getStaticReportsFeedUrl(): string {
  const explicit = (process.env.NEXT_PUBLIC_REPORTS_FEED_URL || '').trim();
  if (explicit) return explicit;
  return `${getAssetsBaseUrl()}/reports.json`;
}
