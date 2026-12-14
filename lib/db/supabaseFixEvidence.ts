/**
 * Server-only loader for the hosted fix evidence ledger (`report_fix_votes`).
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { normalizeTierValue, normalizeWeightValue, type ServerFixEvidenceRecord } from '../serverFixLedger';

interface DbFixEvidenceRow {
  client_id: string;
  has_photo: boolean | null;
  tier: number | null;
  weight_points: number | null;
  distance_m: number | null;
  proof_id: string | null;
  created_at?: string | null;
  updated_at?: string | null;
}

export async function loadSupabaseFixEvidenceRows(
  supabase: SupabaseClient,
  reportId: string
): Promise<Record<string, ServerFixEvidenceRecord>> {
  const now = new Date().toISOString();
  const rows: Record<string, ServerFixEvidenceRecord> = {};

  const { data, error } = await supabase
    .from('report_fix_votes')
    .select('client_id, has_photo, tier, weight_points, distance_m, proof_id, created_at, updated_at')
    .eq('report_id', reportId);

  if (!error && Array.isArray(data)) {
    for (const raw of data as DbFixEvidenceRow[]) {
      const hasPhoto = Boolean(raw.has_photo);
      const tier = normalizeTierValue(raw.tier, hasPhoto);
      rows[raw.client_id] = {
        clientId: raw.client_id,
        hasPhoto: tier <= 3 || hasPhoto,
        tier,
        weightPoints: normalizeWeightValue(tier, raw.weight_points),
        distanceMeters: typeof raw.distance_m === 'number' ? raw.distance_m : null,
        proofId: raw.proof_id ?? null,
        createdAt: raw.created_at || now,
        updatedAt: raw.updated_at || raw.created_at || now,
      };
    }
    return rows;
  }

  // Fallback for a deployment that has not applied the ledger extension yet.
  const { data: legacyVotes } = await supabase
    .from('report_fix_votes')
    .select('client_id, has_photo, created_at')
    .eq('report_id', reportId);
  for (const raw of (legacyVotes || []) as Array<{
    client_id: string;
    has_photo: boolean | null;
    created_at?: string | null;
  }>) {
    const hasPhoto = Boolean(raw.has_photo);
    const tier = hasPhoto ? 2 : 6;
    rows[raw.client_id] = {
      clientId: raw.client_id,
      hasPhoto,
      tier,
      weightPoints: normalizeWeightValue(tier, null),
      distanceMeters: null,
      proofId: null,
      createdAt: raw.created_at || now,
      updatedAt: raw.created_at || now,
    };
  }
  const { data: legacyProofs } = await supabase
    .from('fix_proofs')
    .select('id, submitted_at')
    .eq('report_id', reportId)
    .is('archived_at', null);
  for (const proof of (legacyProofs || []) as Array<{ id: string; submitted_at?: string }>) {
    const key = `legacy-proof:${proof.id}`;
    rows[key] = {
      clientId: key,
      hasPhoto: true,
      tier: 2,
      weightPoints: normalizeWeightValue(2, null),
      distanceMeters: null,
      proofId: proof.id,
      createdAt: proof.submitted_at || now,
      updatedAt: proof.submitted_at || now,
    };
  }
  return rows;
}
