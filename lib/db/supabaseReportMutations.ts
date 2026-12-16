import { FixProofRecord, ReportRecord } from '../types';
import { normalizeReportRecord } from './migrations';
import { isDummyReportId, isProductionModeRuntime } from '../demoConfig';
import { generateCandidateCanonicalId, isCanonicalReportId } from '../reportId';
import {
  DbReportRow,
  fromDbReportRow,
  getSupabaseClient,
  isUndefinedColumnError,
  toDbProofRow,
  toDbReportRow,
} from './supabaseMappers';
import { ensureSeededInSupabase, purgeDemoRowsInSupabaseIfProd } from './supabaseSeed';
import {
  buildAuthoritativeReportRecord,
  computeDerivedVerificationCount,
  isActiveReportRecord,
  isNormalizedReportInvalidForProd,
  normalizeMutationReportAndClient,
  prepareFixProofFromRequest,
  rejectIfRawDemoReportInProd,
  resolveInitialVerifierId,
  type RecordServerFixParams,
} from './storeLogic';
import {
  assessFixEvidence,
  computeFixResolution,
  isFixEvidenceUpgrade,
} from '../fixEvidence';
import { buildNextFixEvidenceRecord } from '../serverFixLedger';
import { loadSupabaseFixEvidenceRows } from './supabaseFixEvidence';

export async function insertSupabaseReport(
  rawInput: unknown,
  verifiedAuth?: { deviceId?: string; lockedUsername?: string | null }
): Promise<
  | { ok: true; report: ReportRecord }
  | { ok: false; status: 400 | 409; error: string }
> {
  const isProd = isProductionModeRuntime();
  const precheck = rejectIfRawDemoReportInProd(rawInput, isProd);
  if (!precheck.ok) return precheck;

  const normalizedBase = normalizeReportRecord(rawInput);
  if (!normalizedBase) {
    return { ok: false, status: 400, error: 'Invalid report payload.' };
  }
  if (isNormalizedReportInvalidForProd(normalizedBase, isProd)) {
    return {
      ok: false,
      status: 400,
      error: 'Demo report payloads are not accepted in production.',
    };
  }

  const supabase = getSupabaseClient();
  if (isProd) {
    await purgeDemoRowsInSupabaseIfProd(supabase);
  } else {
    await ensureSeededInSupabase(supabase);
  }

  const now = new Date().toISOString();
  let candidateId =
    isCanonicalReportId(precheck.incomingId) &&
    (!isProd || !isDummyReportId(precheck.incomingId))
      ? precheck.incomingId
      : normalizedBase.id;

  let authoritative: ReportRecord | null = null;
  for (let attempt = 0; attempt < 8; attempt++) {
    if (attempt > 0 || (isProd && isDummyReportId(candidateId))) {
      do {
        candidateId = generateCandidateCanonicalId();
      } while (isProd && isDummyReportId(candidateId));
    }

    const draft = buildAuthoritativeReportRecord(normalizedBase, {
      id: candidateId,
      now,
      isProd,
      verifiedAuth,
    });

    let { error: insertErr } = await supabase.from('reports').insert(toDbReportRow(draft, true));
    if (insertErr && isUndefinedColumnError(insertErr)) {
      ({ error: insertErr } = await supabase.from('reports').insert(toDbReportRow(draft, false)));
    }

    if (!insertErr) {
      authoritative = draft;
      break;
    }

    if (insertErr.code !== '23505') {
      throw new Error(`Supabase insert failed: ${insertErr.message}`);
    }
  }

  if (!authoritative) {
    return { ok: false, status: 409, error: 'Unable to allocate unique report ID. Please try again.' };
  }

  const verifierId = resolveInitialVerifierId(precheck.rawObj, verifiedAuth);
  if (verifierId) {
    const { error: verErr } = await supabase.from('report_verifications').upsert(
      {
        report_id: authoritative.id,
        client_id: verifierId,
        is_demo: !isProd,
      },
      { onConflict: 'report_id,client_id', ignoreDuplicates: true }
    );
    if (verErr && isUndefinedColumnError(verErr)) {
      await supabase.from('report_verifications').upsert(
        {
          report_id: authoritative.id,
          client_id: verifierId,
        },
        { onConflict: 'report_id,client_id', ignoreDuplicates: true }
      );
    }
  }

  return { ok: true, report: authoritative };
}

