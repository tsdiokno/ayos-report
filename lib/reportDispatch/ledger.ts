import {
  DISPATCH_AGENCY_DAILY_CAP,
  DISPATCH_AGENCY_HOURLY_CAP,
  DISPATCH_GLOBAL_DAILY_CAP,
  DISPATCH_LEDGER_RETENTION_MS,
} from '../constants';
import { loadStateFromDisk, persistStateToDisk, withDbLock } from '../db/serverLocalIo';
import { getSupabaseClient, isSupabaseConfigured } from '../db/supabaseStore';
import type { DispatchLedgerEntry } from '../types';

/**
 * The one owner of the agency-dispatch claim and delivery caps.
 *
 * One ledger row per report id. The UNIQUE report id makes the insert the atomic
 * once-per-report lock across Workers isolates (`23505` means a concurrent claim won), while the
 * same rows feed the per-agency sliding window and the app-wide daily ceiling. The table is
 * self-trimming to `DISPATCH_LEDGER_RETENTION_MS`.
 *
 * Failure mode: **fail open**. Dispatch must never affect a submission that already succeeded, so
 * a storage error still claims the send and reports `degraded` for the orchestrator's single
 * `[dispatch]` line. The provider idempotency key still absorbs a duplicate within 24 h.
 */
const LEDGER_TABLE = 'dispatch_ledger';
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

export type DispatchSkipReason =
  | 'already_dispatched'
  | 'agency_rate_limited'
  | 'global_rate_limited';

export type DispatchClaim =
  | { decision: 'claimed'; degraded?: string }
  | { decision: 'skipped'; reason: DispatchSkipReason };

interface LedgerRow {
  reportId: string;
  agencyEmail: string;
  createdAtMs: number;
}

function normalizeEmail(value: string): string {
  return (value || '').trim().toLowerCase();
}

function failureName(err: unknown): string {
  const name = (err as { name?: unknown } | null)?.name;
  return typeof name === 'string' && name ? name : 'unknown';
}

function evaluateCaps(
  rows: readonly LedgerRow[],
  agencyEmail: string,
  now: number
): { ok: true } | { ok: false; reason: DispatchSkipReason } {
  const dayCutoff = now - DAY_MS;
  const hourCutoff = now - HOUR_MS;
  let global24h = 0;
  let agency1h = 0;
  let agency24h = 0;

  for (const row of rows) {
    if (row.createdAtMs < dayCutoff) continue;
    global24h += 1;
    if (row.agencyEmail !== agencyEmail) continue;
    agency24h += 1;
    if (row.createdAtMs >= hourCutoff) agency1h += 1;
  }

  if (global24h >= DISPATCH_GLOBAL_DAILY_CAP) {
    return { ok: false, reason: 'global_rate_limited' };
  }
  if (agency1h >= DISPATCH_AGENCY_HOURLY_CAP || agency24h >= DISPATCH_AGENCY_DAILY_CAP) {
    return { ok: false, reason: 'agency_rate_limited' };
  }
  return { ok: true };
}

async function readSupabaseRows(
  supabase: ReturnType<typeof getSupabaseClient>
): Promise<LedgerRow[]> {
  const cutoff = new Date(Date.now() - DISPATCH_LEDGER_RETENTION_MS).toISOString();
  // Mirrors `recordIpSubmission`/`photoCheckBudget`: prune on the way in, so the ledger trims itself.
  await supabase.from(LEDGER_TABLE).delete().lt('created_at', cutoff);
  const { data, error } = await supabase
    .from(LEDGER_TABLE)
    .select('report_id, agency_email, created_at')
    .gte('created_at', cutoff);
  if (error) throw new Error(error.message || 'dispatch_ledger_read_failed');

  return (data ?? [])
    .map((row) => {
      const record = row as {
        report_id?: unknown;
        agency_email?: unknown;
        created_at?: unknown;
      };
      const reportId = typeof record.report_id === 'string' ? record.report_id : '';
      const agencyEmail =
        typeof record.agency_email === 'string' ? normalizeEmail(record.agency_email) : '';
      const createdAtMs = new Date(String(record.created_at)).getTime();
      if (!reportId || !agencyEmail || !Number.isFinite(createdAtMs)) return null;
      return { reportId, agencyEmail, createdAtMs } satisfies LedgerRow;
    })
    .filter((row): row is LedgerRow => row !== null);
}

async function claimSupabase(
  reportId: string,
  agencyEmail: string,
  tier?: string
): Promise<DispatchClaim> {
  const supabase = getSupabaseClient();
  const rows = await readSupabaseRows(supabase);
  if (rows.some((row) => row.reportId === reportId)) {
    return { decision: 'skipped', reason: 'already_dispatched' };
  }

  const cap = evaluateCaps(rows, agencyEmail, Date.now());
  if (!cap.ok) return { decision: 'skipped', reason: cap.reason };

  const { error } = await supabase.from(LEDGER_TABLE).insert({
    report_id: reportId,
    agency_email: agencyEmail,
    ...(tier ? { tier } : {}),
  });
  if (error) {
    if (error.code === '23505') {
      return { decision: 'skipped', reason: 'already_dispatched' };
    }
    throw new Error(error.message || 'dispatch_ledger_insert_failed');
  }
  return { decision: 'claimed' };
}

async function claimLocal(
  reportId: string,
  agencyEmail: string,
  tier?: string
): Promise<DispatchClaim> {
  return withDbLock<DispatchClaim>(async () => {
    const state = await loadStateFromDisk();
    const now = Date.now();
    const cutoffMs = now - DISPATCH_LEDGER_RETENTION_MS;
    const entries = (state.dispatchLedger || []).filter((entry) => {
      const ts = new Date(entry.createdAt).getTime();
      return Number.isFinite(ts) && ts >= cutoffMs;
    });

    if (entries.some((entry) => entry.reportId === reportId)) {
      return { decision: 'skipped', reason: 'already_dispatched' };
    }

    const rows: LedgerRow[] = entries
      .map((entry) => ({
        reportId: entry.reportId,
        agencyEmail: normalizeEmail(entry.agencyEmail),
        createdAtMs: new Date(entry.createdAt).getTime(),
      }))
      .filter((row) => Number.isFinite(row.createdAtMs));

    const cap = evaluateCaps(rows, agencyEmail, now);
    if (!cap.ok) return { decision: 'skipped', reason: cap.reason };

    const next: DispatchLedgerEntry = {
      reportId,
      agencyEmail,
      ...(tier ? { tier } : {}),
      createdAt: new Date(now).toISOString(),
    };
    state.dispatchLedger = [...entries, next].slice(-5000);
    await persistStateToDisk(state);
    return { decision: 'claimed' };
  });
}

/**
 * Atomically claims the single dispatch for `reportId` and checks the delivery caps first.
 * Returns `skipped` with a reason when the report was already claimed or a cap is reached; a
 * storage failure claims with `degraded` so the caller can surface it in its one log line.
 */
export async function claimDispatch(params: {
  reportId: string;
  agencyEmail: string;
  tier?: string;
}): Promise<DispatchClaim> {
  const reportId = (params.reportId || '').trim();
  const agencyEmail = normalizeEmail(params.agencyEmail);
  const tier = (params.tier || '').trim() || undefined;
  if (!reportId || !agencyEmail) return { decision: 'claimed' };

  try {
    if (isSupabaseConfigured()) return await claimSupabase(reportId, agencyEmail, tier);
    return await claimLocal(reportId, agencyEmail, tier);
  } catch (err) {
    return { decision: 'claimed', degraded: `fail_open:${failureName(err)}` };
  }
}
