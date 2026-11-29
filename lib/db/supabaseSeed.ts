import { SupabaseClient } from '@supabase/supabase-js';
import { createSeedDatabaseState } from './migrations';
import { DUMMY_REPORT_IDS, isProductionModeRuntime } from '../demoConfig';
import {
  globalForSupabase,
  isUndefinedColumnError,
  toDbProofRow,
  toDbReportRow,
} from './supabaseMappers';

export async function purgeDemoRowsInSupabaseIfProd(supabase: SupabaseClient): Promise<void> {
  if (!isProductionModeRuntime() || globalForSupabase.__civicReporterSupabaseProdPurged) {
    return;
  }
  globalForSupabase.__civicReporterSupabaseProdPurged = true;

  try {
    const dummyIds = Array.from(DUMMY_REPORT_IDS);

    await supabase.from('fix_proofs').delete().eq('is_demo', true);
    await supabase.from('fix_proofs').delete().like('id', 'proof-rep-%');
    await supabase.from('fix_proofs').delete().in('report_id', dummyIds);

    await supabase.from('report_verifications').delete().eq('is_demo', true);
    await supabase.from('report_verifications').delete().in('report_id', dummyIds);

    await supabase.from('report_fix_votes').delete().eq('is_demo', true);
    await supabase.from('report_fix_votes').delete().in('report_id', dummyIds);

    await supabase.from('reports').delete().eq('is_demo', true);
    await supabase.from('reports').delete().in('id', dummyIds);

    await supabase.from('device_identities').delete().eq('is_demo', true);
  } catch (err) {
    console.warn('Supabase production demo-purge warning:', err);
  }
}

export async function ensureSeededInSupabase(supabase: SupabaseClient): Promise<void> {
  if (isProductionModeRuntime() || globalForSupabase.__civicReporterSupabaseSeeded) {
    globalForSupabase.__civicReporterSupabaseSeeded = true;
    return;
  }

  const { count, error } = await supabase
    .from('reports')
    .select('id', { count: 'exact', head: true });

  if (error) {
    throw new Error(`Supabase seed check failed: ${error.message}`);
  }

  if ((count ?? 0) === 0) {
    const seed = createSeedDatabaseState();
    const reportRows = Object.values(seed.reports).map((r) => toDbReportRow({ ...r, isDemo: true }, true));
    const proofRows = Object.values(seed.fixProofs).map((p) => toDbProofRow({ ...p, isDemo: true }, true));

    if (reportRows.length > 0) {
      let { error: repErr } = await supabase
        .from('reports')
        .upsert(reportRows, { onConflict: 'id', ignoreDuplicates: true });
      if (repErr && isUndefinedColumnError(repErr)) {
        ({ error: repErr } = await supabase
          .from('reports')
          .upsert(
            Object.values(seed.reports).map((r) => toDbReportRow(r, false)),
            { onConflict: 'id', ignoreDuplicates: true }
          ));
      }
      if (repErr) {
        throw new Error(`Supabase report seed failed: ${repErr.message}`);
      }
    }

    if (proofRows.length > 0) {
      let { error: proofErr } = await supabase
        .from('fix_proofs')
        .upsert(proofRows, { onConflict: 'id', ignoreDuplicates: true });
      if (proofErr && isUndefinedColumnError(proofErr)) {
        ({ error: proofErr } = await supabase
          .from('fix_proofs')
          .upsert(
            Object.values(seed.fixProofs).map((p) => toDbProofRow(p, false)),
            { onConflict: 'id', ignoreDuplicates: true }
          ));
      }
      if (proofErr) {
        throw new Error(`Supabase proof seed failed: ${proofErr.message}`);
      }
    }
  }

  globalForSupabase.__civicReporterSupabaseSeeded = true;
}
