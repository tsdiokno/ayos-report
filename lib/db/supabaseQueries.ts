import { DB_SCHEMA_VERSION, FixProofRecord, ReportRecord } from '../types';
import { isDummyReportId, isProductionModeRuntime } from '../demoConfig';
import { normalizeReportIdInput } from '../reportId';
import {
  DbFixProofRow,
  DbReportRow,
  fromDbProofRow,
  fromDbReportRow,
  getSupabaseClient,
} from './supabaseMappers';
import { ensureSeededInSupabase, purgeDemoRowsInSupabaseIfProd } from './supabaseSeed';
import { isActiveFixProofRecord, isActiveReportRecord } from './storeLogic';

export async function getSupabaseDatabaseSnapshot(): Promise<{
  schemaVersion: number;
  updatedAt: string;
  reports: ReportRecord[];
  fixProofs: FixProofRecord[];
}> {
  const supabase = getSupabaseClient();
  const isProd = isProductionModeRuntime();

  if (isProd) {
    await purgeDemoRowsInSupabaseIfProd(supabase);
  } else {
    await ensureSeededInSupabase(supabase);
  }

  const [reportsRes, proofsRes] = await Promise.all([
    supabase
      .from('reports')
      .select('*')
      .is('archived_at', null)
      .order('created_at', { ascending: false })
      .limit(200),
    supabase
      .from('fix_proofs')
      .select('*')
      .is('archived_at', null)
      .order('submitted_at', { ascending: false })
      .limit(400),
  ]);

  if (reportsRes.error) {
    throw new Error(`Supabase reports query failed: ${reportsRes.error.message}`);
  }
  if (proofsRes.error) {
    throw new Error(`Supabase proofs query failed: ${proofsRes.error.message}`);
  }

  const reports = (reportsRes.data as DbReportRow[])
    .map(fromDbReportRow)
    .filter((r): r is ReportRecord => isActiveReportRecord(r, isProd));

  const reportIdSet = new Set(reports.map((r) => r.id));
  const fixProofs = (proofsRes.data as DbFixProofRow[])
    .map(fromDbProofRow)
    .filter((p): p is FixProofRecord => isActiveFixProofRecord(p, isProd, reportIdSet));

  return {
    schemaVersion: DB_SCHEMA_VERSION,
    updatedAt: new Date().toISOString(),
    reports,
    fixProofs,
  };
}

export async function getSupabaseReportById(rawId: string): Promise<{
  report: ReportRecord;
  fixProofs: FixProofRecord[];
} | null> {
  const canonicalId = normalizeReportIdInput(rawId);
  if (!canonicalId) return null;

  const isProd = isProductionModeRuntime();
  if (isProd && isDummyReportId(canonicalId)) return null;

  const supabase = getSupabaseClient();
  if (isProd) {
    await purgeDemoRowsInSupabaseIfProd(supabase);
  } else {
    await ensureSeededInSupabase(supabase);
  }

  const { data: reportRow, error: repErr } = await supabase
    .from('reports')
    .select('*')
    .eq('id', canonicalId)
    .is('archived_at', null)
    .maybeSingle();

  if (repErr || !reportRow) return null;
  const parsedReport = fromDbReportRow(reportRow as DbReportRow);
  if (!isActiveReportRecord(parsedReport, isProd)) {
    return null;
  }

  const { data: proofRows } = await supabase
    .from('fix_proofs')
    .select('*')
    .eq('report_id', parsedReport.id)
    .is('archived_at', null)
    .order('submitted_at', { ascending: false });

  const fixProofs = ((proofRows as DbFixProofRow[] | null) || [])
    .map(fromDbProofRow)
    .filter((p): p is FixProofRecord => isActiveFixProofRecord(p, isProd));

  return { report: parsedReport, fixProofs };
}
