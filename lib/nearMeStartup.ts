/**
 * The one decision behind both location-consent entry points: Explore's Near Me flow
 * (`hooks/useExploreFilters.ts`) and the camera-capture fallback (`hooks/useDeviceLocationFallback.ts`).
 *
 * A stored consent (`lib/locationConsent.ts`) and the browser's own permission are two separate
 * signals, and only their pair decides. The permission type is the one `getGeolocationPermissionState`
 * returns, where `'unsupported'` means no Geolocation API at all and `'unknown'` means the
 * Permissions API is missing, threw, or did not answer in time — the browser never said no, so
 * `'unknown'` is never `blocked`.
 *
 * - `blocked` — the browser refuses (`denied`) or has no Geolocation API: no sheet can succeed, so
 *   the flow reports blocked (Explore) or leaves the manual pin in place (camera fallback).
 * - `locate` — call `getCurrentPosition`. When the caller is a user gesture the native prompt is
 *   legal; `healConsent` says an already-`granted` browser permission must be written back as the
 *   stored consent instead of reopening the explanation sheet.
 * - `sheet` — no consent recorded and the browser would still ask: show the explanation sheet first.
 * - `idle` — consent recorded, browser permission still `prompt`/`unknown`: never open the sheet and
 *   never prompt at launch; Explore offers its one-tap "Share my location" instead.
 */
export type GeoPermissionState = PermissionState | 'unsupported' | 'unknown';

export type NearMeStartupDecision =
  | { kind: 'blocked' }
  | { kind: 'locate'; healConsent: boolean }
  | { kind: 'sheet' }
  | { kind: 'idle' };

export function decideNearMeStartup(params: {
  permission: GeoPermissionState;
  hasConsent: boolean;
}): NearMeStartupDecision {
  const { permission, hasConsent } = params;
  if (permission === 'denied' || permission === 'unsupported') return { kind: 'blocked' };
  if (permission === 'granted') return { kind: 'locate', healConsent: !hasConsent };
  if (!hasConsent) return { kind: 'sheet' };
  return { kind: 'idle' };
}
