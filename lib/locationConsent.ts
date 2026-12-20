/**
 * Device-level record that the citizen accepted the in-app location explanation
 * (`NearMeConsentModal` on Explore, `LocationPermissionModal` on camera capture).
 *
 * Why it lives outside the handle-namespaced buckets: consent belongs to this browser's
 * geolocation capability, the same scope as the browser's own permission, not to a handle.
 * It is never mirrored to `handle_states` — the copy promises the location is never tracked
 * or stored on the server, and the browser-level grant still governs every actual fix.
 *
 * localStorage is the fast path, but iOS standalone PWAs can lose script-writable storage
 * across cold launches. A bounded IndexedDB mirror keeps the record durable; callers await
 * `hydrateLocationConsent()` before the first consent decision so a lost localStorage value
 * is restored instead of reopening the explanation sheet. `recordLocationConsent()` writes
 * both layers, and a browser geolocation permission already `granted` is itself treated as
 * consent by the read paths, healing the stored record without asking again.
 *
 * A stored consent skips the in-app explanation sheet only; `getCurrentPosition` still runs
 * through the browser's permission flow, so revoking the browser grant wins every time.
 *
 * Every stored copy carries `LOCATION_CONSENT_VERSION` — bump it when the explanation's terms
 * change and every older record (in either layer) stops counting as consent, so the sheet asks
 * once more. The storage key names stay stable on purpose: bumping the key instead would orphan
 * the IndexedDB record, which `hydrateLocationConsent` would then resurrect as live consent.
 */
import { withTimeout, withTimeoutOutcome } from './asyncTimeout';
import { LOCATION_CONSENT_HYDRATION_TIMEOUT_MS } from './constants';

const LOCATION_CONSENT_STORAGE_KEY = 'civicreporter_location_consent_v1';
const LOCATION_CONSENT_IDB_NAME = 'civicreporter_location_consent_db';
const LOCATION_CONSENT_IDB_STORE = 'location_consent';
const LOCATION_CONSENT_IDB_KEY = 'location_consent';

/** Version of the consent terms the citizen agreed to. Bump when the sheet's promises change. */
export const LOCATION_CONSENT_VERSION = 1;

interface StoredConsentFields {
  consented: boolean;
  version: number;
  timestamp: number;
}

interface StoredLocationConsent extends StoredConsentFields {
  key: string;
}

/** Pre-versioning records (localStorage `'1'`, IndexedDB without `version`) were agreed to v1. */
const LEGACY_CONSENT_VERSION = 1;

function isCurrentConsent(record: Partial<StoredConsentFields> | null | undefined): boolean {
  if (!record || record.consented !== true) return false;
  const version = typeof record.version === 'number' ? record.version : LEGACY_CONSENT_VERSION;
  return version === LOCATION_CONSENT_VERSION;
}

function parseLocalConsent(raw: string | null): Partial<StoredConsentFields> | null {
  if (!raw) return null;
  if (raw === '1') return { consented: true, version: LEGACY_CONSENT_VERSION };
  try {
    const parsed = JSON.parse(raw) as Partial<StoredConsentFields>;
    if (!parsed || typeof parsed !== 'object') return null;
    return parsed;
  } catch {
    return null;
  }
}

let cachedConsent = false;
let hydrationPromise: Promise<void> | null = null;

function readLocalConsent(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return isCurrentConsent(parseLocalConsent(window.localStorage.getItem(LOCATION_CONSENT_STORAGE_KEY)));
  } catch {
    return false;
  }
}

function writeLocalConsent(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      LOCATION_CONSENT_STORAGE_KEY,
      JSON.stringify({
        consented: true,
        version: LOCATION_CONSENT_VERSION,
        timestamp: Date.now(),
      } satisfies StoredConsentFields)
    );
  } catch {
    // Storage unavailable (private mode): the other layer or the in-memory cache still covers
    // this session, and the sheet simply asks again next time.
  }
}

function openConsentDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const rejectOnce = (error: Error) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      reject(error);
    };
    const request = indexedDB.open(LOCATION_CONSENT_IDB_NAME, 1);
    timer = setTimeout(
      () => rejectOnce(new Error('Location consent IndexedDB open timed out')),
      LOCATION_CONSENT_HYDRATION_TIMEOUT_MS
    );
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(LOCATION_CONSENT_IDB_STORE)) {
        db.createObjectStore(LOCATION_CONSENT_IDB_STORE, { keyPath: 'key' });
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      if (settled) {
        // The bounded wait already gave up; release the late connection instead of leaking it.
        db.close();
        return;
      }
      settled = true;
      if (timer) clearTimeout(timer);
      resolve(db);
    };
    request.onerror = () =>
      rejectOnce(request.error || new Error('Failed to open location consent IndexedDB'));
    request.onblocked = () => rejectOnce(new Error('Location consent IndexedDB open blocked'));
  });
}

