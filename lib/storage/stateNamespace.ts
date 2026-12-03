/**
 * Namespaces session-generated client state (`activity`, `bookmarks`, `filter presets`,
 * interaction ids) by the device handle.
 *
 * Why this exists: those objects are produced by one identity, so a shared browser must
 * not blend two residents' activity, and a restored handle must have a bucket of its own
 * to adopt. Server-derived caches (the reports database) stay un-namespaced.
 *
 * The namespace is read from the already-cached device snapshot, so the hot path gains
 * no extra parse.
 */
import { getDeviceIdentitySnapshot } from '../deviceAuth';
import { normalizeHandle } from '../pseudonymHandle';

export const STATE_NAMESPACE_SEPARATOR = '::';
const ADOPTION_MARKER_PREFIX = 'civicreporter_state_namespace_owner_v1';

function sanitizeNamespacePart(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]/g, '');
}

/** `handle` once the device is registered, otherwise a provisional per-device bucket. */
export function resolveStateNamespace(): string {
  const snapshot = getDeviceIdentitySnapshot();
  const handle = normalizeHandle(snapshot.username);
  if (handle) return handle;
  const deviceId = sanitizeNamespacePart(snapshot.deviceId || '');
  return deviceId ? `anon-${deviceId}` : 'anon-local';
}

export function namespacedStorageKey(baseKey: string, namespace?: string): string {
  return `${baseKey}${STATE_NAMESPACE_SEPARATOR}${namespace || resolveStateNamespace()}`;
}

export function isNamespacedKeyFor(key: string, baseKey: string): boolean {
  return key.startsWith(`${baseKey}${STATE_NAMESPACE_SEPARATOR}`);
}

/**
 * Copies a pre-namespacing bucket into the current namespace exactly once, so upgrading
 * never loses presets, bookmarks or activity. The legacy key is dropped afterwards so a
 * second identity on the same browser cannot inherit someone else's history.
 */
export function adoptLegacyBucket(baseKey: string): void {
  if (typeof window === 'undefined') return;
  try {
    const namespace = resolveStateNamespace();
    const target = namespacedStorageKey(baseKey, namespace);
    if (localStorage.getItem(target)) return;
    const legacy = localStorage.getItem(baseKey);
    if (!legacy) return;
    localStorage.setItem(target, legacy);
    localStorage.setItem(`${ADOPTION_MARKER_PREFIX}${STATE_NAMESPACE_SEPARATOR}${namespace}`, '1');
    localStorage.removeItem(baseKey);
  } catch {
    // Storage unavailable (private mode): the in-memory caches still work.
  }
}

export function readNamespacedItem(baseKey: string): string | null {
  if (typeof window === 'undefined') return null;
  try {
    adoptLegacyBucket(baseKey);
    return localStorage.getItem(namespacedStorageKey(baseKey));
  } catch {
    return null;
  }
}

export function writeNamespacedItem(baseKey: string, value: string): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(namespacedStorageKey(baseKey), value);
  } catch {
    // Ignore storage quota errors.
  }
}
