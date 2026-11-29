import { GeoCoordinates } from './types';
import { isDummyImagePath, isProductionModeRuntime } from './demoConfig';
import { extractR2MediaKey } from './assetUrl';

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export const MAX_IMAGE_DATA_URL_LENGTH = 350_000; // ~250KB binary JPEG/WebP/PNG cap
export const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]{3,128}$/;
const SAFE_LOCAL_IMAGE_REGEX = /^\/images\/[a-zA-Z0-9_.-]+\.(jpg|jpeg|png|webp)$/i;
const SAFE_RASTER_DATA_URL_REGEX =
  /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=\s]+$/i;

/**
 * Validates record/client IDs against length exhaustion, path traversal, and prototype pollution.
 */
export function isValidSafeId(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (FORBIDDEN_KEYS.has(trimmed)) return false;
  return SAFE_ID_REGEX.test(trimmed);
}

/**
 * Strips ASCII control characters (except spaces) and caps string length.
 */
export function sanitizeText(value: unknown, maxLength: number): string {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

const BLOCKED_PLACEHOLDER_USERNAMES = new Set([
  'anonymous',
  'anon',
  'anonymous citizen',
  'anonymous resident',
  'guest',
  'none',
  'n/a',
  'na',
  'unknown',
]);

/**
 * Sanitizes a user-assigned display username for silent device registration.
 * Returns empty string if empty, too short (<2 visible chars), or a generic anonymous placeholder.
 */
export function sanitizeUsername(value: unknown, maxLength = 32): string {
  const cleaned = sanitizeText(value, maxLength).replace(/[<>]/g, '').trim();
  if (cleaned.length < 2) return '';
  if (BLOCKED_PLACEHOLDER_USERNAMES.has(cleaned.toLowerCase())) return '';
  return cleaned;
}

export function normalizeUsernameKey(username: string): string {
  return sanitizeUsername(username).toLowerCase();
}

/**
 * Guards geographic coordinates to finite WGS84 bounds.
 */
export function sanitizeCoordinates(raw: unknown): GeoCoordinates | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const lat = Number(obj.lat);
  const lng = Number(obj.lng);
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < -90 ||
    lat > 90 ||
    lng < -180 ||
    lng > 180
  ) {
    return undefined;
  }
  return {
    lat: Number(lat.toFixed(6)),
    lng: Number(lng.toFixed(6)),
  };
}

/**
 * Prevents Stored XSS (SVG-in-data-URI, javascript:, data:text/html) and external tracking SSRF/leaks
 * by strictly allowing bundled `/images/*`, trusted R2 `/cdn/(reports|fixes)/*` assets,
 * or base64 JPEG/PNG/WebP payloads under 350KB.
 */
export function sanitizeSafeImageUrl(
  value: unknown,
  fallback = isProductionModeRuntime() ? '' : '/images/ph_road_pothole_1793237331296.jpg'
): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > MAX_IMAGE_DATA_URL_LENGTH) {
    return fallback;
  }
  if (isProductionModeRuntime() && isDummyImagePath(trimmed)) {
    return fallback;
  }
  if (SAFE_LOCAL_IMAGE_REGEX.test(trimmed)) {
    return trimmed;
  }
  const r2Key = extractR2MediaKey(trimmed);
  if (r2Key) {
    return trimmed.startsWith('http') ? trimmed : `/cdn/${r2Key}`;
  }
  if (SAFE_RASTER_DATA_URL_REGEX.test(trimmed)) {
    return trimmed.replace(/\s+/g, '');
  }
  return fallback;
}

/**
 * Strict validator for user-submitted proof images (returns empty string if invalid).
 */
export function validateSafeUploadedImage(value: unknown): string {
  return sanitizeSafeImageUrl(value, '');
}

/**
 * Safely strips prototype-polluting keys from untrusted JSON objects.
 */
export function stripForbiddenObjectKeys<T extends Record<string, unknown>>(obj: T): T {
  const clean = {} as T;
  for (const key of Object.keys(obj)) {
    if (!FORBIDDEN_KEYS.has(key)) {
      (clean as Record<string, unknown>)[key] = obj[key];
    }
  }
  return clean;
}
