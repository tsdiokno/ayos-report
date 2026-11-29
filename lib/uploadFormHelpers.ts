import {
  AgencyId,
  DB_SCHEMA_VERSION,
  IssueCategory,
  UrbanReport,
  VisualRoadEnvironment,
} from './types';
import {
  DEFAULT_FIX_QUORUM,
  DEFAULT_PH_COORDS,
} from './constants';
import { IS_DUMMY_MODE_ENABLED } from './demoConfig';
import { deriveReportDisplayTitle, formatNearPlaceFallback } from './reportTitle';
import { generateCandidateCanonicalId } from './reportId';
import { PH_REGIONS, getCityByName } from './phLocations';
import { PhotoLocationMetadata, PRESET_PHOTO_METADATA, type GeocodedAddress } from './photoMetadata';
import { isWithinPhilippines } from './phBounds';
import { moderateText } from './moderation/text';
import type { ModerationField } from './moderation/types';

export const NEUTRAL_INITIAL_META: PhotoLocationMetadata = {
  success: false,
  source: 'default_fallback',
  metadataStatus: 'valid_ph',
  street: '',
  barangay: 'Ermita',
  city: 'City of Manila',
  regionId: 'NCR',
  province: 'Metro Manila',
  landmark: '',
  coordinates: { ...DEFAULT_PH_COORDS },
  detailsText: 'Move map pin or upload a photo to set location',
};

export function getInitialLocationMeta(): PhotoLocationMetadata {
  if (IS_DUMMY_MODE_ENABLED) {
    return (
      PRESET_PHOTO_METADATA['/images/ph_road_pothole_1793237331296.jpg'] || NEUTRAL_INITIAL_META
    );
  }
  return NEUTRAL_INITIAL_META;
}

export function toPresetGeocodedAddress(meta: PhotoLocationMetadata): GeocodedAddress | null {
  if (meta.source !== 'preset_metadata') return null;
  const formattedParts = [
    meta.street || null,
    meta.barangay ? `Brgy. ${meta.barangay}` : null,
    meta.city || null,
  ].filter(Boolean);

  return {
    street: meta.street,
    barangay: meta.barangay,
    city: meta.city,
    province: meta.province,
    regionId: meta.regionId,
    landmark: meta.landmark,
    countryCode: 'ph',
    countryName: 'Philippines',
    isInPhilippines: true,
    formattedAddress: formattedParts.join(', ') || meta.detailsText,
    roadClass: 'unknown',
    source: 'local_database',
  };
}

export function buildNewReportPayload(params: {
  street: string;
  selectedBarangay: string;
  selectedCityName: string;
  selectedProvince?: string;
  selectedRegionId: string;
  landmark: string;
  mapCoordinates: { lat: number; lng: number };
  category: IssueCategory;
  description: string;
  assignedAgency: AgencyId;
  agencyRationale: string;
  imageDataUrl: string;
  imageSizeKb: number;
  imageBytes?: number;
  isSevere: boolean;
  chosenUsername: string;
}): UrbanReport {
  const {
    street,
    selectedBarangay,
    selectedCityName,
    selectedProvince,
    selectedRegionId,
    landmark,
    mapCoordinates,
    category,
    description,
    assignedAgency,
    agencyRationale,
    imageDataUrl,
    imageSizeKb,
    imageBytes,
    isSevere,
    chosenUsername,
  } = params;

  const resolvedStreet = street.trim() || formatNearPlaceFallback(selectedBarangay);
  const reg = PH_REGIONS.find((r) => r.id === selectedRegionId);
  const cityInfo = getCityByName(selectedCityName);
  const candidateId = generateCandidateCanonicalId();
  const nowIso = new Date().toISOString();

  const resolvedLocation = {
    street: resolvedStreet,
    barangay: selectedBarangay,
    city: selectedCityName,
    province: selectedProvince?.trim() || (cityInfo ? cityInfo.province : 'Metro Manila'),
    regionId: selectedRegionId,
    region: reg ? reg.shortName : 'NCR',
    landmark: landmark.trim() || undefined,
    coordinates: mapCoordinates,
  };

  return {
    id: candidateId,
    schemaVersion: DB_SCHEMA_VERSION,
    displayTitle: deriveReportDisplayTitle({ category, location: resolvedLocation }),
    description: description.trim(),
    category,
    primaryAgency: assignedAgency,
    agencyRationale,
    location: resolvedLocation,
    imageUrl: imageDataUrl,
    imageThumbnailUrl: imageDataUrl,
    imageSizeKb,
    ...(typeof imageBytes === 'number' && imageBytes > 0 ? { imageBytes } : {}),
    verificationsCount: 1,
    userVerified: true,
    fixVotesCount: 0,
    fixPhotosCount: 0,
    fixProofs: [],
    fixScore: 0,
    fixThreshold: DEFAULT_FIX_QUORUM,
    fixPercentage: 0,
    isLikelyFixed: false,
    status: 'reported',
    createdAt: nowIso,
    updatedAt: nowIso,
    severity: isSevere ? 'critical' : 'moderate',
    anonymousAlias: chosenUsername,
  };
}

