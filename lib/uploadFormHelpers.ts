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
  IMAGE_ANALYSIS_MAX_DATA_URL_CHARS,
} from './constants';
import { assertArtifactWithinBudget, estimateDataUrlChars } from './imageBudget';
import { IS_DUMMY_MODE_ENABLED } from './demoConfig';
import { deriveReportDisplayTitle, formatNearPlaceFallback } from './reportTitle';
import { generateCandidateCanonicalId } from './reportId';
import { PH_REGIONS, getCityByName } from './phLocations';
import { PhotoLocationMetadata, PRESET_PHOTO_METADATA, type GeocodedAddress } from './photoMetadata';
import { isWithinPhilippines } from './phBounds';
import { moderateText } from './moderation/text';
import type { ModerationField } from './moderation/types';
import { describeUpstreamError } from './upstreamRetry';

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

export type ValidationGateStage =
  | 'stage1_quality'
  | 'stage1_clip'
  | 'stage2_security'
  | 'stage3_ai'
  | 'pre_submit_location'
  | 'pre_submit_text'
  | 'pre_submit_alias'
  | 'pre_submit_turnstile'
  | 'pre_submit_capacity'
  | 'server_submit';

const VALIDATION_STAGE_LABELS: Record<ValidationGateStage, string> = {
  stage1_quality: 'Stage 1 · Photo Quality Check',
  stage1_clip: 'Stage 1 · On-Device Content Check',
  stage2_security: 'Stage 2 · Storage & Security Scan',
  stage3_ai: 'Photo Check',
  pre_submit_location: 'Pre-Submit · Location Gate',
  pre_submit_text: 'Pre-Submit · Description Check',
  pre_submit_alias: 'Pre-Submit · Alias Check',
  pre_submit_turnstile: 'Pre-Submit · Human Verification',
  pre_submit_capacity: 'Pre-Submit · System Capacity Gate',
  server_submit: 'Server · Submission Check',
};

