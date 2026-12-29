#!/usr/bin/env node
/**
 * One-time legacy-handle backfill for the migration bridge (run between migration 0018 and
 * the follow-up drop migration). It is HOSTED-ONLY and never touches `.civicreporter-db`.
 *
 * For every legacy `device_identities` row (has a readable `username_normalized`, no
 * `account_id`, no `legacy_alias_hash`) it:
 *   1. computes `legacy_alias_hash = HMAC(DEVICE_AUTH_SECRET, SHA-256(normalized handle))`
 *      (exactly what `lib/legacyMigration.ts` computes at request time),
 *   2. mints an `acct-<uuid>` (or keeps the existing one) and links existing reports /
 *      fix_proofs whose alias matches that handle,
 *   3. replaces those readable aliases with the opaque account id (or the neutral label when
 *      the handle is shared by several devices and cannot be attributed),
 *   4. SCRUBS the plaintext handle columns (`username`, `username_normalized`, `locked_at`),
 *   5. moves `handle_states_legacy` rows into the account-keyed `handle_states` and deletes
 *      the legacy rows.
 *
 * After it runs no readable handle remains in Supabase. Run it BEFORE migration 0019, which
 * drops the readable columns and `handle_states_legacy` that this script reads.
 *
 * Usage (hosted only):
 *   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... DEVICE_AUTH_SECRET=... \
 *     node scripts/backfill-identity-hash.mjs --dry-run
 *   node scripts/backfill-identity-hash.mjs
 *
 * Flags: --dry-run  print the plan without writing anything.
 */
import crypto from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

const PEPPER_CONTEXT = 'civicreporter-legacy-alias-v1';
const NEUTRAL_REPORT_ALIAS = 'Anonymous Citizen';
const NEUTRAL_PROOF_ALIAS = 'Anonymous Resident';
const BLOCKED_PLACEHOLDER_USERNAMES = new Set([
  'anonymous',
  'anon',
  'anonymous citizen',
  'anonymous resident',
  'guest',
  'none',
  'n/a',
  'na',
  'unknown',
]);
const DRY_RUN = process.argv.includes('--dry-run');

function fail(message) {
  console.error(`backfill-identity-hash: ${message}`);
  process.exit(1);
}

/** Mirror of `normalizeUsernameKey` (module-private in the app; duplicated for the script). */
function normalizeLegacyAlias(value) {
  if (typeof value !== 'string') return '';
  const cleaned = value
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 32)
    .replace(/[<>]/g, '')
    .trim();
  if (cleaned.length < 2) return '';
  const lowered = cleaned.toLowerCase();
  if (BLOCKED_PLACEHOLDER_USERNAMES.has(lowered)) return '';
  return lowered;
}

function base64Url(buffer) {
  return buffer.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function hashLegacyAlias(canonicalHandle, pepper) {
  const clientHash = base64Url(
    crypto.createHash('sha256').update(canonicalHandle, 'utf-8').digest()
  );
  const stored = base64Url(crypto.createHmac('sha256', pepper).update(clientHash).digest());
  return { clientHash, stored };
}

const url = (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '').trim();
const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
const pepperSecret = (
  process.env.DEVICE_AUTH_SECRET ||
  process.env.TURNSTILE_SECRET_KEY ||
  process.env.SUPABASE_SERVICE_ROLE_KEY ||
  ''
).trim();

if (!url || !serviceRoleKey) {
  fail('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required (hosted Supabase only).');
}
if (/localhost|127\.0\.0\.1/i.test(url)) {
  fail('refusing to run against a local Supabase URL.');
}
if (!pepperSecret) {
  fail('DEVICE_AUTH_SECRET is required (the legacy_alias_hash pepper).');
}
if (!process.env.DEVICE_AUTH_SECRET) {
  console.warn(
    'backfill-identity-hash: DEVICE_AUTH_SECRET is unset; using the fallback secret chain ' +
      '(TURNSTILE_SECRET_KEY / SUPABASE_SERVICE_ROLE_KEY). Set DEVICE_AUTH_SECRET in production.'
  );
}

const pepper = crypto.createHash('sha256').update(`${PEPPER_CONTEXT}:${pepperSecret}`).digest();
const supabase = createClient(url, serviceRoleKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});

async function selectAll(table, columns) {
  const rows = [];
  const pageSize = 900;
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await supabase
      .from(table)
      .select(columns)
      .range(from, from + pageSize - 1);
    if (error) throw new Error(`${table} select failed: ${error.message}`);
    rows.push(...(data || []));
    if (!data || data.length < pageSize) break;
  }
  return rows;
}

function indexByAlias(rows, field) {
  const map = new Map();
  for (const row of rows) {
    const key = normalizeLegacyAlias(row[field] || '');
    if (!key) continue;
    const arr = map.get(key) || [];
    arr.push(row.id);
    map.set(key, arr);
  }
  return map;
}

