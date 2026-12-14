/**
 * Public entry archival & media reference lookup for CSAM takedowns and draft cleanup.
 */
import { isValidStaticR2Key } from '@/lib/assetUrl';
import { loadStateFromDisk, persistStateToDisk, withDbLock } from '@/lib/db/serverLocalIo';
import { getSupabaseClient, isSupabaseConfigured } from '@/lib/db/supabaseMappers';
import { computeFixResolution } from '@/lib/fixEvidence';
import {
  backfillLocalEvidenceRows,
  removeEvidenceForProof,
} from '@/lib/serverFixLedger';

function matchesMediaKey(rawUrl: string | null | undefined, mediaKey: string): boolean {
  if (!rawUrl || !mediaKey) return false;
  const trimmed = rawUrl.trim();
  return (
    trimmed === mediaKey ||
    trimmed === `/cdn/${mediaKey}` ||
    trimmed.endsWith(`/${mediaKey}`)
  );
}

export async function isMediaKeyReferencedActive(mediaKey: string): Promise<boolean> {
  if (!isValidStaticR2Key(mediaKey)) return false;

  if (isSupabaseConfigured()) {
    const supabase = getSupabaseClient();
    const suffixPattern = `%${mediaKey}`;
    const [repRes, proofRes] = await Promise.all([
      supabase
        .from('reports')
        .select('id, image_url, secondary_image_url, image_thumbnail_url')
        .is('archived_at', null)
        .or(
          `image_url.ilike.${suffixPattern},secondary_image_url.ilike.${suffixPattern},image_thumbnail_url.ilike.${suffixPattern}`
        )
        .limit(5),
      supabase
        .from('fix_proofs')
        .select('id, image_url')
        .is('archived_at', null)
        .ilike('image_url', suffixPattern)
        .limit(5),
    ]);
    const hasRep = (repRes.data || []).some(
      (r) =>
        matchesMediaKey(r.image_url, mediaKey) ||
        matchesMediaKey(r.secondary_image_url, mediaKey) ||
        matchesMediaKey(r.image_thumbnail_url, mediaKey)
    );
    const hasProof = (proofRes.data || []).some((p) => matchesMediaKey(p.image_url, mediaKey));
    return hasRep || hasProof;
  }

  return withDbLock(async () => {
    const state = await loadStateFromDisk();
    const activeReportMatch = Object.values(state.reports).some(
      (r) =>
        !r.archivedAt &&
        (matchesMediaKey(r.imageUrl, mediaKey) ||
          matchesMediaKey(r.secondaryImageUrl, mediaKey) ||
          matchesMediaKey(r.imageThumbnailUrl, mediaKey))
    );
    if (activeReportMatch) return true;
    return Object.values(state.fixProofs).some(
      (p) => !p.archivedAt && matchesMediaKey(p.imageUrl, mediaKey)
    );
  });
}

export interface ArchiveMediaResult {
  archivedReportIds: string[];
  archivedProofIds: string[];
  inferredReportId: string | null;
  inferredProofId: string | null;
  inferredUploaderAlias: string | null;
}

