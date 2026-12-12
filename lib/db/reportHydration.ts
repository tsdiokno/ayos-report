import {
  ClientInteractionState,
  FixProof,
  FixProofRecord,
  ReportRecord,
  UrbanReport,
} from '../types';
import { DEFAULT_FIX_QUORUM } from '../constants';
import { applyResolutionToReport } from '../resolutionLogic';
import { deriveReportDisplayTitle } from '../reportTitle';
import { resolvePublicAssetUrl } from '../assetUrl';
import { PRIVATE_AUTHOR_LABEL } from '../reportAuthorPrivacy';

/**
 * Hydrates a normalized `ReportRecord` into the UI view model (`UrbanReport`),
 * deriving `displayTitle` dynamically from mutable entry attributes while preserving `id`
 * as the sole canonical entry identifier.
 */
export function hydrateUrbanReport(
  record: ReportRecord,
  proofsForReport: FixProofRecord[],
  interactions?: Pick<
    ClientInteractionState,
    'verifiedReportIds' | 'fixedVoteReportIds' | 'savedReportIds' | 'authoredReportIds' | 'authoredProofIds'
  >
): UrbanReport {
  const authoredProofIds = interactions?.authoredProofIds ?? [];
  const activeProofs: FixProof[] = proofsForReport
    .filter((p) => !p.archivedAt)
    .sort((a, b) => new Date(b.submittedAt).getTime() - new Date(a.submittedAt).getTime())
    .map((p) => ({
      id: p.id,
      reportId: p.reportId,
      imageUrl: resolvePublicAssetUrl(p.imageUrl),
      submittedAt: p.submittedAt,
      // The uploader's handle never reaches the view model; ownership is carried as a
      // boolean so the UI can say "You" for this device and "Someone" for everyone else.
      contributorAlias: PRIVATE_AUTHOR_LABEL,
      userAuthored: authoredProofIds.includes(p.id),
      notes: p.notes,
    }));

  const effectivePhotosCount = Math.max(record.fixPhotosCount || 0, activeProofs.length);

  const displayTitle = deriveReportDisplayTitle({
    category: record.category,
    location: record.location,
    primaryAgency: record.primaryAgency,
    severity: record.severity,
  });
  const trimmedDescription = (record.description || '').trim();
  const resolvedDescription =
    trimmedDescription && trimmedDescription.toLowerCase() !== displayTitle.toLowerCase()
      ? trimmedDescription
      : '';

  const draft: UrbanReport = {
    id: record.id,
    schemaVersion: record.schemaVersion,
    displayTitle,
    description: resolvedDescription,
    category: record.category,
    primaryAgency: record.primaryAgency,
    secondaryAgencies: record.secondaryAgencies,
    agencyRationale: record.agencyRationale,
    location: record.location,
    imageUrl: resolvePublicAssetUrl(record.imageUrl),
    ...(record.secondaryImageUrl
      ? { secondaryImageUrl: resolvePublicAssetUrl(record.secondaryImageUrl) }
      : {}),
    imageThumbnailUrl: resolvePublicAssetUrl(record.imageThumbnailUrl || record.imageUrl),
    imageSizeKb: record.imageSizeKb,
    ...(typeof record.imageBytes === 'number' ? { imageBytes: record.imageBytes } : {}),
    verificationsCount: record.verificationsCount,
    userVerified: interactions ? interactions.verifiedReportIds.includes(record.id) : false,
    userSaved:
      interactions && Array.isArray(interactions.savedReportIds)
        ? interactions.savedReportIds.includes(record.id)
        : false,
    fixVotesCount: record.fixVotesCount,
    fixPhotosCount: effectivePhotosCount,
    fixProofs: activeProofs,
    fixScore: 0,
    fixThreshold: DEFAULT_FIX_QUORUM,
    fixPercentage: 0,
    isLikelyFixed: false,
    userVotedFixed: interactions ? interactions.fixedVoteReportIds.includes(record.id) : false,
    status: record.status,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    severity: record.severity,
    // The author's handle is never part of the view model; `userAuthored` is what the UI
    // reads (`lib/reportAuthorPrivacy.ts`).
    anonymousAlias: PRIVATE_AUTHOR_LABEL,
    userAuthored: interactions?.authoredReportIds?.includes(record.id) ?? false,
  };

  return applyResolutionToReport(draft);
}
