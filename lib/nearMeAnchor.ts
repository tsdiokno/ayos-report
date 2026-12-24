/**
 * The one description of how fresh Near Me's location anchor is.
 *
 * The anchor is the geo filter itself (`NormalizedGeoFilter.capturedAt`): a live device fix
 * carries the moment it was retrieved, a restored last-known-location cache carries its
 * `savedAt`, and a hand-dropped pin carries nothing — a pin was never "retrieved", so it gets no
 * freshness claim and this returns `null`. The age text reuses `formatRelativeAge`, and `stale`
 * is the single threshold that flips the chip to its warning tone.
 */
import { NEAR_ME_ANCHOR_STALE_MS } from './constants';
import { LAST_KNOWN_LOCATION_LABEL } from './lastKnownLocation';
import { formatRelativeAge } from './relativeTime';
import type { NormalizedGeoFilter } from './types';

export interface NearMeAnchorDescription {
  /** e.g. `Near you · 4m ago`, `Last known · 22h ago`. */
  text: string;
  /** True once the fix is older than `NEAR_ME_ANCHOR_STALE_MS`. */
  stale: boolean;
}

/**
 * True when the anchor is a device fix — a live GPS fix or a restored last-known-location cache —
 * and never a hand-dropped pin. The map's current-location marker and the pull-to-refresh fresh fix
 * both key off this one answer, so they cannot disagree about what counts as "where you are".
 */
export function isDeviceLocationAnchor(geoFilter: NormalizedGeoFilter | null): boolean {
  if (!geoFilter) return false;
  return geoFilter.source === 'gps' || geoFilter.label === LAST_KNOWN_LOCATION_LABEL;
}

export function describeNearMeAnchor(
  geoFilter: NormalizedGeoFilter | null,
  nowMs: number = Date.now()
): NearMeAnchorDescription | null {
  const capturedAt = geoFilter?.capturedAt;
  if (typeof capturedAt !== 'number' || !Number.isFinite(capturedAt)) return null;
  const age = formatRelativeAge(new Date(capturedAt).toISOString(), nowMs);
  const isCached = geoFilter?.label === LAST_KNOWN_LOCATION_LABEL;
  return {
    text: `${isCached ? 'Last known' : 'Near you'} · ${age}`,
    stale: nowMs - capturedAt > NEAR_ME_ANCHOR_STALE_MS,
  };
}