export function formatValidationGateError(params: {
  stage: ValidationGateStage;
  code?: import('./moderation/types').ModerationErrorCode;
  rawMessage?: string;
  field?: ModerationField;
  technicalDetail?: string;
}): {
  stage: ValidationGateStage;
  stageLabel: string;
  message: string;
  technicalDetail?: string;
} {
  const { stage, code, rawMessage = '', field, technicalDetail } = params;
  const lower = rawMessage.toLowerCase();

  let stageLabel = VALIDATION_STAGE_LABELS[stage];
  if (stage === 'server_submit') {
    if (field === 'photo') stageLabel = 'Server · Photo Verification';
    else if (field === 'description') stageLabel = 'Server · Description Check';
    else if (field === 'username') stageLabel = 'Server · Alias Check';
  }

  let message = rawMessage.trim();

  if (stage === 'stage1_quality') {
    if (lower.includes('dark') || lower.includes('covered')) {
      message =
        'Photo is too dark or covered. Please take a brighter, clearer photo of the issue.';
    } else if (lower.includes('blank') || lower.includes('solid')) {
      message =
        'Photo looks blank or solid-colored. Please upload a real photo of the infrastructure issue.';
    } else if (!message) {
      message =
        'Could not read or compress this image. Please try another photo (JPG, PNG, or WebP).';
    }
  } else if (stage === 'stage1_clip') {
    if (code === 'NSFW_OR_EXPLICIT') {
      message =
        'Explicit or unsafe content detected. Please upload a clear photo of the infrastructure issue.';
    } else if (code === 'OFF_TOPIC_SELFIE_OR_MEME') {
      message =
        lower.includes('selfie') || lower.includes('portrait')
          ? 'Selfie or portrait detected — not an infrastructure photo. Please upload an infra photo or submit a clearer one.'
          : 'Screenshot, meme, or flyer detected — not an infrastructure photo. Please upload an on-site photo of the issue.';
    }
  } else if (stage === 'stage3_ai') {
    if (code === 'SPAM_OR_OFF_TOPIC' && !message) {
      message =
        lower.includes('flyer') || lower.includes('promo') || lower.includes('qr')
          ? 'Promotional ad, flyer, or QR spam detected — not an infrastructure photo. Please upload an on-site photo of the issue.'
          : 'Not an infrastructure photo. Please upload an infra photo or submit a clearer one.';
    } else if (code === 'OFF_TOPIC_SELFIE_OR_MEME') {
      message =
        lower.includes('selfie') || lower.includes('portrait')
          ? 'Selfie or portrait detected — not an infrastructure photo. Please upload an infra photo or submit a clearer one.'
          : 'Meme or text screenshot detected — not an infrastructure photo. Please upload an on-site photo of the issue.';
    } else if (code === 'BLANK_OR_DUMMY_IMAGE') {
      message =
        'Photo is blank, blurry, or unreadable. Please submit a clearer photo of the infrastructure issue.';
    } else if (code === 'NSFW_OR_EXPLICIT') {
      message =
        'Explicit or unsafe content detected. Please upload a clear photo of the street or infrastructure issue.';
    } else if (!message) {
      message =
        'Not an infrastructure photo. Please upload an infra photo or submit a clearer one.';
    }
  } else if (stage === 'stage2_security' && !message) {
    message = 'Photo security scan or storage upload failed. Please try again.';
  }

  return {
    stage,
    stageLabel,
    message: message || 'Validation failed. Please check your input and try again.',
    technicalDetail: technicalDetail || undefined,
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
}):
  | { ok: true }
  | {
      ok: false;
      field?: ModerationField;
      message: string;
      stage: ValidationGateStage;
      stageLabel: string;
    } {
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
      stage: 'pre_submit_location',
      stageLabel: 'Pre-Submit · Photo Required',
      message: 'No photo attached. Please upload or take a photo of the infrastructure issue.',
    };
  }
  if (!isMapPinInPh || !isWithinPhilippines(mapCoordinates.lat, mapCoordinates.lng)) {
    return {
      ok: false,
      stage: 'pre_submit_location',
      stageLabel: VALIDATION_STAGE_LABELS.pre_submit_location,
      message: 'Pinned location is outside the Philippines. Move the map pin inside the Philippines.',
    };
  }
  if (requiresExplicitPhPin && !hasUserPinnedInPh) {
    return {
      ok: false,
      stage: 'pre_submit_location',
      stageLabel: VALIDATION_STAGE_LABELS.pre_submit_location,
      message:
        metadataStatus === 'outside_ph'
          ? 'Photo metadata is outside the Philippines. Tap or drag the map pin inside the Philippines to confirm.'
          : 'Photo has no GPS metadata. Tap or drag the map pin inside the Philippines to verify its location.',
    };
  }

  const descMod = moderateText({ field: 'description', value: description });
  if (!descMod.ok) {
    return {
      ok: false,
      field: 'description',
      stage: 'pre_submit_text',
      stageLabel: VALIDATION_STAGE_LABELS.pre_submit_text,
      message: descMod.message,
    };
  }

  if (isTurnstileMissingInProd) {
    return {
      ok: false,
      stage: 'pre_submit_turnstile',
      stageLabel: VALIDATION_STAGE_LABELS.pre_submit_turnstile,
      message:
        'Human verification is not configured on this deployment. Submissions are temporarily disabled.',
    };
  }
  if (isClientTurnstileEnabled && !turnstileToken) {
    return {
      ok: false,
      stage: 'pre_submit_turnstile',
      stageLabel: VALIDATION_STAGE_LABELS.pre_submit_turnstile,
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
  /** True when the same photo can simply be re-checked later (413/429/5xx/timeout/throttle). */
  retryable?: boolean;
  code?: import('./moderation/types').ModerationErrorCode;
  error?: string;
  /** Technical, bug-report-friendly reason when the AI check could not complete. */
  diagnostic?: string;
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
  // Defense in depth: the compressor already bounds this frame. Never let an
  // over-budget frame reach the network only to be rejected with HTTP 413.
  if (payload.imageDataUrl) {
    try {
      assertArtifactWithinBudget(
        'analyze-photo frame',
        { chars: estimateDataUrlChars(payload.imageDataUrl) },
        { maxChars: IMAGE_ANALYSIS_MAX_DATA_URL_CHARS }
      );
    } catch (err) {
      return {
        ok: false,
        skipped: true,
        retryable: false,
        diagnostic: describeUpstreamError(err),
      };
    }
  }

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
      retryable?: boolean;
      code?: import('./moderation/types').ModerationErrorCode;
      message?: string;
      error?: string;
      diagnostic?: string;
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

    if (res.status === 422 && data.retryable) {
      // A retryable 422 (e.g. CSAM storage not ready) must not drop the staged photo.
      return {
        ok: false,
        skipped: true,
        retryable: true,
        code: data.code,
        diagnostic: data.diagnostic || data.message || 'analyze-photo returned retryable 422',
      };
    }

    if (res.status === 422) {
      return {
        ok: false,
        rejected: true,
        terminal: Boolean(data.terminal),
        retryable: Boolean(data.retryable),
        code: data.code,
        error:
          data.message ||
          data.error ||
          'This photo was rejected by our anti-spam check. Please upload a clear street issue photo.',
      };
    }

    if (!res.ok) {
      const transient =
        res.status === 413 || res.status === 429 || res.status === 408 || res.status >= 500;
      return {
        ok: false,
        skipped: true,
        retryable: data.retryable ?? transient,
        diagnostic: data.diagnostic || `analyze-photo HTTP ${res.status}`,
      };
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
    return {
      ok: false,
      skipped: true,
      retryable: data.retryable ?? true,
      diagnostic: data.diagnostic || 'analyze-photo returned no usable result',
    };
  } catch (err) {
    if ((err as { name?: string })?.name === 'AbortError') {
      throw err;
    }
    return {
      ok: false,
      skipped: true,
      retryable: true,
      diagnostic: `analyze-photo network error: ${describeUpstreamError(err)}`,
    };
  }
}
