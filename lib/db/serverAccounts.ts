/**
 * Account identity persistence: a recovery-phrase-derived public key keyed by an opaque
 * account id. Nothing readable is stored here — the phrase and any display handle stay on
 * the device, and the account id is the only token that crosses into report/state records.
 */
import crypto from 'node:crypto';
import type { AccountRecord } from '../types';
import {
  canonicalAccountPublicJwk,
  type AccountPublicJwk,
} from '../accountKeyCanonical';
import { assertHostedPersistenceReady, getSupabaseClient } from './supabaseMappers';
import { isSupabaseConfigured } from './supabaseStore';
import { loadStateFromDisk, persistStateToDisk, withDbLock } from './serverLocalIo';

export type RegisterAccountResult =
  | { ok: true; accountId: string }
  | { ok: false; status: 400 | 503; error: string };

function newAccountId(): string {
  return `acct-${crypto.randomUUID()}`;
}

function isMissingAccountsTable(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return (
    error.code === '42P01' ||
    error.code === 'PGRST205' ||
    (error.message || '').toLowerCase().includes('accounts')
  );
}

interface DbAccountRow {
  account_id: string;
  key_x?: string | null;
  key_y?: string | null;
  public_key_jwk?: JsonWebKey | null;
  created_at?: string | null;
  updated_at?: string | null;
}

function fromDbAccountRow(row: DbAccountRow): AccountRecord {
  const stored =
    row.public_key_jwk && typeof row.public_key_jwk === 'object' ? row.public_key_jwk : null;
  const publicKeyJwk =
    stored?.x && stored?.y
      ? canonicalAccountPublicJwk(stored as AccountPublicJwk)
      : canonicalAccountPublicJwk({
          kty: 'EC',
          crv: 'P-256',
          x: row.key_x || '',
          y: row.key_y || '',
        });
  return {
    accountId: row.account_id,
    publicKeyJwk,
    createdAt: row.created_at || '',
    updatedAt: row.updated_at || '',
  };
}

async function findSupabaseAccountByKey(jwk: AccountPublicJwk): Promise<AccountRecord | null> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('accounts')
    .select('*')
    .eq('key_x', jwk.x)
    .eq('key_y', jwk.y)
    .maybeSingle();
  if (error) {
    if (isMissingAccountsTable(error)) return null;
    throw new Error(`Supabase account lookup failed: ${error.message}`);
  }
  return data ? fromDbAccountRow(data as DbAccountRow) : null;
}

async function linkSupabaseDeviceToAccount(deviceId: string, accountId: string): Promise<void> {
  const supabase = getSupabaseClient();
  const { error } = await supabase
    .from('device_identities')
    .update({ account_id: accountId, updated_at: new Date().toISOString() })
    .eq('device_id', deviceId);
  if (error) {
    throw new Error(`Supabase device account link failed: ${error.message}`);
  }
}

async function findAccountByPublicKey(
  jwk: AccountPublicJwk
): Promise<AccountRecord | null> {
  if (isSupabaseConfigured()) return findSupabaseAccountByKey(jwk);
  assertHostedPersistenceReady();
  const state = await loadStateFromDisk();
  const match = Object.values(state.accounts || {}).find(
    (account) => account.publicKeyJwk?.x === jwk.x && account.publicKeyJwk?.y === jwk.y
  );
  return match || null;
}

/**
 * Creates the account for this public key (or reuses an existing one) and links the device
 * to it. Idempotent: registering the same key again returns the same account id.
 */
export async function registerAccountForDevice(params: {
  deviceId: string;
  publicKeyJwk: AccountPublicJwk;
}): Promise<RegisterAccountResult> {
  const publicKeyJwk = canonicalAccountPublicJwk(params.publicKeyJwk);

  if (isSupabaseConfigured()) {
    let account = await findSupabaseAccountByKey(publicKeyJwk);
    if (!account) {
      const now = new Date().toISOString();
      const accountId = newAccountId();
      const supabase = getSupabaseClient();
      const { error } = await supabase.from('accounts').insert({
        account_id: accountId,
        key_x: publicKeyJwk.x,
        key_y: publicKeyJwk.y,
        public_key_jwk: publicKeyJwk,
        created_at: now,
        updated_at: now,
      });
      if (error && error.code === '23505') {
        account = await findSupabaseAccountByKey(publicKeyJwk);
      } else if (error) {
        if (isMissingAccountsTable(error)) {
          return { ok: false, status: 503, error: 'Account storage is not available yet.' };
        }
        throw new Error(`Supabase account insert failed: ${error.message}`);
      } else {
        account = { accountId, publicKeyJwk, createdAt: now, updatedAt: now };
      }
    }
    if (!account) {
      return { ok: false, status: 503, error: 'Unable to provision account.' };
    }
    await linkSupabaseDeviceToAccount(params.deviceId, account.accountId);
    return { ok: true, accountId: account.accountId };
  }

  assertHostedPersistenceReady();
  return withDbLock(async () => {
    const state = await loadStateFromDisk();
    if (!state.accounts) state.accounts = {};
    if (!state.deviceIdentities) state.deviceIdentities = {};

    let account = Object.values(state.accounts).find(
      (row) => row.publicKeyJwk?.x === publicKeyJwk.x && row.publicKeyJwk?.y === publicKeyJwk.y
    );
    const now = new Date().toISOString();
    if (!account) {
      const accountId = newAccountId();
      account = { accountId, publicKeyJwk, createdAt: now, updatedAt: now };
      state.accounts[accountId] = account;
    }

    const device = state.deviceIdentities[params.deviceId];
    if (device && device.accountId !== account.accountId) {
      state.deviceIdentities[params.deviceId] = {
        ...device,
        accountId: account.accountId,
        updatedAt: now,
      };
    }
    state.updatedAt = now;
    await persistStateToDisk(state);
    return { ok: true, accountId: account.accountId };
  });
}

/**
 * Re-attaches a device to the account whose public key it proved possession of. Returns
 * `null` when no account exists for that key (the caller answers 422).
 */
export async function restoreAccountForDevice(params: {
  deviceId: string;
  publicKeyJwk: AccountPublicJwk;
}): Promise<{ accountId: string } | null> {
  const publicKeyJwk = canonicalAccountPublicJwk(params.publicKeyJwk);
  const account = await findAccountByPublicKey(publicKeyJwk);
  if (!account) return null;

  if (isSupabaseConfigured()) {
    await linkSupabaseDeviceToAccount(params.deviceId, account.accountId);
    return { accountId: account.accountId };
  }

  assertHostedPersistenceReady();
  return withDbLock(async () => {
    const state = await loadStateFromDisk();
    if (!state.deviceIdentities) state.deviceIdentities = {};
    const now = new Date().toISOString();
    const device = state.deviceIdentities[params.deviceId];
    if (device) {
      state.deviceIdentities[params.deviceId] = {
        ...device,
        accountId: account.accountId,
        updatedAt: now,
      };
      state.updatedAt = now;
      await persistStateToDisk(state);
    }
    return { accountId: account.accountId };
  });
}
