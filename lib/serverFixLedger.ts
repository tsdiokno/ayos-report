/**
 * Server-only shape helpers for the deterministic fix evidence ledger.
 *
 * Local (non-Supabase) persistence stores the ledger alongside the normalized database state,
 * but the ledger is never part of the public snapshot or the browser cache.
 */
import type { NormalizedDatabaseState } from './types';
import { FIX_EVIDENCE_WEIGHT_POINTS, type FixEvidenceAssessment } from './fixEvidence';

export interface ServerFixEvidenceRecord {
  clientId: string;
  hasPhoto: boolean;
  tier: number;
  weightPoints: number;
  distanceMeters: number | null;
  proofId: string | null;
  createdAt: string;
  updatedAt: string;
  isDemo?: boolean;
}

type ServerFixEvidenceMap = Record<string, Record<string, ServerFixEvidenceRecord>>;

export type ServerDatabaseState = NormalizedDatabaseState & {
  fixEvidenceByReport?: ServerFixEvidenceMap;
};

export function buildNextFixEvidenceRecord(params: {
  clientId: string;
  assessment: FixEvidenceAssessment;
  existingRow: ServerFixEvidenceRecord | null;
  proofId: string | null;
  now: string;
  isDemo: boolean;
}): ServerFixEvidenceRecord {
  const { clientId, assessment, existingRow, proofId, now, isDemo } = params;
  return {
    clientId,
    hasPhoto: assessment.hasPhoto,
    tier: assessment.tier,
    weightPoints: assessment.weightPoints,
    distanceMeters: assessment.distanceMeters,
    proofId: proofId ?? existingRow?.proofId ?? null,
    createdAt: existingRow?.createdAt ?? now,
    updatedAt: now,
    isDemo,
  };
}

export function normalizeTierValue(value: unknown, hasPhoto: boolean): number {
  if (value === 1 || value === 2 || value === 3 || value === 4 || value === 5 || value === 6) {
    return value;
  }
  return hasPhoto ? 2 : 6;
}

export function normalizeWeightValue(tier: number, value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= 100) {
    return Math.round(value);
  }
  if (tier === 1 || tier === 2 || tier === 3 || tier === 4 || tier === 5 || tier === 6) {
    return FIX_EVIDENCE_WEIGHT_POINTS[tier];
  }
  return FIX_EVIDENCE_WEIGHT_POINTS[6];
}

/**
 * Lazily derives legacy ledger rows for a report that predates the ledger: historical votes
 * become T6 rows, historical proofs become T2 legacy rows keyed by proof id.
 */
export function backfillLocalEvidenceRows(
  state: ServerDatabaseState,
  reportId: string
): Record<string, ServerFixEvidenceRecord> {
  const existing = state.fixEvidenceByReport?.[reportId];
  if (existing) return existing;

  const rows: Record<string, ServerFixEvidenceRecord> = {};
  const legacyVotes = state.fixVotesByReport?.[reportId] || [];
  for (const clientId of legacyVotes) {
    if (!clientId) continue;
    rows[clientId] = {
      clientId,
      hasPhoto: false,
      tier: 6,
      weightPoints: FIX_EVIDENCE_WEIGHT_POINTS[6],
      distanceMeters: null,
      proofId: null,
      createdAt: state.reports[reportId]?.updatedAt || state.updatedAt,
      updatedAt: state.reports[reportId]?.updatedAt || state.updatedAt,
      isDemo: state.reports[reportId]?.isDemo,
    };
  }

  for (const proof of Object.values(state.fixProofs)) {
    if (proof.reportId !== reportId || proof.archivedAt) continue;
    const legacyKey = `legacy-proof:${proof.id}`;
    rows[legacyKey] = {
      clientId: legacyKey,
      hasPhoto: true,
      tier: 2,
      weightPoints: FIX_EVIDENCE_WEIGHT_POINTS[2],
      distanceMeters: null,
      proofId: proof.id,
      createdAt: proof.submittedAt,
      updatedAt: proof.submittedAt,
      isDemo: proof.isDemo,
    };
  }

  return rows;
}

/** Removes ledger rows bound to archived/removed proof ids (and legacy proof keys). */
export function removeEvidenceForProof(
  rows: Record<string, ServerFixEvidenceRecord>,
  proofId: string
): boolean {
  let removed = false;
  for (const [key, row] of Object.entries(rows)) {
    if (row.proofId === proofId || key === `legacy-proof:${proofId}`) {
      delete rows[key];
      removed = true;
    }
  }
  return removed;
}
