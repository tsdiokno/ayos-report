import {
  AGENCY_IDS,
  AgencyId,
  DB_SCHEMA_VERSION,
  FixProofRecord,
  ISSUE_CATEGORIES,
  IssueCategory,
  ReportRecord,
  ReportSeverity,
  ReportStatus,
  REVERSE_GEOCODE_ROAD_CLASSES,
  type ReverseGeocodeRoadClass,
} from '../types';
import { getCoordinatesForReport } from '../photoMetadata';
import {
  isValidSafeId,
  sanitizeCoordinates,
  sanitizeSafeImageUrl,
  sanitizeText,
  stripForbiddenObjectKeys,
  validateSafeUploadedImage,
} from '../security';
import { deriveReportDisplayTitle, formatNearPlaceFallback } from '../reportTitle';
import {
  deriveDeterministicCanonicalId,
  generateUniqueCanonicalId,
  isCanonicalReportId,
} from '../reportId';

const VALID_AGENCIES = new Set<AgencyId>(AGENCY_IDS);

const VALID_CATEGORIES = new Set<IssueCategory>(ISSUE_CATEGORIES);

const VALID_STATUSES = new Set<ReportStatus>([
  'reported',
  'viral_neglect',
  'acknowledged',
  'in_progress',
  'resolved',
]);

const VALID_SEVERITIES = new Set<ReportSeverity>(['critical', 'high', 'moderate']);

export function toSafeIsoString(value: unknown, fallback?: string): string {
  if (typeof value === 'string' && value.trim()) {
    const d = new Date(value);
    if (!isNaN(d.getTime())) return d.toISOString();
  }
  return fallback || new Date().toISOString();
}

function toNonNegativeInt(value: unknown, fallback = 0, max = 1_000_000): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return fallback;
  return Math.min(max, Math.floor(num));
}

export interface NormalizeReportOptions {
  /** Known taken IDs in the target store to avoid collisions on legacy re-keying or fresh minting. */
  takenIds?: Set<string>;
}

/**
 * Coerces, sanitizes, and normalizes any raw v0/v1/v2/v3 report payload into a clean,
 * forward-compatible `ReportRecord` whose canonical `id` is a 6-character Crockford Base32 identifier.
 * Returns `{ record, sourceId }` or `null` if invalid.
 */