export function validateUploadPreSubmit(params: {
  imageDataUrl: string;
  isMapPinInPh: boolean;
  mapCoordinates: { lat: number; lng: number };
  requiresExplicitPhPin: boolean;
  hasUserPinnedInPh: boolean;
  metadataStatus?: PhotoLocationMetadata['metadataStatus'];
  description: string;
  isTurnstileMissingInProd: boolean;
  isClientTurnstileEnabled: boolean;
  turnstileToken: string | null;
}): { ok: true } | { ok: false; field?: ModerationField; message: string } {
  const {
    imageDataUrl,
    isMapPinInPh,
    mapCoordinates,
    requiresExplicitPhPin,
    hasUserPinnedInPh,
    metadataStatus,
    description,
    isTurnstileMissingInProd,
    isClientTurnstileEnabled,
    turnstileToken,
  } = params;

  if (!IS_DUMMY_MODE_ENABLED && !imageDataUrl) {
    return {
      ok: false,
      field: 'photo',
      message: 'Please upload or take a photo of the issue.',
    };
  }
  if (!isMapPinInPh || !isWithinPhilippines(mapCoordinates.lat, mapCoordinates.lng)) {
    return {
      ok: false,
      message: 'Pinned location must be within the Philippines.',
    };
  }
  if (requiresExplicitPhPin && !hasUserPinnedInPh) {
    return {
      ok: false,
      message:
        metadataStatus === 'outside_ph'
          ? 'This photo’s metadata is outside the Philippines. Pin its Philippine location on the map below to confirm it is legitimate.'
          : 'This photo has no location metadata. Tap or drag the map pin inside the Philippines to verify its location.',
    };
  }

  const descMod = moderateText({ field: 'description', value: description });
  if (!descMod.ok) {
    return {
      ok: false,
      field: 'description',
      message: descMod.message,
    };
  }

  if (isTurnstileMissingInProd) {
    return {
      ok: false,
      message:
        'Human verification is not configured on this deployment. Submissions are temporarily disabled.',
    };
  }
  if (isClientTurnstileEnabled && !turnstileToken) {
    return {
      ok: false,
      message: 'Please complete the human verification check before posting.',
    };
  }

  return { ok: true };
}

export async function computeImageFingerprint(dataUrl: string): Promise<string> {
  if (typeof window !== 'undefined' && window.crypto?.subtle) {
    try {
      const encoded = new TextEncoder().encode(dataUrl);
      const digest = await window.crypto.subtle.digest('SHA-256', encoded);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    } catch {
      // Fall back to deterministic slice key
    }
  }
  return `${dataUrl.length}:${dataUrl.slice(0, 64)}:${dataUrl.slice(-64)}`;
}

export interface PhotoAnalysisResult {
  ok: boolean;
  category?: IssueCategory;
  description?: string;
  visualEnvironment?: VisualRoadEnvironment;
  visualContextEvidence?: string;
  photoClearanceToken?: string;
  skipped?: boolean;
  rejected?: boolean;
  terminal?: boolean;
  code?: import('./moderation/types').ModerationErrorCode;
  error?: string;
}

export async function requestPhotoAnalysis(
  input:
    | string
    | {
        imageDataUrl?: string;
        r2Key?: string;
        csamProbeToken?: string;
        draftDeleteToken?: string;
      },
  signal?: AbortSignal
): Promise<PhotoAnalysisResult> {
  const payload = typeof input === 'string' ? { imageDataUrl: input } : input;
  try {
    const res = await fetch('/api/gemini/analyze-photo', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal,
      body: JSON.stringify(payload),
    });

    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      category?: IssueCategory;
      description?: string;
      visualEnvironment?: VisualRoadEnvironment;
      visualContextEvidence?: string;
      photoClearanceToken?: string;
      skipped?: boolean;
      terminal?: boolean;
      code?: import('./moderation/types').ModerationErrorCode;
      message?: string;
      error?: string;
    };

    if (res.status === 451) {
      return {
        ok: false,
        rejected: true,
        terminal: true,
        code: data.code || 'SAFETY_POLICY_VIOLATION',
        error:
          data.message ||
          data.error ||
          'This submission cannot be accepted due to safety policy restrictions.',
      };
    }

    if (res.status === 422) {
      return {
        ok: false,
        rejected: true,
        terminal: Boolean(data.terminal),
        code: data.code,
        error:
          data.message ||
          data.error ||
          'This photo was rejected by our anti-spam check. Please upload a clear street issue photo.',
      };
    }

    if (!res.ok) {
      return { ok: false, skipped: true };
    }

    if (data.ok && data.category && data.description) {
      return {
        ok: true,
        category: data.category,
        description: data.description,
        visualEnvironment: data.visualEnvironment || 'unknown',
        visualContextEvidence: data.visualContextEvidence,
        photoClearanceToken: data.photoClearanceToken,
      };
    }
    return { ok: false, skipped: true };
  } catch (err) {
    if ((err as { name?: string })?.name === 'AbortError') {
      throw err;
    }
    return { ok: false, skipped: true };
  }
}