async function loadActiveSupabaseReport(
  supabase: ReturnType<typeof getSupabaseClient>,
  canonicalId: string,
  isProd: boolean
): Promise<{ row: DbReportRow; report: ReportRecord } | null> {
  const { data: reportRow, error: repErr } = await supabase
    .from('reports')
    .select('*')
    .eq('id', canonicalId)
    .is('archived_at', null)
    .maybeSingle();

  if (repErr || !reportRow) return null;
  const row = reportRow as DbReportRow;
  const report = fromDbReportRow(row);
  if (!isActiveReportRecord(report, isProd)) return null;
  return { row, report };
}

export async function toggleSupabaseVerification(params: {
  reportId: string;
  clientId: string;
  verified?: boolean;
  /** Salted network-prefix hash for follow-up scoring; never a raw IP. */
  ipPrefixHash?: string;
}): Promise<ReportRecord | null> {
  const parsed = normalizeMutationReportAndClient(params.reportId, params.clientId);
  if (!parsed) return null;

  const supabase = getSupabaseClient();
  const loaded = await loadActiveSupabaseReport(supabase, parsed.canonicalId, parsed.isProd);
  if (!loaded) return null;
  const typedReportRow = loaded.row;
  const parsedReport = loaded.report;

  if (parsedReport.status === 'resolved') {
    return parsedReport;
  }

  const { data: existingVote } = await supabase
    .from('report_verifications')
    .select('client_id')
    .eq('report_id', parsed.canonicalId)
    .eq('client_id', parsed.clientId)
    .maybeSingle();

  const currentlyVerified = Boolean(existingVote);
  const nextVerified =
    typeof params.verified === 'boolean' ? params.verified : !currentlyVerified;

  if (nextVerified !== currentlyVerified) {
    let changed = false;
    if (nextVerified) {
      let { error: insErr } = await supabase.from('report_verifications').insert({
        report_id: parsed.canonicalId,
        client_id: parsed.clientId,
        is_demo: !parsed.isProd,
        ...(params.ipPrefixHash ? { ip_prefix_hash: params.ipPrefixHash } : {}),
      });
      if (insErr && isUndefinedColumnError(insErr)) {
        ({ error: insErr } = await supabase.from('report_verifications').insert({
          report_id: parsed.canonicalId,
          client_id: parsed.clientId,
          is_demo: !parsed.isProd,
        }));
      }
      if (insErr && isUndefinedColumnError(insErr)) {
        ({ error: insErr } = await supabase
          .from('report_verifications')
          .insert({ report_id: parsed.canonicalId, client_id: parsed.clientId }));
      }
      if (!insErr) changed = true;
    } else {
      const { error: delErr } = await supabase
        .from('report_verifications')
        .delete()
        .eq('report_id', parsed.canonicalId)
        .eq('client_id', parsed.clientId);
      if (!delErr) changed = true;
    }

    if (changed) {
      const { count: verificationsCount } = await supabase
        .from('report_verifications')
        .select('client_id', { count: 'exact', head: true })
        .eq('report_id', parsed.canonicalId);

      const nextCount = computeDerivedVerificationCount(
        verificationsCount,
        typedReportRow.verifications_count
      );
      const { data: updatedRow, error: updErr } = await supabase
        .from('reports')
        .update({
          verifications_count: nextCount,
          updated_at: new Date().toISOString(),
        })
        .eq('id', parsed.canonicalId)
        .select('*')
        .single();

      if (!updErr && updatedRow) {
        return fromDbReportRow(updatedRow as DbReportRow);
      }
    }
  }

  return parsedReport;
}