export function normalizeReportRecordWithOrigin(
  raw: unknown,
  options?: NormalizeReportOptions
): { record: ReportRecord; sourceId: string } | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const src = stripForbiddenObjectKeys(raw as Record<string, unknown>);

  const rawId = isValidSafeId(src.id) ? src.id.trim() : '';
  const rawTitle = sanitizeText(src.title, 180);
  const rawDisplayTitle = sanitizeText(src.displayTitle, 180);
  const rawDescription = sanitizeText(src.description, 280);
  const hasLocationInput = Boolean(src.location && typeof src.location === 'object');
  if (!rawId && !rawDescription && !rawTitle && !rawDisplayTitle && !hasLocationInput) return null;

  const rawLoc = (
    src.location && typeof src.location === 'object' && !Array.isArray(src.location)
      ? stripForbiddenObjectKeys(src.location as Record<string, unknown>)
      : {}
  ) as Record<string, unknown>;

  const category: IssueCategory = VALID_CATEGORIES.has(src.category as IssueCategory)
    ? (src.category as IssueCategory)
    : 'roads_potholes';

  const primaryAgency: AgencyId = VALID_AGENCIES.has(src.primaryAgency as AgencyId)
    ? (src.primaryAgency as AgencyId)
    : 'LGU_BARANGAY';

  const secondaryAgencies = Array.isArray(src.secondaryAgencies)
    ? Array.from(
        new Set(
          src.secondaryAgencies.filter((a): a is AgencyId => VALID_AGENCIES.has(a as AgencyId))
        )
      ).slice(0, 4)
    : undefined;

  const status: ReportStatus = VALID_STATUSES.has(src.status as ReportStatus)
    ? (src.status as ReportStatus)
    : 'reported';

  const severity: ReportSeverity = VALID_SEVERITIES.has(src.severity as ReportSeverity)
    ? (src.severity as ReportSeverity)
    : 'moderate';

  const createdAt = toSafeIsoString(src.createdAt);
  const updatedAt = toSafeIsoString(src.updatedAt, createdAt);

  // No invented defaults: an empty city/province stays empty and is visible as unconfirmed.
  // The old `|| 'Quezon City'` / `|| 'Metro Manila'` fabricated jurisdiction for agency routing.
  const city = sanitizeText(rawLoc.city, 80);
  const cityCode = sanitizeText(rawLoc.cityCode, 24);
  const barangay = sanitizeText(rawLoc.barangay, 80);
  const street =
    sanitizeText(rawLoc.street, 140) || (barangay ? formatNearPlaceFallback(barangay) : city);
  const province = sanitizeText(rawLoc.province, 80);
  const regionId = sanitizeText(rawLoc.regionId, 32);
  const region = sanitizeText(rawLoc.region, 64);
  const landmark = sanitizeText(rawLoc.landmark, 120);
  const rawRoadClass = sanitizeText(rawLoc.roadClass, 40);
  const roadClass: ReverseGeocodeRoadClass | undefined = (
    REVERSE_GEOCODE_ROAD_CLASSES as readonly string[]
  ).includes(rawRoadClass)
    ? (rawRoadClass as ReverseGeocodeRoadClass)
    : undefined;

  const derivedTitle = deriveReportDisplayTitle({
    category,
    location: { street, barangay, city, province },
  });
  const candidateLegacyTitle =
    rawTitle && rawTitle.toLowerCase() !== derivedTitle.toLowerCase() ? rawTitle : '';
  const description =
    rawDescription && rawDescription.toLowerCase() !== derivedTitle.toLowerCase()
      ? rawDescription
      : candidateLegacyTitle;

  const imageUrl = sanitizeSafeImageUrl(src.imageUrl);
  const rawSecondary = sanitizeSafeImageUrl(src.secondaryImageUrl, '');
  const secondaryImageUrl =
    rawSecondary && rawSecondary !== imageUrl ? rawSecondary : undefined;
  const imageThumbnailUrl = sanitizeSafeImageUrl(src.imageThumbnailUrl, imageUrl);

  const parsedCoords =
    sanitizeCoordinates(rawLoc.coordinates) ||
    getCoordinatesForReport({ location: { city }, imageUrl });

  const embeddedProofsCount = Array.isArray(src.fixProofs) ? src.fixProofs.length : 0;

  // Enforce canonical 6-char Crockford Base32 ID as sole record heading/identifier.
  const taken = options?.takenIds;
  let canonicalId: string;
  if (isCanonicalReportId(rawId) && (!taken || !taken.has(rawId))) {
    canonicalId = rawId;
  } else if (rawId) {
    canonicalId = deriveDeterministicCanonicalId(rawId, taken);
  } else {
    canonicalId = generateUniqueCanonicalId(taken || new Set());
  }
  if (taken) {
    taken.add(canonicalId);
  }

  return {
    sourceId: rawId || canonicalId,
    record: {
      id: canonicalId,
      schemaVersion: DB_SCHEMA_VERSION,
      description,
      category,
      primaryAgency,
      ...(secondaryAgencies && secondaryAgencies.length > 0 ? { secondaryAgencies } : {}),
      agencyRationale:
        sanitizeText(src.agencyRationale, 320) ||
        'Assigned based on local civic infrastructure jurisdiction.',
      location: {
        street,
        barangay,
        city,
        ...(cityCode ? { cityCode } : {}),
        province,
        ...(regionId ? { regionId } : {}),
        ...(region ? { region } : {}),
        ...(landmark ? { landmark } : {}),
        ...(roadClass ? { roadClass } : {}),
        coordinates: parsedCoords,
      },
      imageUrl,
      ...(secondaryImageUrl ? { secondaryImageUrl } : {}),
      imageThumbnailUrl,
      imageSizeKb: toNonNegativeInt(src.imageSizeKb, 48, 500),
      imageBytes: toNonNegativeInt(
        src.imageBytes,
        toNonNegativeInt(src.imageSizeKb, 0, 500) * 1024,
        1_000_000
      ),
      verificationsCount: Math.max(1, toNonNegativeInt(src.verificationsCount, 1, 10_000_000)),
      fixVotesCount: toNonNegativeInt(src.fixVotesCount, 0, 1_000_000),
      fixPhotosCount: Math.max(
        toNonNegativeInt(src.fixPhotosCount, 0, 10_000),
        embeddedProofsCount
      ),
      status,
      severity,
      anonymousAlias: sanitizeText(src.anonymousAlias, 60) || 'Anonymous Citizen',
      createdAt,
      updatedAt,
      resolvedAt:
        typeof src.resolvedAt === 'string'
          ? toSafeIsoString(src.resolvedAt)
          : status === 'resolved'
          ? updatedAt
          : null,
      compactedAt: typeof src.compactedAt === 'string' ? toSafeIsoString(src.compactedAt) : null,
      isDemo: Boolean(src.isDemo),
      archivedAt: typeof src.archivedAt === 'string' ? toSafeIsoString(src.archivedAt) : null,
    },
  };
}

/**
 * Coerces, sanitizes, and normalizes a raw report payload into a clean `ReportRecord`.
 */
export function normalizeReportRecord(
  raw: unknown,
  options?: NormalizeReportOptions
): ReportRecord | null {
  return normalizeReportRecordWithOrigin(raw, options)?.record ?? null;
}

/**
 * Coerces, sanitizes, and normalizes a citizen fix proof record.
 */
export function normalizeFixProofRecord(
  raw: unknown,
  fallbackReportId?: string
): FixProofRecord | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const src = stripForbiddenObjectKeys(raw as Record<string, unknown>);

  const rawReportId = isValidSafeId(src.reportId)
    ? src.reportId.trim()
    : isValidSafeId(fallbackReportId)
    ? fallbackReportId.trim()
    : '';
  const imageUrl = validateSafeUploadedImage(src.imageUrl);
  if (!rawReportId || !imageUrl) return null;

  const id = isValidSafeId(src.id)
    ? src.id.trim()
    : `proof-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

  return {
    id,
    schemaVersion: DB_SCHEMA_VERSION,
    reportId: rawReportId,
    imageUrl,
    imageBytes: toNonNegativeInt(src.imageBytes, 0, 1_000_000),
    submittedAt: toSafeIsoString(src.submittedAt),
    contributorAlias: sanitizeText(src.contributorAlias, 60) || 'Anonymous Resident',
    isDemo: Boolean(src.isDemo),
    compactedAt: typeof src.compactedAt === 'string' ? toSafeIsoString(src.compactedAt) : null,
    archivedAt: typeof src.archivedAt === 'string' ? toSafeIsoString(src.archivedAt) : null,
  };
}
