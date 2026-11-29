/**
 * Optional Cloudflare CSAM 451 scan & Philippine legal compliance configuration.
 * Auto-activates only when R2 credentials and a valid Cloudflare probe origin are present.
 */
import { isR2Configured } from '@/lib/r2Storage';

export interface CloudflareCsamConfig {
  probeBaseUrl: string;
}

export interface CsamOperatorProfile {
  operatorName: string;
  operatorEmail: string;
  legalEntity: string;
  appUrl: string;
}

function isDisallowedPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    host === '::1' ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true;
  }
  if (/^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host)) {
    return true;
  }
  if (/^169\.254\./.test(host) || /^0\./.test(host)) {
    return true;
  }
  const m172 = /^172\.(\d{1,3})\./.exec(host);
  if (m172) {
    const second = Number(m172[1]);
    if (second >= 16 && second <= 31) return true;
  }
  return false;
}

export function sanitizeProbeBaseUrl(rawUrl?: string | null): string | null {
  const trimmed = (rawUrl || '').trim().replace(/\/+$/, '');
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    const allowTestHttp = process.env.NODE_ENV === 'test' && parsed.protocol === 'http:';
    if (parsed.protocol !== 'https:' && !allowTestHttp) {
      return null;
    }
    if (parsed.username || parsed.password) return null;
    if (!allowTestHttp && isDisallowedPrivateHost(parsed.hostname)) {
      return null;
    }
    return `${parsed.origin}${parsed.pathname === '/' ? '' : parsed.pathname}`.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

/**
 * Resolves Cloudflare CSAM cache-probe configuration when R2 + probe variables are present.
 * Returns null cleanly when omitted so the app operates normally by default.
 */
export function getCloudflareCsamConfig(): CloudflareCsamConfig | null {
  if (!isR2Configured()) return null;

  const explicitProbeBase = sanitizeProbeBaseUrl(process.env.CLOUDFLARE_CSAM_PROBE_BASE_URL);
  if (explicitProbeBase) {
    return { probeBaseUrl: explicitProbeBase };
  }

  const scanToggle = (process.env.CLOUDFLARE_CSAM_SCAN_ENABLED || '').trim().toLowerCase();
  if (scanToggle === 'true') {
    const r2OrAssetsBase =
      sanitizeProbeBaseUrl(process.env.R2_PUBLIC_BASE_URL) ||
      sanitizeProbeBaseUrl(process.env.NEXT_PUBLIC_ASSETS_BASE_URL);
    if (r2OrAssetsBase) {
      return { probeBaseUrl: r2OrAssetsBase };
    }
  }

  return null;
}

export function isCloudflareCsamScanEnabled(): boolean {
  return Boolean(getCloudflareCsamConfig());
}

export function getCsamAdminSecret(): string {
  return (process.env.CSAM_ADMIN_SECRET || '').trim();
}

export function getCsamWebhookSecret(): string {
  return (process.env.CSAM_WEBHOOK_SECRET || '').trim();
}

export function getCsamOperatorProfile(): CsamOperatorProfile {
  return {
    operatorName: (process.env.CSAM_OPERATOR_NAME || 'Platform Compliance Officer').trim(),
    operatorEmail: (process.env.CSAM_OPERATOR_EMAIL || '').trim(),
    legalEntity: (process.env.CSAM_LEGAL_ENTITY || 'AyosReport Operations').trim(),
    appUrl: (process.env.APP_URL || '').trim(),
  };
}
