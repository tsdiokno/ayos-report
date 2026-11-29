import { DEFAULT_FIX_QUORUM } from './constants';
import { UrbanReport } from './types';

export const PHOTO_FIX_WEIGHT = 5; // Heavy points for photographic evidence of resolution
export const VOTE_FIX_WEIGHT = 1;  // Regular confirmation vote weight

/**
 * Deterministically computes the resolution threshold, score, and fixed status
 * for an urban report based on community votes and photo proofs.
 */
export function computeResolutionStatus(params: {
  verificationsCount: number;
  fixVotesCount: number;
  fixPhotosCount: number;
}): {
  fixScore: number;
  fixThreshold: number;
  fixPercentage: number;
  isLikelyFixed: boolean;
} {
  const { verificationsCount, fixVotesCount, fixPhotosCount } = params;

  // 1. Calculate weighted points
  // Heavier points for submitting pictures that it is fixed (5x weight)
  const fixScore = (fixVotesCount * VOTE_FIX_WEIGHT) + (fixPhotosCount * PHOTO_FIX_WEIGHT);

  // 2. Deterministic threshold based on corroboration volume
  // An issue with 10 verifications needs ~6 points.
  // An issue with 200+ verifications needs ~21 points (capped at 25).
  const scaledQuorum = Math.ceil(Math.sqrt(Math.max(1, verificationsCount)) * 1.5);
  const fixThreshold = Math.max(DEFAULT_FIX_QUORUM, Math.min(25, scaledQuorum));

  // 3. Accelerated photo quorum:
  // Photographic evidence is hard proof. If at least 2 distinct photo proofs exist
  // and score >= 10, or 1 photo proof exists and score reaches 75% of scaled threshold
  const hasStrongPhotoQuorum = 
    (fixPhotosCount >= 2 && fixScore >= 10) ||
    (fixPhotosCount >= 1 && fixScore >= DEFAULT_FIX_QUORUM && fixScore >= Math.round(fixThreshold * 0.75));

  const isLikelyFixed = fixScore >= fixThreshold || hasStrongPhotoQuorum;

  // 4. Percentage towards consensus
  const targetForPercentage = hasStrongPhotoQuorum && fixScore < fixThreshold ? fixScore : fixThreshold;
  const fixPercentage = Math.min(100, Math.round((fixScore / Math.max(1, targetForPercentage)) * 100));

  return {
    fixScore,
    fixThreshold,
    fixPercentage: isLikelyFixed ? 100 : fixPercentage,
    isLikelyFixed,
  };
}

/**
 * Helper to update a report with recalculated resolution metrics
 */
export function applyResolutionToReport(report: UrbanReport): UrbanReport {
  const result = computeResolutionStatus({
    verificationsCount: report.verificationsCount || 0,
    fixVotesCount: report.fixVotesCount || 0,
    fixPhotosCount: report.fixPhotosCount || (report.fixProofs?.length || 0),
  });

  return {
    ...report,
    fixScore: result.fixScore,
    fixThreshold: result.fixThreshold,
    fixPercentage: result.fixPercentage,
    isLikelyFixed: result.isLikelyFixed,
    status: result.isLikelyFixed ? 'resolved' : (report.status === 'resolved' ? 'acknowledged' : report.status),
  };
}
