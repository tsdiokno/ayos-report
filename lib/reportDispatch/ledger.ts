import {
  DISPATCH_AGENCY_DAILY_CAP,
  DISPATCH_AGENCY_HOURLY_CAP,
  DISPATCH_GLOBAL_DAILY_CAP,
  DISPATCH_LEDGER_MAX_LOCAL_ENTRIES,
} from '../constants';
import { loadStateFromDisk, persistStateToDisk, withDbLock } from '../db/serverLocalIo';
import { getSupabaseClient, isSupabaseConfigured } from '../db/supabaseStore';
import type { DispatchLedgerEntry } from '../types';

/**
 * The one owner of every agency-dispatch claim and delivery cap.
 *
 * One ledger row per `(report id, milestone)`: milestone 0 is the initial e-mail, 5 / 15 / 45 are
 * confirmation-milestone follow-ups. The unique pair makes the insert the atomic once-per-claim
 * lock across Workers isolates (`23505` means another request won), while the recent rows feed
 * the per-agency sliding window and the app-wide daily ceiling. Rows are never pruned: the claim
 * record is permanent and tiny (bounded by the daily ceiling); only the local JSON mirror keeps a
 * count bound.
 *
 * Failure mode: **fail open**. Dispatch must never affect a submission that already succeeded, so
 * a storage error still claims the send and reports `degraded` for the orchestrator's single
 * `[dispatch]` line. The provider idempotency key still absorbs a duplicate within 24 h.
 */
const LEDGER_TABLE = 'dispatch_ledger';
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

export type DispatchKind = 'initial' | 'followup';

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

function normalizeMilestone(value: unknown): number {
  const num = Number(value);
  return Number.isFinite(num) && num >= 0 ? Math.floor(num) : 0;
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

async function readRecentSupabaseRows(
  supabase: ReturnType<typeof getSupabaseClient>,
  nowMs: number
): Promise<LedgerRow[]> {
  const cutoff = new Date(nowMs - DAY_MS).toISOString();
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

function isMissingColumnError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  const code = error.code || '';
  return (
    code === '42703' ||
    code === 'PGRST204' ||
    /column .* does not exist/i.test(error.message || '')
  );
}

async function claimSupabase(params: {
  reportId: string;
  agencyEmail: string;
  ccEmails: string[];
  rule?: string;
  tier?: string;
  milestone: number;
  kind: DispatchKind;
}): Promise<DispatchClaim> {
  const supabase = getSupabaseClient();
  const now = Date.now();
  const rows = await readRecentSupabaseRows(supabase, now);
  const cap = evaluateCaps(rows, params.agencyEmail, now);
  if (!cap.ok) return { decision: 'skipped', reason: cap.reason };

  const baseRow = {
    report_id: params.reportId,
    agency_email: params.agencyEmail,
    milestone: params.milestone,
    kind: params.kind,
    ...(params.tier ? { tier: params.tier } : {}),
  };
  let { error } = await supabase.from(LEDGER_TABLE).insert({
    ...baseRow,
    cc_emails: params.ccEmails,
    ...(params.rule ? { dispatch_rule: params.rule } : {}),
  });
  if (error && isMissingColumnError(error)) {
    // Pre-migration database: still claim/send, but the decision cannot be persisted yet.
    ({ error } = await supabase.from(LEDGER_TABLE).insert(baseRow));
  }
  if (error) {
    if (error.code === '23505') {
      return { decision: 'skipped', reason: 'already_dispatched' };
    }
    throw new Error(error.message || 'dispatch_ledger_insert_failed');
  }
  return { decision: 'claimed' };
}

async function claimLocal(params: {
  reportId: string;
  agencyEmail: string;
  ccEmails: string[];
  rule?: string;
  tier?: string;
  milestone: number;
  kind: DispatchKind;
}): Promise<DispatchClaim> {
  return withDbLock<DispatchClaim>(async () => {
    const state = await loadStateFromDisk();
    const now = Date.now();
    const entries = state.dispatchLedger || [];

    if (
      entries.some(
        (entry) =>
          entry.reportId === params.reportId &&
          normalizeMilestone(entry.milestone) === params.milestone
      )
    ) {
      return { decision: 'skipped', reason: 'already_dispatched' };
    }

    const rows: LedgerRow[] = entries
      .map((entry) => ({
        reportId: entry.reportId,
        agencyEmail: normalizeEmail(entry.agencyEmail),
        createdAtMs: new Date(entry.createdAt).getTime(),
      }))
      .filter((row) => Number.isFinite(row.createdAtMs));

    const cap = evaluateCaps(rows, params.agencyEmail, now);
    if (!cap.ok) return { decision: 'skipped', reason: cap.reason };

    const next: DispatchLedgerEntry = {
      reportId: params.reportId,
      agencyEmail: params.agencyEmail,
      ...(params.ccEmails.length > 0 ? { ccEmails: params.ccEmails } : {}),
      ...(params.rule ? { rule: params.rule } : {}),
      ...(params.tier ? { tier: params.tier } : {}),
      milestone: params.milestone,
      kind: params.kind,
      createdAt: new Date(now).toISOString(),
    };
    state.dispatchLedger = [...entries, next].slice(-DISPATCH_LEDGER_MAX_LOCAL_ENTRIES);
    await persistStateToDisk(state);
    return { decision: 'claimed' };
  });
}

/** Milestones already claimed for a report (`0` = initial dispatch, `5/15/45` = follow-ups). */
export async function listClaimedMilestones(reportId: string): Promise<number[]> {
  const id = (reportId || '').trim();
  if (!id) return [];

  if (isSupabaseConfigured()) {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from(LEDGER_TABLE)
      .select('milestone')
      .eq('report_id', id);
    if (error) throw new Error(error.message || 'dispatch_ledger_read_failed');
    return Array.from(
      new Set(
        (data ?? []).map((row) => normalizeMilestone((row as { milestone?: unknown }).milestone))
      )
    );
  }

  const state = await loadStateFromDisk();
  return Array.from(
    new Set(
      (state.dispatchLedger || [])
        .filter((entry) => entry.reportId === id)
        .map((entry) => normalizeMilestone(entry.milestone))
    )
  );
}

function normalizeCcEmails(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return Array.from(
    new Set(
      value
        .filter((item): item is string => typeof item === 'string')
        .map((item) => normalizeEmail(item))
        .filter(Boolean)
    )
  ).slice(0, 10);
}

function normalizeRule(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, 40) : null;
}

