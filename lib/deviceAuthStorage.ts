import { isProdEnv } from './demoConfig';
import { bytesToBase64Url } from './utils';

export interface StoredIdbDeviceRecord {
  key: 'primary';
  envMode?: 'demo' | 'production';
  deviceId: string;
  publicKeyJwk: JsonWebKey | null;
  privateKey?: CryptoKey;
  publicKey?: CryptoKey;
  /** Opaque account id this device is linked to; null until provisioned/restored. */
  accountId: string | null;
  /** The saved account recovery phrase (local only, never sent as an identity). */
  recoveryPhrase: string | null;
  /** Local-only cosmetic handle; never sent as an identity. */
  username: string | null;
  /** Pre-migration handle awaiting the bridge (temporary; cleared once migrated). */
  legacyHandle?: string | null;
  /** Durable human-verification credential, mirrored so localStorage loss is recoverable. */
  verifyToken?: string | null;
  verifyExpiresAt?: number | null;
  createdAt: string;
  updatedAt: string;
}

interface LocalDeviceMeta {
  envMode?: 'demo' | 'production';
  deviceId?: string;
  accountId?: string | null;
  recoveryPhrase?: string | null;
  username?: string | null;
  legacyHandle?: string | null;
  publicKeyJwk?: JsonWebKey | null;
  verifyToken?: string | null;
  verifyExpiresAt?: number | null;
}

const IDB_NAME = 'civicreporter_device_auth_db';
const LEGACY_IDB_NAME = 'ayusin_device_auth_db';
const IDB_STORE = 'device_identity';
const IDB_KEY = 'primary';
export const LS_META_KEY = 'civicreporter_device_meta_v1';
const LEGACY_LS_META_KEY = 'ayusin_device_meta_v1';

export function utf8ToBytes(value: string): Uint8Array {
  return new TextEncoder().encode(value);
}

export function readLocalMeta(): LocalDeviceMeta | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(LS_META_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return null;
      if (isProdEnv() && parsed.envMode !== 'production') {
        localStorage.removeItem(LS_META_KEY);
        return null;
      }
      return parsed as LocalDeviceMeta;
    }

    const legacyRaw = localStorage.getItem(LEGACY_LS_META_KEY);
    if (!legacyRaw) return null;
    const legacyParsed = JSON.parse(legacyRaw);
    if (!legacyParsed || typeof legacyParsed !== 'object') return null;

    if (isProdEnv() && legacyParsed.envMode !== 'production') {
      localStorage.removeItem(LEGACY_LS_META_KEY);
      return null;
    }

    localStorage.setItem(LS_META_KEY, legacyRaw);
    localStorage.removeItem(LEGACY_LS_META_KEY);
    return legacyParsed as LocalDeviceMeta;
  } catch {
    return null;
  }
}

export function writeLocalMeta(meta: {
  envMode?: 'demo' | 'production';
  deviceId: string;
  accountId: string | null;
  recoveryPhrase: string | null;
  username: string | null;
  legacyHandle: string | null;
  publicKeyJwk: JsonWebKey | null;
  verifyToken?: string | null;
  verifyExpiresAt?: number | null;
}): void {
  if (typeof window === 'undefined') return;
  try {
    const stamped = {
      ...meta,
      envMode: meta.envMode || (isProdEnv() ? 'production' : 'demo'),
    };
    localStorage.setItem(LS_META_KEY, JSON.stringify(stamped));
  } catch {
    // Ignore storage quota errors
  }
}

export function clearLocalMeta(): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(LS_META_KEY);
    localStorage.removeItem(LEGACY_LS_META_KEY);
  } catch {
    // Ignore storage errors
  }
}

/**
 * Asks the browser to keep this origin's storage (device keys, verification credential, consent
 * mirrors) out of eviction. Best-effort and never awaited: an unsupported browser or a declined
 * request changes nothing here, and the localStorage/IndexedDB mirrors still cover the device.
 */
export function requestPersistentStorage(): void {
  if (typeof navigator === 'undefined') return;
  const storage = navigator.storage;
  if (!storage || typeof storage.persist !== 'function') return;
  try {
    void Promise.resolve(storage.persist()).catch(() => {
      // Persistence declined or unsupported; the storage mirrors remain the durability story.
    });
  } catch {
    // Synchronous throw from a partial implementation: same as unsupported.
  }
}

function openAuthDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open IndexedDB'));
  });
}

async function readLegacyIdbRecord(): Promise<StoredIdbDeviceRecord | null> {
  if (typeof indexedDB === 'undefined') return null;
  try {
    return await new Promise((resolve) => {
      const req = indexedDB.open(LEGACY_IDB_NAME, 1);
      let newlyCreated = false;
      req.onupgradeneeded = () => {
        newlyCreated = true;
        try {
          req.transaction?.abort();
        } catch {
          // Ignore abort errors
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        if (newlyCreated || !db.objectStoreNames.contains(IDB_STORE)) {
          db.close();
          resolve(null);
          return;
        }
        try {
          const tx = db.transaction(IDB_STORE, 'readonly');
          const store = tx.objectStore(IDB_STORE);
          const getReq = store.get(IDB_KEY);
          getReq.onsuccess = () => resolve((getReq.result as StoredIdbDeviceRecord) || null);
          getReq.onerror = () => resolve(null);
          tx.oncomplete = () => db.close();
          tx.onerror = () => db.close();
        } catch {
          db.close();
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

export async function readIdbRecord(): Promise<StoredIdbDeviceRecord | null> {
  try {
    const db = await openAuthDb();
    const primaryRecord = await new Promise<StoredIdbDeviceRecord | null>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const req = store.get(IDB_KEY);
      req.onsuccess = () => resolve((req.result as StoredIdbDeviceRecord) || null);
      req.onerror = () => reject(req.error);
      tx.oncomplete = () => db.close();
    });
    if (primaryRecord) return primaryRecord;

    const legacyRecord = await readLegacyIdbRecord();
    if (legacyRecord) {
      if (!isProdEnv() || legacyRecord.envMode === 'production') {
        await writeIdbRecord(legacyRecord);
        return legacyRecord;
      }
    }
    return null;
  } catch {
    return null;
  }
}

export async function writeIdbRecord(record: StoredIdbDeviceRecord): Promise<void> {
  try {
    const db = await openAuthDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      store.put(record);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
  } catch {
    // Graceful fallback when IndexedDB is restricted (e.g. private browsing quirks)
  }
}

export async function deriveDeviceIdFromJwk(jwk: JsonWebKey): Promise<string> {
  const canonical = JSON.stringify({
    crv: jwk.crv || 'P-256',
    kty: jwk.kty || 'EC',
    x: jwk.x || '',
    y: jwk.y || '',
  });
  const digest = await crypto.subtle.digest('SHA-256', utf8ToBytes(canonical) as BufferSource);
  return `dev-${bytesToBase64Url(new Uint8Array(digest)).slice(0, 26)}`;
}

export async function createFreshDeviceRecord(): Promise<StoredIdbDeviceRecord> {
  const now = new Date().toISOString();
  const envMode = isProdEnv() ? 'production' : 'demo';

  if (typeof window !== 'undefined' && window.crypto?.subtle) {
    try {
      const keyPair = await window.crypto.subtle.generateKey(
        { name: 'ECDSA', namedCurve: 'P-256' },
        false,
        ['sign', 'verify']
      );
      const publicKeyJwk = await window.crypto.subtle.exportKey('jwk', keyPair.publicKey);
      const deviceId = await deriveDeviceIdFromJwk(publicKeyJwk);
      return {
        key: 'primary',
        envMode,
        deviceId,
        publicKeyJwk,
        privateKey: keyPair.privateKey,
        publicKey: keyPair.publicKey,
        accountId: null,
        recoveryPhrase: null,
        username: null,
        legacyHandle: null,
        createdAt: now,
        updatedAt: now,
      };
    } catch {
      // Fall through to random ID fallback if WebCrypto ECDSA generation fails
    }
  }

  const fallbackId =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? `dev-${crypto.randomUUID().replace(/-/g, '').slice(0, 26)}`
      : `dev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

  return {
    key: 'primary',
    envMode,
    deviceId: fallbackId,
    publicKeyJwk: null,
    accountId: null,
    recoveryPhrase: null,
    username: null,
    legacyHandle: null,
    createdAt: now,
    updatedAt: now,
  };
}
