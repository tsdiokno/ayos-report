import { sanitizeUsername } from './security';
import { isProdEnv } from './demoConfig';
import { bytesToBase64Url } from './utils';
import { getVerifySessionHeaders, getVerifySessionToken, setVerifySessionToken } from './verifySession';
import {
  clearLocalMeta,
  createFreshDeviceRecord,
  LS_META_KEY,
  readIdbRecord,
  readLocalMeta,
  requestPersistentStorage,
  StoredIdbDeviceRecord,
  utf8ToBytes,
  writeIdbRecord,
  writeLocalMeta,
} from './deviceAuthStorage';

export interface DeviceIdentitySnapshot {
  deviceId: string;
  username: string | null;
  lockedAt: string | null;
  isLocked: boolean;
  initialized: boolean;
}

const listeners = new Set<() => void>();

function notifyDeviceListeners() {
  listeners.forEach((cb) => {
    try {
      cb();
    } catch (err) {
      console.error('Device auth listener error:', err);
    }
  });
}

let cachedSnapshot: DeviceIdentitySnapshot = {
  deviceId: '',
  username: null,
  lockedAt: null,
  isLocked: false,
  initialized: false,
};

let memoryKeyRecord: StoredIdbDeviceRecord | null = null;
let initPromise: Promise<DeviceIdentitySnapshot> | null = null;

function setSnapshot(next: DeviceIdentitySnapshot) {
  if (
    cachedSnapshot.deviceId === next.deviceId &&
    cachedSnapshot.username === next.username &&
    cachedSnapshot.lockedAt === next.lockedAt &&
    cachedSnapshot.isLocked === next.isLocked &&
    cachedSnapshot.initialized === next.initialized
  ) {
    return;
  }
  cachedSnapshot = next;
  notifyDeviceListeners();
}

export function subscribeDeviceIdentity(callback: () => void): () => void {
  listeners.add(callback);
  if (typeof window !== 'undefined') {
    const onStorage = (e: StorageEvent) => {
      if (e.key === LS_META_KEY) {
        const meta = readLocalMeta();
        if (meta?.deviceId) {
          const clean = meta.username ? sanitizeUsername(meta.username) || null : null;
          setSnapshot({
            deviceId: meta.deviceId,
            username: clean,
            lockedAt: meta.lockedAt || null,
            isLocked: Boolean(clean),
            initialized: true,
          });
        } else {
          setSnapshot({
            deviceId: '',
            username: null,
            lockedAt: null,
            isLocked: false,
            initialized: false,
          });
        }
      }
    };
    window.addEventListener('storage', onStorage);
    return () => {
      listeners.delete(callback);
      window.removeEventListener('storage', onStorage);
    };
  }
  return () => {
    listeners.delete(callback);
  };
}

const SERVER_SNAPSHOT: DeviceIdentitySnapshot = {
  deviceId: '',
  username: null,
  lockedAt: null,
  isLocked: false,
  initialized: false,
};

export function getDeviceIdentitySnapshot(): DeviceIdentitySnapshot {
  if (typeof window === 'undefined') return SERVER_SNAPSHOT;
  if (!cachedSnapshot.initialized) {
    const meta = readLocalMeta();
    if (meta?.deviceId) {
      const clean = meta.username ? sanitizeUsername(meta.username) || null : null;
      cachedSnapshot = {
        deviceId: meta.deviceId,
        username: clean,
        lockedAt: meta.lockedAt || null,
        isLocked: Boolean(clean),
        initialized: true,
      };
    }
  }
  return cachedSnapshot;
}

export function getDeviceIdentityServerSnapshot(): DeviceIdentitySnapshot {
  return SERVER_SNAPSHOT;
}

export function getActiveDeviceIdSync(): string | null {
  if (memoryKeyRecord?.deviceId) {
    if (isProdEnv() && memoryKeyRecord.envMode !== 'production') {
      memoryKeyRecord = null;
    } else {
      return memoryKeyRecord.deviceId;
    }
  }
  const snap = getDeviceIdentitySnapshot();
  return snap.deviceId || null;
}

async function commitDeviceIdentityUpdate(params: {
  envMode: 'production' | 'demo';
  username: string | null;
  lockedAt: string | null;
  now?: string;
}): Promise<DeviceIdentitySnapshot | null> {
  if (!memoryKeyRecord) return null;
  const now = params.now || new Date().toISOString();
  memoryKeyRecord = {
    ...memoryKeyRecord,
    envMode: params.envMode,
    username: params.username,
    lockedAt: params.lockedAt,
    updatedAt: now,
  };
  await writeIdbRecord(memoryKeyRecord);
  writeLocalMeta({
    envMode: params.envMode,
    deviceId: memoryKeyRecord.deviceId,
    username: params.username,
    lockedAt: params.lockedAt,
    publicKeyJwk: memoryKeyRecord.publicKeyJwk,
    verifyToken: memoryKeyRecord.verifyToken ?? null,
    verifyExpiresAt: memoryKeyRecord.verifyExpiresAt ?? null,
  });
  const nextSnap: DeviceIdentitySnapshot = {
    deviceId: memoryKeyRecord.deviceId,
    username: params.username,
    lockedAt: params.lockedAt,
    isLocked: Boolean(params.username),
    initialized: true,
  };
  setSnapshot(nextSnap);
  return nextSnap;
}