export async function recordSupabaseFix(
  params: RecordServerFixParams
): Promise<{ report: ReportRecord; proof: FixProofRecord | null } | null> {
  const parsed = normalizeMutationReportAndClient(params.reportId, params.clientId);
  if (!parsed) return null;

  const supabase = getSupabaseClient();
  const loaded = await loadActiveSupabaseReport(supabase, parsed.canonicalId, parsed.isProd);
  if (!loaded) return null;
  const typedReport = loaded.row;
  const parsedReport = loaded.report;

  const now = new Date().toISOString();
  let createdProof: FixProofRecord | null = null;

  const assessment = assessFixEvidence({
    report: parsedReport,
    kind: params.hasPhoto ? 'photo' : 'vote',
    photoMeta: params.photoMeta,
    fixLocation: params.fixLocation,
  });

  const evidenceRows = await loadSupabaseFixEvidenceRows(supabase, parsed.canonicalId);
  const existingRow = evidenceRows[parsed.clientId] || null;

  // Equal or lower evidence is a silent no-op (upgrades only).
  if (existingRow && !isFixEvidenceUpgrade(existingRow.weightPoints, assessment.weightPoints)) {
    return { report: parsedReport, proof: null };
  }

  if (params.hasPhoto) {
    const candidate = prepareFixProofFromRequest(params, {
      reportId: parsed.canonicalId,
      isProd: parsed.isProd,
      now,
    });
    if (!candidate.valid) return null;

    if (candidate.proof) {
      let { error: insErr } = await supabase
        .from('fix_proofs')
        .insert(toDbProofRow(candidate.proof, true));
      if (insErr && isUndefinedColumnError(insErr)) {
        ({ error: insErr } = await supabase
          .from('fix_proofs')
          .insert(toDbProofRow(candidate.proof, false)));
      }
      if (insErr) {
        return { report: parsedReport, proof: null };
      }
      createdProof = candidate.proof;

      if (existingRow?.proofId && existingRow.proofId !== candidate.proof.id) {
        await supabase
          .from('fix_proofs')
          .update({ archived_at: now })
          .eq('id', existingRow.proofId)
          .is('archived_at', null);
      }
    }
  }

  const nextRow = buildNextFixEvidenceRecord({
    clientId: parsed.clientId,
    assessment,
    existingRow,
    proofId: createdProof?.id ?? null,
    now,
    isDemo: !parsed.isProd,
  });
  evidenceRows[parsed.clientId] = nextRow;

  const evidencePayload: Record<string, unknown> = {
    report_id: parsed.canonicalId,
    client_id: parsed.clientId,
    has_photo: nextRow.hasPhoto,
    tier: nextRow.tier,
    weight_points: nextRow.weightPoints,
    distance_m: nextRow.distanceMeters,
    proof_id: nextRow.proofId,
    updated_at: now,
    is_demo: !parsed.isProd,
  };

  let { error: evErr } = await supabase
    .from('report_fix_votes')
    .upsert(evidencePayload, { onConflict: 'report_id,client_id' });
  if (evErr && isUndefinedColumnError(evErr)) {
    const { is_demo: _omitDemo, ...fallbackPayload } = evidencePayload;
    void _omitDemo;
    ({ error: evErr } = await supabase
      .from('report_fix_votes')
      .upsert(fallbackPayload, { onConflict: 'report_id,client_id' }));
  }
  if (evErr) {
    return { report: parsedReport, proof: null };
  }

  const resolution = computeFixResolution({
    verificationsCount: typedReport.verifications_count || 1,
    rows: Object.values(evidenceRows),
  });

  const updatePayload: Record<string, unknown> = {
    fix_votes_count: resolution.fixVotesCount,
    fix_photos_count: resolution.fixPhotosCount,
    updated_at: now,
    ...(resolution.isLikelyFixed
      ? {
          status: 'resolved',
          resolved_at: typedReport.resolved_at || now,
        }
      : {}),
  };

  let { data: updatedRow, error: updErr } = await supabase
    .from('reports')
    .update(updatePayload)
    .eq('id', parsed.canonicalId)
    .select('*')
    .single();

  if (updErr && isUndefinedColumnError(updErr) && resolution.isLikelyFixed) {
    const { resolved_at: _omit, ...fallbackPayload } = updatePayload;
    void _omit;
    ({ data: updatedRow } = await supabase
      .from('reports')
      .update(fallbackPayload)
      .eq('id', parsed.canonicalId)
      .select('*')
      .single());
  }

  const finalReport = fromDbReportRow((updatedRow || typedReport) as DbReportRow);
  if (!finalReport) return null;

  return { report: finalReport, proof: createdProof };
}
