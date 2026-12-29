import { HandleStateRecord } from '../types';
import { coerceHandleStateSnapshot } from '../handleState';
import { getSupabaseClient } from './supabaseMappers';

interface DbHandleStateRow {
  account_id: string;
  device_id: string | null;
  filter_presets: unknown;
  activity_events: unknown;
  verified_report_ids: unknown;
  fixed_vote_report_ids: unknown;
  saved_report_ids: unknown;
  authored_report_ids: unknown;
  authored_proof_ids: unknown;
  restore_count: number | null;
  updated_at: string | null;
}

/** A missing table (migration not applied yet) must degrade, never throw. */
function isMissingHandleStateTable(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return (
    error.code === '42P01' ||
    error.code === 'PGRST205' ||
    (error.message || '').toLowerCase().includes('handle_states')
  );
}

function fromDbHandleStateRow(row: DbHandleStateRow, accountId: string): HandleStateRecord {
  const snapshot = coerceHandleStateSnapshot({
    filterPresets: row.filter_presets,
    activityEvents: row.activity_events,
    verifiedReportIds: row.verified_report_ids,
    fixedVoteReportIds: row.fixed_vote_report_ids,
    savedReportIds: row.saved_report_ids,
    authoredReportIds: row.authored_report_ids,
    authoredProofIds: row.authored_proof_ids,
    updatedAt: row.updated_at || '',
  });
  return {
    accountId,
    deviceId: row.device_id || '',
    restoreCount: Number.isFinite(Number(row.restore_count)) ? Number(row.restore_count) : 0,
    ...snapshot,
  };
}

export async function readSupabaseHandleState(
  accountId: string
): Promise<HandleStateRecord | null> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('handle_states')
    .select('*')
    .eq('account_id', accountId)
    .maybeSingle();

  if (error) {
    if (isMissingHandleStateTable(error)) return null;
    throw new Error(`Supabase handle state lookup failed: ${error.message}`);
  }
  return data ? fromDbHandleStateRow(data as DbHandleStateRow, accountId) : null;
}

export async function writeSupabaseHandleState(
  record: HandleStateRecord
): Promise<HandleStateRecord> {
  const supabase = getSupabaseClient();
  const { error } = await supabase.from('handle_states').upsert(
    {
      account_id: record.accountId,
      device_id: record.deviceId,
      filter_presets: record.filterPresets,
      activity_events: record.activityEvents,
      verified_report_ids: record.verifiedReportIds,
      fixed_vote_report_ids: record.fixedVoteReportIds,
      saved_report_ids: record.savedReportIds,
      authored_report_ids: record.authoredReportIds,
      authored_proof_ids: record.authoredProofIds,
      restore_count: record.restoreCount,
      updated_at: record.updatedAt,
    },
    { onConflict: 'account_id' }
  );

  if (error && !isMissingHandleStateTable(error)) {
    throw new Error(`Supabase handle state write failed: ${error.message}`);
  }
  return record;
}