async function main() {
  const now = new Date().toISOString();
  const devices = await selectAll(
    'device_identities',
    'device_id, username_normalized, account_id, legacy_alias_hash'
  );
  const reportsByAlias = indexByAlias(
    await selectAll('reports', 'id, anonymous_alias'),
    'anonymous_alias'
  );
  const proofsByAlias = indexByAlias(
    await selectAll('fix_proofs', 'id, contributor_alias'),
    'contributor_alias'
  );

  const handleGroups = new Map();
  for (const device of devices) {
    if (device.account_id || device.legacy_alias_hash) continue;
    const canonical = normalizeLegacyAlias(device.username_normalized || '');
    if (!canonical) continue;
    const arr = handleGroups.get(canonical) || [];
    arr.push(device);
    handleGroups.set(canonical, arr);
  }

  const handleToAccount = new Map();
  let migrated = 0;
  let ambiguous = 0;
  let reportsUpdated = 0;
  let proofsUpdated = 0;

  const setReportsAlias = async (ids, alias, counter) => {
    if (!ids || ids.length === 0) return counter;
    if (!DRY_RUN) {
      const { error } = await supabase
        .from('reports')
        .update({ anonymous_alias: alias })
        .in('id', ids);
      if (error) throw new Error(`reports alias update failed: ${error.message}`);
    }
    return counter + ids.length;
  };
  const setProofsAlias = async (ids, alias, counter) => {
    if (!ids || ids.length === 0) return counter;
    if (!DRY_RUN) {
      const { error } = await supabase
        .from('fix_proofs')
        .update({ contributor_alias: alias })
        .in('id', ids);
      if (error) throw new Error(`fix_proofs alias update failed: ${error.message}`);
    }
    return counter + ids.length;
  };

  for (const [canonical, group] of handleGroups) {
    const reportIds = reportsByAlias.get(canonical) || [];
    const proofIds = proofsByAlias.get(canonical) || [];

    if (group.length > 1) {
      // Shared legacy handle: cannot be attributed safely, so scrub it to the neutral label.
      ambiguous += 1;
      if (!DRY_RUN) {
        for (const device of group) {
          const { error } = await supabase
            .from('device_identities')
            .update({
              username: null,
              username_normalized: null,
              locked_at: null,
              updated_at: now,
            })
            .eq('device_id', device.device_id);
          if (error) throw new Error(`scrub device ${device.device_id} failed: ${error.message}`);
        }
      }
      reportsUpdated = await setReportsAlias(reportIds, NEUTRAL_REPORT_ALIAS, reportsUpdated);
      proofsUpdated = await setProofsAlias(proofIds, NEUTRAL_PROOF_ALIAS, proofsUpdated);
      continue;
    }

    const device = group[0];
    const { stored } = hashLegacyAlias(canonical, pepper);
    const accountId = device.account_id || `acct-${crypto.randomUUID()}`;
    handleToAccount.set(canonical, accountId);
    if (!DRY_RUN) {
      const { error } = await supabase
        .from('device_identities')
        .update({
          account_id: accountId,
          legacy_alias_hash: stored,
          username: null,
          username_normalized: null,
          locked_at: null,
          updated_at: now,
        })
        .eq('device_id', device.device_id);
      if (error) throw new Error(`migrate device ${device.device_id} failed: ${error.message}`);
    }
    reportsUpdated = await setReportsAlias(reportIds, accountId, reportsUpdated);
    proofsUpdated = await setProofsAlias(proofIds, accountId, proofsUpdated);
    migrated += 1;
  }

  // Move the legacy handle-keyed snapshot into the account-keyed table, then delete the
  // legacy rows so no readable handle remains there.
  let legacyStatesMoved = 0;
  let legacyStatesDeleted = 0;
  const { data: legacyStates, error: legacyErr } = await supabase
    .from('handle_states_legacy')
    .select('*')
    .limit(5000);
  if (legacyErr) {
    const msg = String(legacyErr.message || '').toLowerCase();
    const missing =
      legacyErr.code === '42P01' ||
      legacyErr.code === 'PGRST205' ||
      msg.includes('handle_states_legacy');
    if (!missing) throw new Error(`handle_states_legacy select failed: ${legacyErr.message}`);
  } else if (legacyStates) {
    for (const row of legacyStates) {
      const canonical = normalizeLegacyAlias(row.handle_normalized || row.handle || '');
      const accountId = canonical ? handleToAccount.get(canonical) : '';
      if (accountId) {
        if (!DRY_RUN) {
          const { error } = await supabase.from('handle_states').upsert(
            {
              account_id: accountId,
              device_id: row.device_id || null,
              filter_presets: row.filter_presets ?? [],
              activity_events: row.activity_events ?? [],
              verified_report_ids: row.verified_report_ids ?? [],
              fixed_vote_report_ids: row.fixed_vote_report_ids ?? [],
              saved_report_ids: row.saved_report_ids ?? [],
              authored_report_ids: row.authored_report_ids ?? [],
              authored_proof_ids: row.authored_proof_ids ?? [],
              restore_count: row.restore_count ?? 0,
              updated_at: row.updated_at || now,
            },
            { onConflict: 'account_id' }
          );
          if (error) throw new Error(`handle_states upsert failed: ${error.message}`);
        }
        legacyStatesMoved += 1;
      }
      if (!DRY_RUN) {
        const { error } = await supabase
          .from('handle_states_legacy')
          .delete()
          .eq('handle_normalized', row.handle_normalized);
        if (error) throw new Error(`handle_states_legacy delete failed: ${error.message}`);
      }
      legacyStatesDeleted += 1;
    }
  }

  console.log(
    `backfill-identity-hash: ${DRY_RUN ? '[dry-run] ' : ''}` +
      `devices migrated=${migrated} ambiguous=${ambiguous} ` +
      `reports=${reportsUpdated} proofs=${proofsUpdated} ` +
      `legacyStatesMoved=${legacyStatesMoved} legacyStatesDeleted=${legacyStatesDeleted}`
  );
}

main().catch((err) => fail(err instanceof Error ? err.message : String(err)));