export async function archiveEntriesByMediaKey(params: {
  mediaKey?: string | null;
  reportId?: string | null;
  proofId?: string | null;
}): Promise<ArchiveMediaResult> {
  const archivedReportIds: string[] = [];
  const archivedProofIds: string[] = [];
  let inferredReportId: string | null = params.reportId || null;
  let inferredProofId: string | null = params.proofId || null;
  let inferredUploaderAlias: string | null = null;
  const now = new Date().toISOString();
  const safeKey =
    params.mediaKey && isValidStaticR2Key(params.mediaKey) ? params.mediaKey : null;

  if (!safeKey && !params.reportId && !params.proofId) {
    return {
      archivedReportIds,
      archivedProofIds,
      inferredReportId,
      inferredProofId,
      inferredUploaderAlias,
    };
  }

  if (isSupabaseConfigured()) {
    const supabase = getSupabaseClient();
    if (safeKey) {
      const pattern = `%${safeKey}`;
      const { data: repRows } = await supabase
        .from('reports')
        .select('id, image_url, secondary_image_url, image_thumbnail_url, anonymous_alias')
        .is('archived_at', null)
        .or(
          `image_url.ilike.${pattern},secondary_image_url.ilike.${pattern},image_thumbnail_url.ilike.${pattern}`
        );

      for (const row of repRows || []) {
        if (
          matchesMediaKey(row.image_url, safeKey) ||
          matchesMediaKey(row.secondary_image_url, safeKey) ||
          matchesMediaKey(row.image_thumbnail_url, safeKey)
        ) {
          archivedReportIds.push(row.id);
          if (!inferredReportId) inferredReportId = row.id;
          if (!inferredUploaderAlias && row.anonymous_alias) {
            inferredUploaderAlias = row.anonymous_alias;
          }
        }
      }
    }

    if (params.reportId && !archivedReportIds.includes(params.reportId)) {
      archivedReportIds.push(params.reportId);
    }

    if (archivedReportIds.length > 0) {
      await supabase
        .from('reports')
        .update({ archived_at: now, updated_at: now })
        .in('id', archivedReportIds);
      const { data: cascadeProofs } = await supabase
        .from('fix_proofs')
        .update({ archived_at: now })
        .in('report_id', archivedReportIds)
        .is('archived_at', null)
        .select('id');
      for (const cp of cascadeProofs || []) {
        archivedProofIds.push(cp.id);
      }
    }

    const proofCandidateIds: Array<{ id: string; report_id: string; contributor_alias?: string }> = [];
    if (safeKey) {
      const { data: proofRows } = await supabase
        .from('fix_proofs')
        .select('id, report_id, image_url, contributor_alias')
        .is('archived_at', null)
        .ilike('image_url', `%${safeKey}`);
      for (const pr of proofRows || []) {
        if (matchesMediaKey(pr.image_url, safeKey)) {
          proofCandidateIds.push(pr);
        }
      }
    }
    if (params.proofId && !proofCandidateIds.some((p) => p.id === params.proofId)) {
      const { data: explicitProof } = await supabase
        .from('fix_proofs')
        .select('id, report_id, contributor_alias')
        .eq('id', params.proofId)
        .is('archived_at', null)
        .maybeSingle();
      if (explicitProof) proofCandidateIds.push(explicitProof);
    }

    if (proofCandidateIds.length > 0) {
      await supabase
        .from('fix_proofs')
        .update({ archived_at: now })
        .in('id', proofCandidateIds.map((p) => p.id));
      for (const p of proofCandidateIds) {
        if (!archivedProofIds.includes(p.id)) archivedProofIds.push(p.id);
        if (!inferredProofId) inferredProofId = p.id;
        if (!inferredReportId) inferredReportId = p.report_id;
        if (!inferredUploaderAlias && p.contributor_alias) {
          inferredUploaderAlias = p.contributor_alias;
        }
      }

      const affectedParentIds = Array.from(
        new Set(proofCandidateIds.map((p) => p.report_id).filter((rid) => !archivedReportIds.includes(rid)))
      );

      // Archived proofs must deduct from the deterministic evidence ledger.
      if (archivedProofIds.length > 0) {
        await supabase.from('report_fix_votes').delete().in('proof_id', archivedProofIds);
        await supabase
          .from('report_fix_votes')
          .delete()
          .in(
            'client_id',
            archivedProofIds.map((id) => `legacy-proof:${id}`)
          );
      }

      for (const parentId of affectedParentIds) {
        const [{ data: parent }, { data: evidenceRows }] = await Promise.all([
          supabase.from('reports').select('verifications_count, fix_votes_count, status').eq('id', parentId).maybeSingle(),
          supabase
            .from('report_fix_votes')
            .select('tier, weight_points, has_photo, proof_id')
            .eq('report_id', parentId),
        ]);
        if (parent) {
          const res = computeFixResolution({
            verificationsCount: parent.verifications_count || 1,
            rows: ((evidenceRows || []) as Array<{
              tier: number | null;
              weight_points: number | null;
              has_photo: boolean | null;
              proof_id: string | null;
            }>).map((row) => ({
              tier: row.tier,
              weightPoints: row.weight_points,
              hasPhoto: row.has_photo,
              proofId: row.proof_id,
            })),
          });
          await supabase
            .from('reports')
            .update({
              fix_votes_count: res.fixVotesCount,
              fix_photos_count: res.fixPhotosCount,
              status: res.isLikelyFixed ? 'resolved' : parent.status === 'resolved' ? 'reported' : parent.status,
              updated_at: now,
            })
            .eq('id', parentId);
        }
      }
    }

    return { archivedReportIds, archivedProofIds, inferredReportId, inferredProofId, inferredUploaderAlias };
  }

  return withDbLock(async () => {
    const state = await loadStateFromDisk();
    let changed = false;

    for (const report of Object.values(state.reports)) {
      if (report.archivedAt) continue;
      const keyHit =
        safeKey &&
        (matchesMediaKey(report.imageUrl, safeKey) ||
          matchesMediaKey(report.secondaryImageUrl, safeKey) ||
          matchesMediaKey(report.imageThumbnailUrl, safeKey));
      const idHit = params.reportId && report.id === params.reportId;
      if (keyHit || idHit) {
        report.archivedAt = now;
        report.updatedAt = now;
        archivedReportIds.push(report.id);
        if (!inferredReportId) inferredReportId = report.id;
        if (!inferredUploaderAlias && report.anonymousAlias) {
          inferredUploaderAlias = report.anonymousAlias;
        }
        changed = true;
      }
    }

    const touchedParents = new Set<string>();
    for (const proof of Object.values(state.fixProofs)) {
      if (proof.archivedAt) continue;
      const parentArchived = archivedReportIds.includes(proof.reportId);
      const keyHit = safeKey && matchesMediaKey(proof.imageUrl, safeKey);
      const idHit = params.proofId && proof.id === params.proofId;
      if (parentArchived || keyHit || idHit) {
        proof.archivedAt = now;
        archivedProofIds.push(proof.id);
        if (!inferredProofId && (keyHit || idHit)) inferredProofId = proof.id;
        if (!inferredReportId) inferredReportId = proof.reportId;
        if (!inferredUploaderAlias && proof.contributorAlias && (keyHit || idHit)) {
          inferredUploaderAlias = proof.contributorAlias;
        }
        if (!parentArchived) touchedParents.add(proof.reportId);
        changed = true;
      }
    }

    for (const parentId of touchedParents) {
      const parent = state.reports[parentId];
      if (!parent || parent.archivedAt) continue;

      const evidenceRows = backfillLocalEvidenceRows(state, parentId);
      if (!state.fixEvidenceByReport) state.fixEvidenceByReport = {};
      state.fixEvidenceByReport[parentId] = evidenceRows;
      for (const proof of Object.values(state.fixProofs)) {
        if (proof.reportId === parentId && proof.archivedAt) {
          removeEvidenceForProof(evidenceRows, proof.id);
        }
      }

      const res = computeFixResolution({
        verificationsCount: parent.verificationsCount || 1,
        rows: Object.values(evidenceRows),
      });
      parent.fixVotesCount = res.fixVotesCount;
      parent.fixPhotosCount = res.fixPhotosCount;
      parent.updatedAt = now;
      if (!res.isLikelyFixed && parent.status === 'resolved') {
        parent.status = 'reported';
        parent.resolvedAt = null;
      }
    }

    if (changed) {
      await persistStateToDisk(state);
    }

    return { archivedReportIds, archivedProofIds, inferredReportId, inferredProofId, inferredUploaderAlias };
  });
}
