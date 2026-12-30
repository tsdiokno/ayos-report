'use client';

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
  /** Opaque account id linked to this device; null until provisioned/restored. */
  accountId: string | null;
  /** Local-only cosmetic handle; never sent as an identity. */
  username: string | null;
  /** The saved account recovery phrase (local only; the user's backup). */
  recoveryPhrase: string | null;
  /** True when a phrase was just generated and the citizen has not confirmed saving it. */
  recoveryBackupPending: boolean;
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
  accountId: null,
  username: null,
  recoveryPhrase: null,
  recoveryBackupPending: false,
  isLocked: false,
  initialized: false,
};

let memoryKeyRecord: StoredIdbDeviceRecord | null = null;
let initPromise: Promise<DeviceIdentitySnapshot> | null = null;

function setSnapshot(next: DeviceIdentitySnapshot) {
  if (
    cachedSnapshot.deviceId === next.deviceId &&
    cachedSnapshot.accountId === next.accountId &&
    cachedSnapshot.username === next.username &&
    cachedSnapshot.recoveryPhrase === next.recoveryPhrase &&
    cachedSnapshot.recoveryBackupPending === next.recoveryBackupPending &&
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
            accountId: meta.accountId || null,
            username: clean,
            recoveryPhrase: meta.recoveryPhrase || null,
            recoveryBackupPending:
              Boolean(meta.recoveryPhrase) && meta.recoveryBackupAcknowledged === false,
            isLocked: Boolean(meta.accountId),
            initialized: true,
          });
        } else {
          setSnapshot({
            deviceId: '',
            accountId: null,
            username: null,
            recoveryPhrase: null,
            recoveryBackupPending: false,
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
  accountId: null,
  username: null,
  recoveryPhrase: null,
  recoveryBackupPending: false,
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
        accountId: meta.accountId || null,
        username: clean,
        recoveryPhrase: meta.recoveryPhrase || null,
        recoveryBackupPending:
          Boolean(meta.recoveryPhrase) && meta.recoveryBackupAcknowledged === false,
        isLocked: Boolean(meta.accountId),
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
  accountId: string | null;
  recoveryPhrase: string | null;
  recoveryBackupAcknowledged?: boolean;
  username: string | null;
  now?: string;
}): Promise<DeviceIdentitySnapshot | null> {
  if (!memoryKeyRecord) return null;
  const now = params.now || new Date().toISOString();
  const phraseChanged = params.recoveryPhrase !== memoryKeyRecord.recoveryPhrase;
  const recoveryBackupAcknowledged =
    params.recoveryBackupAcknowledged ??
    (phraseChanged ? false : Boolean(memoryKeyRecord.recoveryBackupAcknowledged));
  memoryKeyRecord = {
    ...memoryKeyRecord,
    envMode: params.envMode,
    accountId: params.accountId,
    recoveryPhrase: params.recoveryPhrase,
    recoveryBackupAcknowledged,
    username: params.username,
    updatedAt: now,
  };
  await writeIdbRecord(memoryKeyRecord);
  writeLocalMeta({
    envMode: params.envMode,
    deviceId: memoryKeyRecord.deviceId,
    accountId: params.accountId,
    recoveryPhrase: params.recoveryPhrase,
    recoveryBackupAcknowledged,
    username: params.username,
    publicKeyJwk: memoryKeyRecord.publicKeyJwk,
    verifyToken: memoryKeyRecord.verifyToken ?? null,
    verifyExpiresAt: memoryKeyRecord.verifyExpiresAt ?? null,
  });
  const nextSnap: DeviceIdentitySnapshot = {
    deviceId: memoryKeyRecord.deviceId,
    accountId: params.accountId,
    username: params.username,
    recoveryPhrase: params.recoveryPhrase,
    recoveryBackupPending: Boolean(params.recoveryPhrase) && !recoveryBackupAcknowledged,
    isLocked: Boolean(params.accountId),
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
    accountId: record.accountId,
    recoveryPhrase: record.recoveryPhrase,
    recoveryBackupAcknowledged: record.recoveryBackupAcknowledged,
    username: record.username,
    publicKeyJwk: record.publicKeyJwk,
    verifyToken: token,
    verifyExpiresAt: expiresAt ?? null,
  });
}

async function registerAccountKey(publicKeyJwk: unknown): Promise<string | null> {
  try {
    const headers = await getSignedDeviceHeaders('POST', '/api/device/account');
    const res = await fetch('/api/device/account', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      credentials: 'same-origin',
      cache: 'no-store',
      body: JSON.stringify({ publicKeyJwk }),
    });
    if (!res.ok) return null;
    const data = (await res.json().catch(() => null)) as { accountId?: string } | null;
    return data?.accountId || null;
  } catch {
    return null;
  }
}

