/**
 * The last device fix Near Me resolved, cached device-local so the feed stays usable when the
 * browser will not hand out a fresh position (consent recorded, permission still `prompt`).
 *
 * Written only while a consent record is live (`lib/locationConsent.ts`) and read only while one
 * still is: a consent record that is missing or carries an older `LOCATION_CONSENT_VERSION` hides
 * the cache, so changing the terms or losing consent drops the stored coordinates with it. Never
 * leaves the device, and is bounded by `LAST_KNOWN_LOCATION_MAX_AGE_MS`.
 */
import { LAST_KNOWN_LOCATION_MAX_AGE_MS } from './constants';
import { LOCATION_CONSENT_VERSION, hasLocationConsent } from './locationConsent';

const LAST_KNOWN_LOCATION_STORAGE_KEY = 'civicreporter_last_known_location_v1';

/**
 * How the feed describes a geo filter restored from this cache. One home: the hook sets it as the
 * filter's label and the pull-to-refresh decision recognises it as "not a manual pin", so the two
 * cannot drift.
 */
export const LAST_KNOWN_LOCATION_LABEL = 'your last known location';

export interface LastKnownLocation {
  lat: number;
  lng: number;
  savedAt: number;
  /** Horizontal accuracy radius in metres from the device fix, when the platform reported one. */
  accuracyMeters?: number;
}

interface StoredLastKnownLocation extends LastKnownLocation {
  consentVersion: number;
}

/**
 * Remembers a fresh device fix (called only after the fix itself succeeded). `capturedAt` lets
 * the caller hand over the timestamp it also attaches to the geo filter, so the cache age and
 * the freshness chip read the same clock value.
 */
export function saveLastKnownLocation(fix: {
  lat: number;
  lng: number;
  capturedAt?: number;
  accuracyMeters?: number;
}): void {
  if (typeof window === 'undefined') return;
  if (!Number.isFinite(fix.lat) || !Number.isFinite(fix.lng)) return;
  if (!hasLocationConsent()) return;
  const accuracyMeters =
    typeof fix.accuracyMeters === 'number' &&
    Number.isFinite(fix.accuracyMeters) &&
    fix.accuracyMeters > 0
      ? fix.accuracyMeters
      : undefined;
  try {
    window.localStorage.setItem(
      LAST_KNOWN_LOCATION_STORAGE_KEY,
      JSON.stringify({
        lat: fix.lat,
        lng: fix.lng,
        savedAt: fix.capturedAt ?? Date.now(),
        ...(accuracyMeters !== undefined ? { accuracyMeters } : {}),
        consentVersion: LOCATION_CONSENT_VERSION,
      } satisfies StoredLastKnownLocation)
    );
  } catch {
    // Storage unavailable: the cache is a convenience, the fresh fix still applied.
  }
}

/** The cached fix when consent is live, the record matches the terms, and it is still fresh. */
export function readLastKnownLocation(nowMs: number = Date.now()): LastKnownLocation | null {
  if (typeof window === 'undefined') return null;
  if (!hasLocationConsent()) return null;
  try {
    const raw = window.localStorage.getItem(LAST_KNOWN_LOCATION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredLastKnownLocation>;
    if (
      typeof parsed?.lat !== 'number' ||
      !Number.isFinite(parsed.lat) ||
      typeof parsed.lng !== 'number' ||
      !Number.isFinite(parsed.lng) ||
      typeof parsed.savedAt !== 'number' ||
      !Number.isFinite(parsed.savedAt) ||
      parsed.consentVersion !== LOCATION_CONSENT_VERSION
    ) {
      return null;
    }
    if (nowMs - parsed.savedAt > LAST_KNOWN_LOCATION_MAX_AGE_MS) return null;
    const accuracyMeters =
      typeof parsed.accuracyMeters === 'number' &&
      Number.isFinite(parsed.accuracyMeters) &&
      parsed.accuracyMeters > 0
        ? parsed.accuracyMeters
        : undefined;
    return {
      lat: parsed.lat,
      lng: parsed.lng,
      savedAt: parsed.savedAt,
      ...(accuracyMeters !== undefined ? { accuracyMeters } : {}),
    };
  } catch {
    return null;
  }
}