/**
 * Mirrors the durable human-verification credential into IndexedDB and the local
 * meta record, so a cleared `localStorage` (or a cleared cookie) can still restore
 * the very same device verification.
 */
async function persistVerifyCredential(token: string, expiresAt?: number): Promise<void> {
  const record = memoryKeyRecord;
  if (!record) return;
  record.verifyToken = token;
  record.verifyExpiresAt = expiresAt ?? null;
  memoryKeyRecord = record;
  await writeIdbRecord(record);
  writeLocalMeta({
    envMode: record.envMode || (isProdEnv() ? 'production' : 'demo'),
    deviceId: record.deviceId,
    username: record.username,
    lockedAt: record.lockedAt,
    publicKeyJwk: record.publicKeyJwk,
    verifyToken: token,
    verifyExpiresAt: expiresAt ?? null,
  });
}

export async function initDeviceAuth(): Promise<DeviceIdentitySnapshot> {
  if (typeof window === 'undefined') return SERVER_SNAPSHOT;
  if (initPromise) return initPromise;

  // Once per page load: ask the browser not to evict the device identity and its mirrors.
  requestPersistentStorage();

  initPromise = (async () => {
    const isProd = isProdEnv();
    const envMode = isProd ? 'production' : 'demo';
    const meta = readLocalMeta();
    let record = memoryKeyRecord || (await readIdbRecord());

    // Restore the durable verification credential from whichever storage layer survived.
    // localStorage is the primary carrier; IndexedDB and the local meta mirror are backups.
    if (!getVerifySessionToken()) {
      const mirrorToken = record?.verifyToken || meta?.verifyToken || '';
      const mirrorExpiresAt = record?.verifyExpiresAt ?? meta?.verifyExpiresAt ?? undefined;
      if (mirrorToken) {
        setVerifySessionToken({ token: mirrorToken, expiresAt: mirrorExpiresAt ?? undefined });
      }
    }

    // Auto-reset stale dev/untagged IndexedDB identity in production so old dev aliases never leak
    let staleDevWiped = false;
    if (isProd && record && record.envMode !== 'production') {
      record = null;
      memoryKeyRecord = null;
      staleDevWiped = true;
      clearLocalMeta();
    }

    // Recover or preserve username across storage layers within the same environment mode
    let recoveredUsername = staleDevWiped
      ? ''
      : (record?.username ? sanitizeUsername(record.username) : '') ||
        (meta?.username ? sanitizeUsername(meta.username) : '') ||
        '';
    const recoveredLockedAt = staleDevWiped ? null : record?.lockedAt || meta?.lockedAt || null;

    if (!record) {
      record = await createFreshDeviceRecord(recoveredUsername || null, recoveredLockedAt);
      await writeIdbRecord(record);
    } else if ((!record.username && recoveredUsername) || !record.envMode) {
      record = {
        ...record,
        envMode,
        username: record.username || recoveredUsername || null,
        lockedAt: record.lockedAt || (recoveredUsername ? recoveredLockedAt || new Date().toISOString() : null),
        updatedAt: new Date().toISOString(),
      };
      await writeIdbRecord(record);
    }

    memoryKeyRecord = record;
    writeLocalMeta({
      envMode,
      deviceId: record.deviceId,
      username: record.username,
      lockedAt: record.lockedAt,
      publicKeyJwk: record.publicKeyJwk,
      verifyToken: record.verifyToken ?? null,
      verifyExpiresAt: record.verifyExpiresAt ?? null,
    });

    setSnapshot({
      deviceId: record.deviceId,
      username: record.username,
      lockedAt: record.lockedAt,
      isLocked: Boolean(record.username),
      initialized: true,
    });

    // Reconcile silently with HttpOnly cookie / server device registry. The durable
    // verification credential rides along so a cleared cookie heals itself here, and a
    // half-spent credential is slid forward without an extra request.
    try {
      const headers = await getSignedDeviceHeaders('GET', '/api/device/session');
      const res = await fetch('/api/device/session', {
        method: 'GET',
        headers: { ...headers, ...getVerifySessionHeaders() },
        credentials: 'same-origin',
        cache: 'no-store',
      });
      if (res.ok) {
        const data = (await res.json()) as {
          deviceId?: string;
          username?: string | null;
          lockedAt?: string | null;
          invalidatedDevSession?: boolean;
          verifySessionToken?: string;
          verifySessionExpiresAt?: number;
        };

        if (data.verifySessionToken) {
          setVerifySessionToken({
            token: data.verifySessionToken,
            expiresAt: data.verifySessionExpiresAt,
          });
          await persistVerifyCredential(data.verifySessionToken, data.verifySessionExpiresAt);
        }

        if (isProd && data.invalidatedDevSession) {
          recoveredUsername = '';
          return (
            (await commitDeviceIdentityUpdate({
              envMode: 'production',
              username: null,
              lockedAt: null,
            })) || cachedSnapshot
          );
        }

        const serverUser = data.username ? sanitizeUsername(data.username) : '';
        if (serverUser && (!memoryKeyRecord.username || memoryKeyRecord.username !== serverUser)) {
          // Server-bound username is authoritative once locked
          const lockedAt = data.lockedAt || new Date().toISOString();
          await commitDeviceIdentityUpdate({
            envMode,
            username: serverUser,
            lockedAt,
          });
        } else if (!serverUser && recoveredUsername) {
          // Sync locally locked username back up to server session cookie if needed
          const syncHeaders = await getSignedDeviceHeaders('POST', '/api/device/session');
          await fetch('/api/device/session', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...syncHeaders,
            },
            credentials: 'same-origin',
            body: JSON.stringify({ username: recoveredUsername }),
          }).catch(() => {});
        }
      }
    } catch {
      // Offline / transient server unavailability stays non-blocking
    }

    return cachedSnapshot;
  })();

  return initPromise;
}