type ProvisionedAccount = {
  accountId: string | null;
  recoveryPhrase: string | null;
  username: string | null;
};

/**
 * Resolves (or provisions) this device's account: an existing account is adopted; otherwise
 * the device generates a recovery phrase, derives the account public key and registers it.
 */
async function ensureAccountProvisioned(params: {
  serverAccountId: string | null;
}): Promise<ProvisionedAccount> {
  const rec = memoryKeyRecord;
  let accountId = params.serverAccountId || rec?.accountId || null;
  let recoveryPhrase = rec?.recoveryPhrase || null;
  let username = rec?.username || null;

  const mod = await import('./accountKey');

  if (accountId) {
    if (!username) username = mod.generateCosmeticHandle();
    return { accountId, recoveryPhrase, username };
  }

  if (!recoveryPhrase || !mod.isValidRecoveryPhrase(recoveryPhrase)) {
    recoveryPhrase = mod.generateRecoveryPhrase();
  }
  if (!username) username = mod.generateCosmeticHandle();

  try {
    const derived = await mod.deriveAccountKeyFromPhrase(recoveryPhrase);
    accountId = await registerAccountKey(derived.publicKeyJwk);
  } catch {
    accountId = null;
  }
  return { accountId, recoveryPhrase, username };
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

    // Auto-reset stale dev/untagged IndexedDB identity in production so old dev identities never leak.
    let staleDevWiped = false;
    if (isProd && record && record.envMode !== 'production') {
      record = null;
      memoryKeyRecord = null;
      staleDevWiped = true;
      clearLocalMeta();
    }

    const recoveredUsername = staleDevWiped
      ? null
      : (record?.username ? sanitizeUsername(record.username) || null : null) ||
        (meta?.username ? sanitizeUsername(meta.username) || null : null);
    const recoveredAccountId = staleDevWiped ? null : record?.accountId || meta?.accountId || null;
    const recoveredPhrase = staleDevWiped ? null : record?.recoveryPhrase || meta?.recoveryPhrase || null;
    const recoveredBackupAcknowledged = staleDevWiped
      ? undefined
      : record?.recoveryBackupAcknowledged ?? meta?.recoveryBackupAcknowledged;

    if (!record) {
      record = await createFreshDeviceRecord();
      await writeIdbRecord(record);
    } else if (
      (!record.username && recoveredUsername) ||
      (!record.accountId && recoveredAccountId) ||
      (!record.recoveryPhrase && recoveredPhrase) ||
      (record.recoveryBackupAcknowledged === undefined &&
        recoveredBackupAcknowledged !== undefined) ||
      !record.envMode
    ) {
      record = {
        ...record,
        envMode,
        accountId: record.accountId || recoveredAccountId || null,
        recoveryPhrase: record.recoveryPhrase || recoveredPhrase || null,
        recoveryBackupAcknowledged:
          record.recoveryBackupAcknowledged ?? recoveredBackupAcknowledged,
        username: record.username || recoveredUsername || null,
        updatedAt: new Date().toISOString(),
      };
      await writeIdbRecord(record);
    }

    memoryKeyRecord = record;
    writeLocalMeta({
      envMode,
      deviceId: record.deviceId,
      accountId: record.accountId,
      recoveryPhrase: record.recoveryPhrase,
      recoveryBackupAcknowledged: record.recoveryBackupAcknowledged,
      username: record.username,
      publicKeyJwk: record.publicKeyJwk,
      verifyToken: record.verifyToken ?? null,
      verifyExpiresAt: record.verifyExpiresAt ?? null,
    });

    setSnapshot({
      deviceId: record.deviceId,
      accountId: record.accountId,
      username: record.username,
      recoveryPhrase: record.recoveryPhrase,
      recoveryBackupPending:
        Boolean(record.recoveryPhrase) && record.recoveryBackupAcknowledged === false,
      isLocked: Boolean(record.accountId),
      initialized: true,
    });

    // Reconcile silently with HttpOnly cookie / server device registry, then ensure this
    // device is attached to an account (provisioning a fresh recovery phrase when needed).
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
          accountId?: string | null;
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
          return (
            (await commitDeviceIdentityUpdate({
              envMode: 'production',
              accountId: null,
              recoveryPhrase: null,
              username: null,
            })) || cachedSnapshot
          );
        }

        const provisioned = await ensureAccountProvisioned({
          serverAccountId: data.accountId ?? null,
        });
        if (
          provisioned.accountId !== record.accountId ||
          provisioned.recoveryPhrase !== record.recoveryPhrase ||
          provisioned.username !== record.username
        ) {
          const committed = await commitDeviceIdentityUpdate({
            envMode,
            accountId: provisioned.accountId,
            recoveryPhrase: provisioned.recoveryPhrase,
            username: provisioned.username,
          });
          if (committed) return committed;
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
 * Sets a local cosmetic handle on first submission when none exists yet. Never sent as an
 * identity — the server derives no name and stores nothing readable.
 */
export async function bindDeviceUsernameOnSubmit(
  candidateUsername?: string | null
): Promise<DeviceIdentitySnapshot> {
  const current = await initDeviceAuth();
  if (current.username) {
    return current;
  }

  const clean = sanitizeUsername(candidateUsername);
  if (!clean) {
    return current;
  }

  const envMode = isProdEnv() ? 'production' : 'demo';
  const committed = await commitDeviceIdentityUpdate({
    envMode,
    accountId: current.accountId,
    recoveryPhrase: current.recoveryPhrase,
    username: clean,
  });
  if (committed) {
    return committed;
  }

  const fallbackSnap: DeviceIdentitySnapshot = { ...current, username: clean };
  setSnapshot(fallbackSnap);
  return fallbackSnap;
}

/**
 * Marks the current recovery phrase as saved by the citizen. Cleared automatically when a
 * new phrase is committed, so the backup sheet opens once per generated phrase.
 */
export async function acknowledgeRecoveryBackup(): Promise<void> {
  if (typeof window === 'undefined') return;
  const current = getDeviceIdentitySnapshot();
  if (!current.recoveryPhrase) return;
  if (!memoryKeyRecord) await initDeviceAuth();
  const envMode = isProdEnv() ? 'production' : 'demo';
  const committed = await commitDeviceIdentityUpdate({
    envMode,
    accountId: current.accountId,
    recoveryPhrase: current.recoveryPhrase,
    recoveryBackupAcknowledged: true,
    username: current.username,
  });
  if (!committed) {
    setSnapshot({ ...current, recoveryBackupPending: false });
  }
}

/**
 * Restores an existing account onto this device: derives the account keypair from the
 * recovery phrase, signs the restore payload, and links the device to the matching account.
 * The phrase is validated locally first; only its derived public key crosses the wire.
 */
export async function restoreAccountFromPhrase(
  phrase: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (typeof window === 'undefined') return { ok: false, error: 'unavailable' };
  const mod = await import('./accountKey');
  const tokens = mod.normalizeRecoveryPhrase(phrase);
  if (tokens.length === 0) return { ok: false, error: 'invalid_phrase' };
  const canonicalPhrase = tokens.join(' ');

  let derived: import('./accountKey').DerivedAccountKey;
  try {
    derived = await mod.deriveAccountKeyFromPhrase(canonicalPhrase);
  } catch {
    return { ok: false, error: 'invalid_phrase' };
  }

  const timestamp = String(Date.now());
  const nonceBytes = new Uint8Array(12);
  window.crypto.getRandomValues(nonceBytes);
  const nonce = bytesToBase64Url(nonceBytes);
  const signed = await mod.signAccountAuth({
    method: 'POST',
    path: '/api/device/account/restore',
    derived,
    timestamp,
    nonce,
  });

  let res: Response;
  try {
    const headers = await getSignedDeviceHeaders('POST', '/api/device/account/restore');
    res = await fetch('/api/device/account/restore', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...headers,
        ...getVerifySessionHeaders(),
      },
      credentials: 'same-origin',
      cache: 'no-store',
      body: JSON.stringify({
        publicKeyJwk: signed.publicKeyJwk,
        timestamp: signed.timestamp,
        nonce: signed.nonce,
        signature: signed.signature,
      }),
    });
  } catch {
    return { ok: false, error: 'network_error' };
  }

  const data = (await res.json().catch(() => null)) as {
    ok?: boolean;
    accountId?: string;
    error?: string;
  } | null;
  if (!res.ok || !data?.ok || !data.accountId) {
    return { ok: false, error: data?.error || 'restore_failed' };
  }

  const current = await initDeviceAuth();
  const envMode = isProdEnv() ? 'production' : 'demo';
  const username = current.username || mod.generateCosmeticHandle();
  const committed = await commitDeviceIdentityUpdate({
    envMode,
    accountId: data.accountId,
    recoveryPhrase: canonicalPhrase,
    recoveryBackupAcknowledged: true,
    username,
  });
  if (!committed) return { ok: false, error: 'restore_failed' };
  return { ok: true };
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
