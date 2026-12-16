import {
  DISPATCH_FOLLOWUP_MILESTONES,
  DISPATCH_FOLLOWUP_PREFIX_WEIGHT_CAP,
  DISPATCH_FOLLOWUP_VELOCITY_WINDOW_MS,
} from '../constants';

/**
 * Server-only confirmation scoring for milestone follow-ups.
 *
 * Every stored confirmation ("I saw this too") row contributes at most `Δt / 180 s` against the
 * previous row's timestamp (`t₀` = report creation), capped at 1 per vote, so a burst of votes in
 * one minute can add at most one point. Weights are then summed per salted IP-prefix bucket and
 * each bucket is capped, so one network can never carry a report across a milestone on its own.
 * The result is a float, recomputed deterministically from stored rows, never persisted and never
 * exposed to clients — the public verification count is untouched.
 */

export interface ConfirmationVoteSample {
  createdAt: string;
  ipPrefixHash?: string | null;
}

export interface FollowUpMilestone {
  threshold: number;
  floorMs: number;
}

const LEGACY_PREFIX_BUCKET = 'legacy';

function parseTimeMs(value: string): number | null {
  const ms = new Date(value).getTime();
  return Number.isFinite(ms) ? ms : null;
}

export function computeEffectiveConfirmationScore(params: {
  votes: readonly ConfirmationVoteSample[];
  reportCreatedAt: string;
}): number {
  const samples: Array<{ vote: ConfirmationVoteSample; index: number; timeMs: number }> = [];
  params.votes.forEach((vote, index) => {
    const timeMs = parseTimeMs(vote.createdAt);
    if (timeMs !== null) samples.push({ vote, index, timeMs });
  });
  if (samples.length === 0) return 0;

  samples.sort((a, b) => a.timeMs - b.timeMs || a.index - b.index);

  const reportCreatedMs = parseTimeMs(params.reportCreatedAt);
  let previousMs = reportCreatedMs ?? samples[0].timeMs;
  const bucketWeights = new Map<string, number>();

  for (const sample of samples) {
    const deltaMs = Math.max(0, sample.timeMs - previousMs);
    previousMs = Math.max(previousMs, sample.timeMs);
    const weight = Math.min(1, deltaMs / DISPATCH_FOLLOWUP_VELOCITY_WINDOW_MS);
    if (weight <= 0) continue;
    const bucket =
      (sample.vote.ipPrefixHash || '').trim().toLowerCase() || LEGACY_PREFIX_BUCKET;
    bucketWeights.set(bucket, (bucketWeights.get(bucket) ?? 0) + weight);
  }

  let score = 0;
  for (const bucketWeight of bucketWeights.values()) {
    score += Math.min(DISPATCH_FOLLOWUP_PREFIX_WEIGHT_CAP, bucketWeight);
  }
  return score;
}

/**
 * The lowest unclaimed milestone whose threshold the score has reached **and** whose time floor
 * the report has passed. Returns null when nothing is due.
 */
export function selectEligibleFollowUpMilestone(params: {
  score: number;
  reportCreatedAt: string;
  nowMs?: number;
  claimedMilestones: readonly number[];
}): FollowUpMilestone | null {
  const createdMs = parseTimeMs(params.reportCreatedAt);
  if (createdMs === null) return null;

  const nowMs = params.nowMs ?? Date.now();
  const ageMs = nowMs - createdMs;
  if (ageMs < 0) return null;

  const claimed = new Set(params.claimedMilestones.map(Number));
  for (const milestone of DISPATCH_FOLLOWUP_MILESTONES) {
    if (claimed.has(milestone.threshold)) continue;
    if (params.score >= milestone.threshold && ageMs >= milestone.floorMs) {
      return { threshold: milestone.threshold, floorMs: milestone.floorMs };
    }
  }
  return null;
}
