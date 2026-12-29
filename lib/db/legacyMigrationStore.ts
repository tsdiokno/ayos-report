/**
 * Storage side of the temporary legacy-handle migration bridge: finds the device row that
 * owns a `legacy_alias_hash`, attaches the new recovery public key to that account, links
 * the calling device, and clears the single-use hash. Hosted-Supabase only — the local
 * fallback store holds fresh identities only and never has a legacy hash to match.
 */
import crypto from 'node:crypto';
import { canonicalAccountPublicJwk, type AccountPublicJwk } from '../accountKeyCanonical';
import { assertHostedPersistenceReady, getSupabaseClient } from './supabaseMappers';
import { isSupabaseConfigured } from './supabaseStore';

type CompleteLegacyMigrationResult =
  | { ok: true; accountId: string }
  | { ok: false; status: 409 | 422 | 503; error: string };

function isMissingLegacyColumn(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  const msg = (error.message || '').toLowerCase();
  return error.code === '42703' || error.code === 'PGRST204' || msg.includes('legacy_alias_hash');
}

/** Device ids whose legacy handle matches the stored (peppered) hash. */
export async function findLegacyAliasOwners(storedHash: string): Promise<string[]> {
  if (!isSupabaseConfigured()) {
    assertHostedPersistenceReady();
    return [];
  }
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('device_identities')
    .select('device_id')
    .eq('legacy_alias_hash', storedHash)
    .limit(8);
  if (error) {
    if (isMissingLegacyColumn(error)) return [];
    throw new Error(`Supabase legacy alias lookup failed: ${error.message}`);
  }
  return (data || [])
    .map((row) => (row as { device_id?: string }).device_id || '')
    .filter((id): id is string => Boolean(id));
}

/**
 * Completes a legacy migration for a single-owner handle: attaches `recoveryPublicKeyJwk` to
 * the owning account, links the calling device to it, and nulls the hash so the handle can
 * only be migrated once.
 */
export async function completeLegacyMigration(params: {
  deviceId: string;
  owningDeviceId: string;
  recoveryPublicKeyJwk: AccountPublicJwk;
  storedHash: string;
}): Promise<CompleteLegacyMigrationResult> {
  if (!isSupabaseConfigured()) {
    assertHostedPersistenceReady();
    return { ok: false, status: 422, error: 'legacy_handle_not_found' };
  }
  const supabase = getSupabaseClient();
  const key = canonicalAccountPublicJwk(params.recoveryPublicKeyJwk);
  const now = new Date().toISOString();

  const { data: ownerRow, error: ownerErr } = await supabase
    .from('device_identities')
    .select('device_id, account_id, legacy_alias_hash')
    .eq('device_id', params.owningDeviceId)
    .maybeSingle();
  if (ownerErr) {
    if (isMissingLegacyColumn(ownerErr)) {
      return { ok: false, status: 422, error: 'legacy_handle_not_found' };
    }
    throw new Error(`Supabase legacy owner read failed: ${ownerErr.message}`);
  }
  const owner = ownerRow as
    | { account_id?: string | null; legacy_alias_hash?: string | null }
    | null;
  if (!owner || owner.legacy_alias_hash !== params.storedHash) {
    return { ok: false, status: 422, error: 'legacy_handle_not_found' };
  }
  const accountId = owner.account_id || `acct-${crypto.randomUUID()}`;

  // Attach the recovery key to the account (an account row exists only once a key is set).
  const { data: accountRow, error: acctErr } = await supabase
    .from('accounts')
    .select('account_id, key_x, key_y')
    .eq('account_id', accountId)
    .maybeSingle();
  if (acctErr) {
    throw new Error(`Supabase account read failed: ${acctErr.message}`);
  }
  if (accountRow) {
    const existing = accountRow as { key_x?: string | null; key_y?: string | null };
    if (existing.key_x && existing.key_y) {
      if (existing.key_x !== key.x || existing.key_y !== key.y) {
        return { ok: false, status: 409, error: 'already_migrated' };
      }
    } else {
      const { error: updErr } = await supabase
        .from('accounts')
        .update({
          public_key_jwk: key,
          key_x: key.x,
          key_y: key.y,
          updated_at: now,
        })
        .eq('account_id', accountId);
      if (updErr) {
        if (updErr.code === '23505') {
          return { ok: false, status: 409, error: 'key_already_attached' };
        }
        throw new Error(`Supabase account update failed: ${updErr.message}`);
      }
    }
  } else {
    const { error: insErr } = await supabase.from('accounts').insert({
      account_id: accountId,
      key_x: key.x,
      key_y: key.y,
      public_key_jwk: key,
      created_at: now,
      updated_at: now,
    });
    if (insErr) {
      if (insErr.code === '23505') {
        return { ok: false, status: 409, error: 'key_already_attached' };
      }
      throw new Error(`Supabase account insert failed: ${insErr.message}`);
    }
  }

  // Single-use: clear the hash on the owner and link both the owner and the caller.
  const { error: clearErr } = await supabase
    .from('device_identities')
    .update({ legacy_alias_hash: null, account_id: accountId, updated_at: now })
    .eq('device_id', params.owningDeviceId);
  if (clearErr) {
    throw new Error(`Supabase legacy hash clear failed: ${clearErr.message}`);
  }

  if (params.deviceId !== params.owningDeviceId) {
    const { error: linkErr } = await supabase
      .from('device_identities')
      .update({ account_id: accountId, updated_at: now })
      .eq('device_id', params.deviceId);
    if (linkErr) {
      throw new Error(`Supabase device account link failed: ${linkErr.message}`);
    }
  }

  return { ok: true, accountId };
}
