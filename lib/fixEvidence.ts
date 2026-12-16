/**
 * Server-only deterministic fix evidence engine.
 *
 * Never import this module from `components/`, `hooks/` or client storage: tier definitions,
 * weights, radii and threshold math must not ship to the browser bundle. Clients send raw
 * provenance (`photoMeta`, `fixLocation`) and receive only the final `isLikelyFixed` state.
 */
import type { ReportRecord } from './types';
import type { FixLocationInput, FixPhotoMeta } from './types';
import { getDistanceKm } from './photoLocationData';

export type FixEvidenceTier = 1 | 2 | 3 | 4 | 5 | 6;

/**
 * Integer centipoints (1.00 === 100) so accumulation is exact and order-independent.
 *
 * T1 EXIF-verified photo  = 1.00
 * T2 telemetry photo      = 0.75
 * T3 manual-pin photo     = 0.50
 * T4 proximate vote       = 0.35
 * T5 neighborhood vote    = 0.15
 * T6 remote / no-location = 0.02
 */
export const FIX_EVIDENCE_WEIGHT_POINTS: Record<FixEvidenceTier, number> = {
  1: 100,
  2: 75,
  3: 50,
  4: 35,
  5: 15,
  6: 2,
};

const FIX_EVIDENCE_BASE_THRESHOLD_POINTS = 175;
const FIX_EVIDENCE_MAX_THRESHOLD_POINTS = 250;
const FIX_EVIDENCE_THRESHOLD_SCALE_POINTS = 25;

const FIX_EVIDENCE_T1_RADIUS_METERS = 30;
const FIX_EVIDENCE_T2_RADIUS_METERS = 100;
const FIX_EVIDENCE_T4_RADIUS_METERS = 50;
const FIX_EVIDENCE_T5_RADIUS_METERS = 500;
/** EXIF GPS vs the resolved fix location disagreeing by more than this means tamper/downgrade. */
const FIX_EVIDENCE_EXIF_DISAGREEMENT_METERS = 50;
/** A capture older than this (or predating the report) cannot be T1. */
const FIX_EVIDENCE_MAX_CAPTURE_AGE_MS = 24 * 60 * 60_000;
/** Clock-skew tolerance for a camera timestamp ahead of the server. */
const FIX_EVIDENCE_FUTURE_TOLERANCE_MS = 24 * 60 * 60_000;

export type FixEvidenceKind = 'photo' | 'vote';

export interface FixEvidenceAssessment {
  tier: FixEvidenceTier;
  weightPoints: number;
  distanceMeters: number | null;
  hasPhoto: boolean;
}

export interface FixEvidenceRowLike {
  tier?: number | null;
  weightPoints?: number | null;
  hasPhoto?: boolean | null;
  proofId?: string | null;
}

type ReportAnchor = Pick<ReportRecord, 'createdAt' | 'location'>;

function toFiniteMs(value: string | undefined | null): number | null {
  if (!value) return null;
  const ms = new Date(value).getTime();
  return Number.isFinite(ms) ? ms : null;
}

function distanceMetersBetween(
  a: { lat: number; lng: number } | undefined | null,
  b: { lat: number; lng: number } | undefined | null
): number | null {
  if (!a || !b) return null;
  const lat1 = Number(a.lat);
  const lng1 = Number(a.lng);
  const lat2 = Number(b.lat);
  const lng2 = Number(b.lng);
  if (![lat1, lng1, lat2, lng2].every(Number.isFinite)) return null;
  return Math.round(getDistanceKm(lat1, lng1, lat2, lng2) * 1000);
}

function normalizeTier(value: number | null | undefined): FixEvidenceTier {
  if (value === 1 || value === 2 || value === 3 || value === 4 || value === 5 || value === 6) {
    return value;
  }
  return 6;
}

function normalizeEvidenceWeightPoints(
  tier: number | null | undefined,
  weightPoints: number | null | undefined
): number {
  const normalizedTier = normalizeTier(tier);
  if (
    typeof weightPoints === 'number' &&
    Number.isFinite(weightPoints) &&
    weightPoints > 0 &&
    weightPoints <= 100
  ) {
    return Math.round(weightPoints);
  }
  return FIX_EVIDENCE_WEIGHT_POINTS[normalizedTier];
}

/**
 * Classifies one submission into the deterministic evidence scale. All inputs are raw facts;
 * the function performs no I/O and never exposes its result to a client.
 */
