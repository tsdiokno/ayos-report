'use client';

import { sanitizeUsername } from './security';
import { isProdEnv } from './demoConfig';
import { bytesToBase64Url } from './utils';
import { getVerifySessionHeaders, getVerifySessionToken, setVerifySessionToken } from './verifySession';
import { computeLegacyAliasHash, isLegacyMigrationOpenClient } from './legacyAlias';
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
  /** Pre-migration handle awaiting the bridge (temporary; cleared once migrated). */
  legacyHandle: string | null;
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
  legacyHandle: null,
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
    cachedSnapshot.legacyHandle === next.legacyHandle &&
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
            legacyHandle: meta.legacyHandle || null,
            isLocked: Boolean(meta.accountId),
            initialized: true,
          });
        } else {
          setSnapshot({
            deviceId: '',
            accountId: null,
            username: null,
            recoveryPhrase: null,
            legacyHandle: null,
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
  legacyHandle: null,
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
        legacyHandle: meta.legacyHandle || null,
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
  username: string | null;
  legacyHandle: string | null;
  now?: string;
}): Promise<DeviceIdentitySnapshot | null> {
  if (!memoryKeyRecord) return null;
  const now = params.now || new Date().toISOString();
  memoryKeyRecord = {
    ...memoryKeyRecord,
    envMode: params.envMode,
    accountId: params.accountId,
    recoveryPhrase: params.recoveryPhrase,
    username: params.username,
    legacyHandle: params.legacyHandle,
    updatedAt: now,
  };
  await writeIdbRecord(memoryKeyRecord);
  writeLocalMeta({
    envMode: params.envMode,
    deviceId: memoryKeyRecord.deviceId,
    accountId: params.accountId,
    recoveryPhrase: params.recoveryPhrase,
    username: params.username,
    legacyHandle: params.legacyHandle,
    publicKeyJwk: memoryKeyRecord.publicKeyJwk,
    verifyToken: memoryKeyRecord.verifyToken ?? null,
    verifyExpiresAt: memoryKeyRecord.verifyExpiresAt ?? null,
  });
  const nextSnap: DeviceIdentitySnapshot = {
    deviceId: memoryKeyRecord.deviceId,
    accountId: params.accountId,
    username: params.username,
    recoveryPhrase: params.recoveryPhrase,
    legacyHandle: params.legacyHandle,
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
    username: record.username,
    legacyHandle: record.legacyHandle ?? null,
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

type LegacyMigrationOutcome =
  | { ok: true; accountId: string }
  | { ok: false; error: string };

async function callLegacyMigration(params: {
  legacyAliasHash: string;
  recoveryPublicKeyJwk: unknown;
}): Promise<LegacyMigrationOutcome> {
  try {
    const headers = await getSignedDeviceHeaders('POST', '/api/device/migrate-identity');
    const res = await fetch('/api/device/migrate-identity', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      credentials: 'same-origin',
      cache: 'no-store',
      body: JSON.stringify(params),
    });
    const data = (await res.json().catch(() => null)) as
      | { ok?: boolean; accountId?: string; error?: string }
      | null;
    if (res.ok && data?.accountId) return { ok: true, accountId: data.accountId };
    if (data?.error) return { ok: false, error: data.error };
    if (res.status === 403) return { ok: false, error: 'migration_closed' };
    return { ok: false, error: 'migration_failed' };
  } catch {
    return { ok: false, error: 'migration_network_failed' };
  }
}

type ProvisionedAccount = {
  accountId: string | null;
  recoveryPhrase: string | null;
  username: string | null;
  legacyHandle: string | null;
};

/**
 * Resolves (or provisions) this device's account.
 *
 * Order matters: an existing account is adopted; a device that still holds a pre-migration
 * handle first tries the legacy bridge (staying "pending" — never fresh-provisioned — when
 * the backfill has not run yet); only a device with no legacy handle, or one whose handle
 * expired at sunset, gets a fresh account.
 */
async function ensureAccountProvisioned(params: {
  serverAccountId: string | null;
}): Promise<ProvisionedAccount> {
  const rec = memoryKeyRecord;
  let accountId = params.serverAccountId || rec?.accountId || null;
  let recoveryPhrase = rec?.recoveryPhrase || null;
  let username = rec?.username || null;
  let legacyHandle = rec?.legacyHandle || null;

  // A pre-migration device has a legacy handle and no recovery phrase yet — it may already
  // carry a backfilled account id, so the missing phrase is the discriminator (the bridge is
  // what attaches the recovery key; adopting the account id first would skip that).
  if (!legacyHandle && username && !recoveryPhrase) {
    legacyHandle = username;
  }

  const mod = await import('./accountKey');

  if (legacyHandle && isLegacyMigrationOpenClient()) {
    if (!recoveryPhrase || !mod.isValidRecoveryPhrase(recoveryPhrase)) {
      recoveryPhrase = mod.generateRecoveryPhrase();
    }
    if (!username) username = mod.generateCosmeticHandle();
    try {
      const legacyAliasHash = await computeLegacyAliasHash(legacyHandle);
      if (legacyAliasHash) {
        const derived = await mod.deriveAccountKeyFromPhrase(recoveryPhrase);
        const result = await callLegacyMigration({
          legacyAliasHash,
          recoveryPublicKeyJwk: derived.publicKeyJwk,
        });
        if (result.ok) {
          return { accountId: result.accountId, recoveryPhrase, username, legacyHandle: null };
        }
        if (result.error === 'legacy_handle_not_found' || result.error === 'ambiguous_handle') {
          // Backfill not run yet, or a shared handle: stay pending, never overwrite the
          // legacy identity with a fresh account.
          return { accountId: null, recoveryPhrase, username, legacyHandle };
        }
        // migration_closed or another error: fall through (adopt the account or start fresh).
      }
    } catch {
      return { accountId: null, recoveryPhrase, username, legacyHandle };
    }
    legacyHandle = null;
  }

  if (accountId) {
    if (!username) username = mod.generateCosmeticHandle();
    return { accountId, recoveryPhrase, username, legacyHandle: null };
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
  return { accountId, recoveryPhrase, username, legacyHandle: null };
}

/**
 * Adopts an account restored through the legacy bridge or the recovery-phrase restore: sets
 * the account id + new recovery phrase locally (the device's own keypair is untouched).
 */
export async function adoptRestoredAccount(
  accountId: string,
  recoveryPhrase: string
): Promise<DeviceIdentitySnapshot | null> {
  await initDeviceAuth();
  const current = getDeviceIdentitySnapshot();
  const mod = await import('./accountKey');
  const username = current.username || mod.generateCosmeticHandle();
  const envMode = isProdEnv() ? 'production' : 'demo';
  return commitDeviceIdentityUpdate({
    envMode,
    accountId,
    recoveryPhrase,
    username,
    legacyHandle: null,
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
    const recoveredLegacy = staleDevWiped ? null : record?.legacyHandle || meta?.legacyHandle || null;

    if (!record) {
      record = await createFreshDeviceRecord();
      await writeIdbRecord(record);
    } else if (
      (!record.username && recoveredUsername) ||
      (!record.accountId && recoveredAccountId) ||
      (!record.recoveryPhrase && recoveredPhrase) ||
      (!record.legacyHandle && recoveredLegacy) ||
      !record.envMode
    ) {
      record = {
        ...record,
        envMode,
        accountId: record.accountId || recoveredAccountId || null,
        recoveryPhrase: record.recoveryPhrase || recoveredPhrase || null,
        legacyHandle: record.legacyHandle || recoveredLegacy || null,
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
      username: record.username,
      legacyHandle: record.legacyHandle ?? null,
      publicKeyJwk: record.publicKeyJwk,
      verifyToken: record.verifyToken ?? null,
      verifyExpiresAt: record.verifyExpiresAt ?? null,
    });

    setSnapshot({
      deviceId: record.deviceId,
      accountId: record.accountId,
      username: record.username,
      recoveryPhrase: record.recoveryPhrase,
      legacyHandle: record.legacyHandle ?? null,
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
              legacyHandle: null,
            })) || cachedSnapshot
          );
        }

        const provisioned = await ensureAccountProvisioned({
          serverAccountId: data.accountId ?? null,
        });
        if (
          provisioned.accountId !== record.accountId ||
          provisioned.recoveryPhrase !== record.recoveryPhrase ||
          provisioned.username !== record.username ||
          (provisioned.legacyHandle ?? null) !== (record.legacyHandle ?? null)
        ) {
          const committed = await commitDeviceIdentityUpdate({
            envMode,
            accountId: provisioned.accountId,
            recoveryPhrase: provisioned.recoveryPhrase,
            username: provisioned.username,
            legacyHandle: provisioned.legacyHandle,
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
    legacyHandle: current.legacyHandle,
  });
  if (committed) {
    return committed;
  }

  const fallbackSnap: DeviceIdentitySnapshot = { ...current, username: clean };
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