export interface InitialDispatchDecision {
  recipient: string;
  ccEmails: string[];
  rule: string | null;
}

/** Reads the saved decision from the milestone-0 row so follow-ups reuse recipient/Cc/rule. */
export async function getInitialDispatchDecision(
  reportId: string
): Promise<InitialDispatchDecision | null> {
  const id = (reportId || '').trim();
  if (!id) return null;

  if (isSupabaseConfigured()) {
    const supabase = getSupabaseClient();
    let error: { code?: string; message?: string } | null = null;
    let data: unknown[] | null = null;
    const primary = await supabase
      .from(LEDGER_TABLE)
      .select('agency_email, cc_emails, dispatch_rule')
      .eq('report_id', id)
      .eq('milestone', 0)
      .limit(1);
    error = primary.error;
    data = primary.data;
    if (error && isMissingColumnError(error)) {
      const fallback = await supabase
        .from(LEDGER_TABLE)
        .select('agency_email')
        .eq('report_id', id)
        .eq('milestone', 0)
        .limit(1);
      error = fallback.error;
      data = fallback.data;
    }
    if (error) throw new Error(error.message || 'dispatch_ledger_read_failed');
    const row = (data ?? [])[0] as
      | { agency_email?: unknown; cc_emails?: unknown; dispatch_rule?: unknown }
      | undefined;
    const recipient = typeof row?.agency_email === 'string' ? row.agency_email.trim() : '';
    if (!recipient) return null;
    return {
      recipient,
      ccEmails: normalizeCcEmails(row?.cc_emails),
      rule: normalizeRule(row?.dispatch_rule),
    };
  }

  const state = await loadStateFromDisk();
  const entry = (state.dispatchLedger || []).find(
    (item) => item.reportId === id && normalizeMilestone(item.milestone) === 0
  );
  if (!entry?.agencyEmail) return null;
  return {
    recipient: entry.agencyEmail,
    ccEmails: normalizeCcEmails(entry.ccEmails),
    rule: normalizeRule(entry.rule),
  };
}

/**
 * Atomically claims one dispatch (`milestone` 0 for the initial e-mail, 5/15/45 for follow-ups)
 * after checking the shared delivery caps. A storage failure claims with `degraded` so the caller
 * can surface it in its one log line.
 */
export async function claimDispatch(params: {
  reportId: string;
  agencyEmail: string;
  ccEmails?: string[];
  rule?: string;
  tier?: string;
  milestone?: number;
  kind?: DispatchKind;
}): Promise<DispatchClaim> {
  const reportId = (params.reportId || '').trim();
  const agencyEmail = normalizeEmail(params.agencyEmail);
  const ccEmails = normalizeCcEmails(params.ccEmails);
  const rule = normalizeRule(params.rule) || undefined;
  const tier = (params.tier || '').trim() || undefined;
  const milestone = normalizeMilestone(params.milestone);
  const kind: DispatchKind = params.kind === 'followup' ? 'followup' : 'initial';
  if (!reportId || !agencyEmail) return { decision: 'claimed' };

  try {
    if (isSupabaseConfigured()) {
      return await claimSupabase({ reportId, agencyEmail, ccEmails, rule, tier, milestone, kind });
    }
    return await claimLocal({ reportId, agencyEmail, ccEmails, rule, tier, milestone, kind });
  } catch (err) {
    return { decision: 'claimed', degraded: `fail_open:${failureName(err)}` };
  }
}