/**
 * Silently and permanently binds a username to this device once the user makes any submission
 * containing a valid username. Never overwrites an already-locked username.
 */
export async function bindDeviceUsernameOnSubmit(
  candidateUsername?: string | null
): Promise<DeviceIdentitySnapshot> {
  const current = await initDeviceAuth();
  if (current.isLocked && current.username) {
    return current;
  }

  const clean = sanitizeUsername(candidateUsername);
  if (!clean) {
    return current;
  }

  const envMode = isProdEnv() ? 'production' : 'demo';
  const now = new Date().toISOString();
  const committed = await commitDeviceIdentityUpdate({
    envMode,
    username: clean,
    lockedAt: now,
    now,
  });
  if (committed) {
    return committed;
  }

  const fallbackSnap: DeviceIdentitySnapshot = {
    deviceId: current.deviceId,
    username: clean,
    lockedAt: now,
    isLocked: true,
    initialized: true,
  };
  setSnapshot(fallbackSnap);
  return fallbackSnap;
}

/**
 * Generates cryptographic ECDSA P-256 Proof-of-Possession headers for server verification.
 */
export async function getSignedDeviceHeaders(
  method: string,
  path: string
): Promise<Record<string, string>> {
  if (typeof window === 'undefined') return {};

  const isProd = isProdEnv();
  if (memoryKeyRecord && isProd && memoryKeyRecord.envMode !== 'production') {
    memoryKeyRecord = null;
  }

  if (!memoryKeyRecord) {
    const existing = await readIdbRecord();
    if (existing && (!isProd || existing.envMode === 'production')) {
      memoryKeyRecord = existing;
    } else {
      memoryKeyRecord = await createFreshDeviceRecord();
      await writeIdbRecord(memoryKeyRecord);
    }
  }

  const record = memoryKeyRecord;
  const timestamp = String(Date.now());
  const nonceBytes = new Uint8Array(12);
  window.crypto.getRandomValues(nonceBytes);
  const nonce = bytesToBase64Url(nonceBytes);

  const headers: Record<string, string> = {
    'X-CivicReporter-Device-Id': record.deviceId,
    'X-CivicReporter-Timestamp': timestamp,
    'X-CivicReporter-Nonce': nonce,
  };

  if (record.privateKey && record.publicKeyJwk && window.crypto?.subtle) {
    try {
      const canonicalPayload = `CIVICREPORTER_AUTH_V1\n${method.toUpperCase()}\n${path}\n${record.deviceId}\n${timestamp}\n${nonce}`;
      const sigBuffer = await window.crypto.subtle.sign(
        { name: 'ECDSA', hash: 'SHA-256' },
        record.privateKey,
        utf8ToBytes(canonicalPayload) as BufferSource
      );
      const pubKeyB64 = bytesToBase64Url(utf8ToBytes(JSON.stringify(record.publicKeyJwk)));
      headers['X-CivicReporter-Device-PubKey'] = pubKeyB64;
      headers['X-CivicReporter-Signature'] = bytesToBase64Url(new Uint8Array(sigBuffer));
    } catch {
      // Fallback to deviceId + HttpOnly cookie auth if signing fails
    }
  }

  return headers;
}