export function assessFixEvidence(params: {
  report: ReportAnchor;
  kind: FixEvidenceKind;
  photoMeta?: FixPhotoMeta | null;
  fixLocation?: FixLocationInput | null;
  now?: number;
}): FixEvidenceAssessment {
  const { report, kind, photoMeta, fixLocation } = params;
  const nowMs = params.now ?? Date.now();
  const anchor = report.location?.coordinates ?? null;
  const location = fixLocation?.coordinates ?? null;
  const distanceMeters = distanceMetersBetween(location, anchor);

  if (kind === 'vote') {
    let tier: FixEvidenceTier = 6;
    if (location && distanceMeters !== null) {
      if (distanceMeters <= FIX_EVIDENCE_T4_RADIUS_METERS) tier = 4;
      else if (distanceMeters <= FIX_EVIDENCE_T5_RADIUS_METERS) tier = 5;
    }
    return {
      tier,
      weightPoints: FIX_EVIDENCE_WEIGHT_POINTS[tier],
      distanceMeters,
      hasPhoto: false,
    };
  }

  const exifGps = photoMeta?.exifGps ?? null;
  const capturedAtMs = toFiniteMs(photoMeta?.capturedAt);
  const reportCreatedMs = toFiniteMs(report.createdAt);
  const source = fixLocation?.source;

  const exifToFixDistance = exifGps && location ? distanceMetersBetween(exifGps, location) : null;
  const exifLocationDisagrees =
    exifToFixDistance !== null && exifToFixDistance > FIX_EVIDENCE_EXIF_DISAGREEMENT_METERS;

  const captureFresh =
    capturedAtMs !== null &&
    capturedAtMs <= nowMs + FIX_EVIDENCE_FUTURE_TOLERANCE_MS &&
    nowMs - capturedAtMs <= FIX_EVIDENCE_MAX_CAPTURE_AGE_MS &&
    (reportCreatedMs === null || capturedAtMs >= reportCreatedMs);

  const captureStale = capturedAtMs !== null && !captureFresh;

  let tier: FixEvidenceTier = 3;
  if (!exifLocationDisagrees && !captureStale) {
    const anchored = distanceMeters !== null;
    if (
      source === 'exif' &&
      exifGps &&
      captureFresh &&
      anchored &&
      (distanceMeters as number) <= FIX_EVIDENCE_T1_RADIUS_METERS
    ) {
      tier = 1;
    } else if (
      (source === 'device_gps' || (Boolean(exifGps) && capturedAtMs === null)) &&
      anchored &&
      (distanceMeters as number) <= FIX_EVIDENCE_T2_RADIUS_METERS
    ) {
      tier = 2;
    } else if (source === 'exif' && exifGps && captureFresh && !anchored) {
      // No report anchor to compare against: stay conservative.
      tier = 2;
    }
  }

  return {
    tier,
    weightPoints: FIX_EVIDENCE_WEIGHT_POINTS[tier],
    distanceMeters,
    hasPhoto: true,
  };
}

/** Only a strictly higher-weight submission replaces a device's active evidence row. */
export function isFixEvidenceUpgrade(existingWeightPoints: number, nextWeightPoints: number): boolean {
  return nextWeightPoints > existingWeightPoints;
}

function computeFixThresholdPoints(verificationsCount: number): number {
  const safeVerifications =
    Number.isFinite(verificationsCount) && verificationsCount > 1 ? verificationsCount : 1;
  const scaled =
    FIX_EVIDENCE_BASE_THRESHOLD_POINTS +
    Math.round(FIX_EVIDENCE_THRESHOLD_SCALE_POINTS * Math.log10(safeVerifications));
  return Math.min(
    FIX_EVIDENCE_MAX_THRESHOLD_POINTS,
    Math.max(FIX_EVIDENCE_BASE_THRESHOLD_POINTS, scaled)
  );
}

export interface FixResolutionResult {
  scorePoints: number;
  thresholdPoints: number;
  hasPhotoEvidence: boolean;
  isLikelyFixed: boolean;
  fixVotesCount: number;
  fixPhotosCount: number;
}

/**
 * Derives the authoritative resolution state from the active per-device evidence rows.
 * A no-photo vote can never close an issue; visual proof is mandatory.
 */
export function computeFixResolution(params: {
  verificationsCount: number;
  rows: FixEvidenceRowLike[];
}): FixResolutionResult {
  let scorePoints = 0;
  let hasPhotoEvidence = false;
  let fixVotesCount = 0;
  let fixPhotosCount = 0;

  for (const row of params.rows) {
    const tier = normalizeTier(row.tier);
    const weight = normalizeEvidenceWeightPoints(tier, row.weightPoints);
    scorePoints += weight;
    if (tier <= 3) {
      hasPhotoEvidence = true;
      fixPhotosCount += 1;
    } else {
      fixVotesCount += 1;
    }
  }

  const thresholdPoints = computeFixThresholdPoints(params.verificationsCount);
  return {
    scorePoints,
    thresholdPoints,
    hasPhotoEvidence,
    isLikelyFixed: hasPhotoEvidence && scorePoints >= thresholdPoints,
    fixVotesCount,
    fixPhotosCount,
  };
}

