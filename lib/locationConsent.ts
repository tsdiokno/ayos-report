/**
 * Device-level record that the citizen accepted the in-app location explanation
 * (`NearMeConsentModal` on Explore, `LocationPermissionModal` on camera capture).
 *
 * Why it lives outside the handle-namespaced buckets: consent belongs to this browser's
 * geolocation capability, the same scope as the browser's own permission, not to a handle.
 * It is never mirrored to `handle_states` — the copy promises the location is never tracked
 * or stored on the server, and the browser-level grant still governs every actual fix.
 *
 * A stored consent skips the in-app explanation sheet only; `getCurrentPosition` still runs
 * through the browser's permission flow, so revoking the browser grant wins every time.
 */
const LOCATION_CONSENT_STORAGE_KEY = 'civicreporter_location_consent_v1';

export function hasLocationConsent(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(LOCATION_CONSENT_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function recordLocationConsent(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LOCATION_CONSENT_STORAGE_KEY, '1');
  } catch {
    // Storage unavailable (private mode): the sheet simply asks again next time.
  }
}