async function readIdbConsent(): Promise<boolean> {
  if (typeof window === 'undefined' || typeof indexedDB === 'undefined') return false;
  let db: IDBDatabase | null = null;
  try {
    db = await openConsentDb();
    const activeDb = db;
    return await new Promise<boolean>((resolve) => {
      const tx = activeDb.transaction(LOCATION_CONSENT_IDB_STORE, 'readonly');
      const request = tx.objectStore(LOCATION_CONSENT_IDB_STORE).get(LOCATION_CONSENT_IDB_KEY);
      request.onsuccess = () => {
        const record = request.result as
          | Partial<StoredLocationConsent>
          | Partial<{ granted: boolean; recordedAt: number }>
          | undefined;
        // A pre-versioning row stored `granted` instead of `consented`; both are judged by version.
        const fields = record
          ? 'consented' in record
            ? (record as Partial<StoredConsentFields>)
            : {
                consented: (record as { granted?: boolean }).granted === true,
                version: LEGACY_CONSENT_VERSION,
              }
          : null;
        resolve(isCurrentConsent(fields));
      };
      request.onerror = () => resolve(false);
      tx.oncomplete = () => activeDb.close();
      tx.onerror = () => {
        activeDb.close();
        resolve(false);
      };
      tx.onabort = () => {
        activeDb.close();
        resolve(false);
      };
    });
  } catch {
    db?.close();
    return false;
  }
}

async function writeIdbConsent(): Promise<void> {
  if (typeof window === 'undefined' || typeof indexedDB === 'undefined') return;
  let db: IDBDatabase | null = null;
  try {
    db = await openConsentDb();
    const activeDb = db;
    await new Promise<void>((resolve) => {
      const tx = activeDb.transaction(LOCATION_CONSENT_IDB_STORE, 'readwrite');
      tx.objectStore(LOCATION_CONSENT_IDB_STORE).put({
        key: LOCATION_CONSENT_IDB_KEY,
        consented: true,
        version: LOCATION_CONSENT_VERSION,
        timestamp: Date.now(),
      } satisfies StoredLocationConsent);
      tx.oncomplete = () => {
        activeDb.close();
        resolve();
      };
      tx.onerror = () => {
        activeDb.close();
        resolve();
      };
      tx.onabort = () => {
        activeDb.close();
        resolve();
      };
    });
  } catch {
    db?.close();
  }
}

/**
 * Restores a consent recorded in IndexedDB when localStorage lost it (the iOS standalone
 * failure mode), or mirrors a localStorage consent into IndexedDB. Safe to call before every
 * consent decision; it settles once per page load. A timed-out read is not cached as a "no"
 * so a later explicit tap can retry rather than stranding the citizen behind the sheet.
 */
export async function hydrateLocationConsent(): Promise<void> {
  if (cachedConsent) return;
  if (!hydrationPromise) {
    hydrationPromise = (async () => {
      if (readLocalConsent()) {
        cachedConsent = true;
        void withTimeout(writeIdbConsent(), LOCATION_CONSENT_HYDRATION_TIMEOUT_MS);
        return;
      }
      const outcome = await withTimeoutOutcome(
        readIdbConsent(),
        LOCATION_CONSENT_HYDRATION_TIMEOUT_MS
      );
      if (outcome.kind === 'settled' && outcome.value) {
        cachedConsent = true;
        writeLocalConsent();
        return;
      }
      if (outcome.kind !== 'settled') {
        hydrationPromise = null;
      }
    })().catch(() => {
      hydrationPromise = null;
    });
  }
  await hydrationPromise;
}

export function hasLocationConsent(): boolean {
  if (cachedConsent) return true;
  const stored = readLocalConsent();
  if (stored) cachedConsent = true;
  return stored;
}

export function recordLocationConsent(): void {
  cachedConsent = true;
  if (typeof window === 'undefined') return;
  writeLocalConsent();
  void withTimeout(writeIdbConsent(), LOCATION_CONSENT_HYDRATION_TIMEOUT_MS);
}
