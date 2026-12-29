import {
  AgencyId,
  DB_SCHEMA_VERSION,
  IssueCategory,
  type ReportLocationSource,
  type ReverseGeocodeRoadClass,
  UrbanReport,
  VisualRoadEnvironment,
} from './types';
import {
  ANALYZE_PHOTO_CLIENT_RETRY_ATTEMPTS,
  ANALYZE_PHOTO_CLIENT_RETRY_BACKOFF_MS,
  ANALYZE_PHOTO_CLIENT_RETRY_MAX_ELAPSED_MS,
  ANALYZE_PHOTO_CLIENT_TIMEOUT_MS,
  DEFAULT_PH_COORDS,
  IMAGE_ANALYSIS_MAX_DATA_URL_CHARS,
} from './constants';
import { assertArtifactWithinBudget, estimateDataUrlChars } from './imageBudget';
import { generateTraceId, normalizeTraceId, TRACE_ID_HEADER } from './api/trace';
import { IS_DUMMY_MODE_ENABLED } from './demoConfig';
import { deriveReportDisplayTitle, formatNearPlaceFallback } from './reportTitle';
import { generateCandidateCanonicalId } from './reportId';
import { PH_REGIONS, getCityByName } from './phLocations';
import { PhotoLocationMetadata, PRESET_PHOTO_METADATA, type GeocodedAddress } from './photoMetadata';
import { isWithinPhilippines } from './phBounds';
import { moderateText } from './moderation/text';
import type { ModerationField } from './moderation/types';
import { describeUpstreamError } from './upstreamRetry';
import { getVerifySessionHeaders } from './verifySession';
import { getSignedDeviceHeaders } from './deviceAuth';
import type { VisionProviderId } from './moderation/image/visionContract';

export const NEUTRAL_INITIAL_META: PhotoLocationMetadata = {
  success: false,
  source: 'default_fallback',
  metadataStatus: 'missing_metadata',
  street: '',
  barangay: '',
  city: '',
  regionId: '',
  province: '',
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
  /** PSGC adm3 code of the resolved city/municipality, when the pin resolved one. */
  cityCode?: string;
  selectedProvince?: string;
  selectedRegionId: string;
  landmark: string;
  mapCoordinates: { lat: number; lng: number };
  /** How the pin was produced; omitted rather than guessed when nothing recorded it. */
  locationSource?: ReportLocationSource | null;
  /** Accuracy radius from the device fix, when that is what located the report. */
  locationAccuracyMeters?: number | null;
  /** OSM/road-name inferred road class saved with the pin; never authoritative by itself. */
  roadClass?: ReverseGeocodeRoadClass | null;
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
    cityCode,
    selectedProvince,
    selectedRegionId,
    landmark,
    mapCoordinates,
    locationSource,
    locationAccuracyMeters,
    roadClass,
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
    ...(cityCode ? { cityCode } : {}),
    province: selectedProvince?.trim() || (cityInfo ? cityInfo.province : 'Metro Manila'),
    regionId: selectedRegionId,
    region: reg ? reg.shortName : 'NCR',
    landmark: landmark.trim() || undefined,
    coordinates: mapCoordinates,
    ...(roadClass ? { roadClass } : {}),
    source: locationSource || undefined,
    accuracyMeters:
      typeof locationAccuracyMeters === 'number' && locationAccuracyMeters > 0
        ? Math.round(locationAccuracyMeters)
        : undefined,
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
  | 'stage1_compress'
  | 'stage1_redaction'
  | 'stage1_relevance'
  | 'stage2_security'
  | 'stage3_ai'
  | 'stage3_relevance'
  | 'pre_submit_location'
  | 'pre_submit_text'
  | 'pre_submit_turnstile'
  | 'pre_submit_capacity'
  | 'server_submit';

export const VALIDATION_STAGE_LABELS: Record<ValidationGateStage, string> = {
  stage1_quality: 'Stage 1 · Photo Quality Check',
  stage1_compress: 'Stage 1 · Photo Optimization',
  stage1_redaction: 'Stage 1 · On-Device Face & Plate Blur',
  // On-device content gate (`lib/moderation/image/clientGate/`): the same verdict the server's
  // vision call returns, reached locally and therefore before R2 and the vision call were paid.
  stage1_relevance: 'Stage 1 · On-Device Content Match',
  stage2_security: 'Stage 2 · Storage & Security Scan',
  stage3_ai: 'Photo Check',
  // Same combined vision call, different outcome: a content verdict (spam, selfie, meme) the
  // citizen can only answer by picking another photo, not a transient check failure.
  stage3_relevance: 'Photo Check · Content Match',
  pre_submit_location: 'Pre-Submit · Location Gate',
  pre_submit_text: 'Pre-Submit · Description Check',
  pre_submit_turnstile: 'Pre-Submit · Human Verification',
  pre_submit_capacity: 'Pre-Submit · System Capacity Gate',
  server_submit: 'Server · Submission Check',
};

/**
 * User-facing copy for a client pipeline exception (decode, encode, or size-budget failure).
 *
 * The compressor's own text is technical (ImageBudgetError names bytes and ceiling) and a
 * citizen cannot act on it, so the failure is stated as the detail problem it really is. The
 * raw string still travels through technicalDetail for bug reports, and the compressor only
 * reaches the budget error after every ladder step missed the hard ceiling.
 */
const PHOTO_ENCODE_FAILURE_MESSAGE =
  'This photo has too much fine detail to compress. Try again from a little farther away, or upload a smaller photo.';
const PHOTO_READ_FAILURE_MESSAGE =
  'Could not read this image. Please try another photo (JPG, PNG, or WebP).';

/**
 * Names which visible step a pipeline exception belongs to: an encode/budget failure is the
 * optimization step, anything else is the read/quality step. The photo preview overlay keys its
 * copy on the step, so the two must not be inferred from the message a second time.
 */
export function classifyPhotoPipelineFailure(err: unknown): {
  message: string;
  stage: 'stage1_compress' | 'stage1_quality';
} {
  const raw = (err instanceof Error ? err.message : String(err ?? '')).toLowerCase();
  if (raw.includes('budget') || raw.includes('compress')) {
    return { message: PHOTO_ENCODE_FAILURE_MESSAGE, stage: 'stage1_compress' };
  }
  return { message: PHOTO_READ_FAILURE_MESSAGE, stage: 'stage1_quality' };
}

/**
 * Reads the first file from a picker/camera input and clears the input so re-selecting the
 * same file fires `change` again. Shared by the report and fix flows — a silently retained
 * value makes "try the same photo again" a dead tap.
 */
export function takeFileInputSelection(input: HTMLInputElement | null | undefined): File | null {
  const file = input?.files?.[0] ?? null;
  if (input) input.value = '';
  return file;
}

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
      message = 'Could not read or compress this image. Please try another photo.';
    }
  } else if (stage === 'stage1_compress') {
    // An encode/budget failure is deterministic for that file and the format is fine, so never
    // answer with "try another photo (JPG, PNG, or WebP)".
    message = PHOTO_ENCODE_FAILURE_MESSAGE;
  } else if (stage === 'stage3_ai' || stage === 'stage3_relevance') {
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
  /**
   * Whether the pin on screen is the one the citizen stands behind (`lib/reportLocationDisclosure.ts`):
   * an acquisition that arrived with the photo, or the drawer's explicit `Confirm`. A pin that was
   * only moved or search-picked is a draft, so it cannot be posted unconfirmed.
   */
  isLocationCommitted: boolean;
  metadataStatus?: PhotoLocationMetadata['metadataStatus'];
  description: string;
  isTurnstileMissingInProd: boolean;
  isClientTurnstileEnabled: boolean;
  /** Verify session token (or a fresh Turnstile token) proving human verification. */
  verificationProof: string | null;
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
    isLocationCommitted,
    metadataStatus,
    description,
    isTurnstileMissingInProd,
    isClientTurnstileEnabled,
    verificationProof,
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
  if (!isLocationCommitted) {
    return {
      ok: false,
      stage: 'pre_submit_location',
      stageLabel: VALIDATION_STAGE_LABELS.pre_submit_location,
      message:
        'Confirm the location pin before posting. Tap "Confirm Location" to accept where the pin sits, or adjust it first.',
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
  if (isClientTurnstileEnabled && !verificationProof) {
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

/**
 * Where a retryable photo-check failure came from, so the client retries only blips.
 * `check_limit` is the photo-check budget (`lib/photoCheckBudget.ts`): the answer cannot change
 * by retrying, only by posting a photo this device already checked or waiting out the window.
 */
export type PhotoAnalysisRetryReason = 'upstream' | 'throttle' | 'rate_limit' | 'check_limit';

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
  retryReason?: PhotoAnalysisRetryReason;
  /** Server-provided backoff hint (rate limiter), in milliseconds. */
  retryAfterMs?: number;
  code?: import('./moderation/types').ModerationErrorCode;
  error?: string;
  /** Technical, bug-report-friendly reason when the AI check could not complete. */
  diagnostic?: string;
  /** The upstream's own error text (server-forwarded, console only; never rendered/copied). */
  detail?: string;
  /** Which vision provider handled the check (diagnostics only; never a user-facing label). */
  provider?: VisionProviderId;
  /**
   * The id the request was logged under (`lib/api/trace.ts`): the browser line prints it and the
   * route echoes the same value in `x-trace-id`, so one id joins the tab and the Worker log.
   */
  traceId?: string;
  /** HTTP status of the analyze call, when a response arrived. */
  httpStatus?: number;
  /** Request body size in bytes, so "file too big" is a number and not a guess. */
  requestBytes?: number;
}

function makePhotoAnalysisAbortError(): Error {
  const err = new Error('Photo analysis aborted');
  err.name = 'AbortError';
  return err;
}

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(makePhotoAnalysisAbortError());
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(makePhotoAnalysisAbortError());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export async function requestPhotoAnalysis(
  input:
    | string
    | {
        imageDataUrl?: string;
        r2Key?: string;
        csamProbeToken?: string;
        draftDeleteToken?: string;
        /** Client attestation of the on-device blur step; see `RedactionRecord`. */
        redaction?: {
          status: string;
          faces: number;
          plates: number;
          detector: string;
          /** What the paint actually applied (`blur`/`mosaic`/`fill`). */
          treatment?: string;
        };
      },
  signal?: AbortSignal,
  timeoutMs: number = ANALYZE_PHOTO_CLIENT_TIMEOUT_MS
): Promise<PhotoAnalysisResult> {
  // One id per attempt: sent as the header the route resolves and echoes, and printed on the
  // browser's failure line. Minted per attempt so the automatic second pass is a separate,
  // distinguishable request in the Worker log.
  const traceId = generateTraceId();
  let responseTraceId = traceId;
  let httpStatus: number | undefined;
  const payload = typeof input === 'string' ? { imageDataUrl: input } : input;
  const body = JSON.stringify(payload);
  const requestBytes = body.length;
  const requestMeta = () => ({
    traceId: responseTraceId,
    ...(httpStatus !== undefined ? { httpStatus } : {}),
    requestBytes,
  });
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
        ...requestMeta(),
      };
    }
  }

  // Per-request deadline: a hung Worker request must not leave the spinner running
  // forever. A timeout is reported as retryable so the caller can re-check.
  const controller = new AbortController();
  let timedOut = false;
  const forwardCallerAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', forwardCallerAbort, { once: true });
  }
  const timer =
    timeoutMs > 0
      ? setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, timeoutMs)
      : undefined;

  const timeoutResult = (): PhotoAnalysisResult => ({
    ok: false,
    skipped: true,
    retryable: true,
    retryReason: 'upstream',
    diagnostic: `analyze-photo client timeout after ${timeoutMs}ms`,
    ...requestMeta(),
  });

  try {
    // The analyze route's verify gate resolves the device from the signed device-id
    // header (`DEVICE_ID_HEADER`), so the credential alone is not enough. Without these
    // headers every analysis is rejected and the pipeline silently degrades to
    // "unavailable" instead of describing the photo.
    const signedHeaders = await getSignedDeviceHeaders('POST', '/api/gemini/analyze-photo');
    const res = await fetch('/api/gemini/analyze-photo', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        [TRACE_ID_HEADER]: traceId,
        ...signedHeaders,
        ...getVerifySessionHeaders(),
      },
      signal: controller.signal,
      body,
    });
    httpStatus = res.status;
    // The id the Worker actually logged: its echo when the response carried one, else the one
    // we sent. A proxy or an error page that strips the header cannot lose the correlation.
    responseTraceId = normalizeTraceId(res.headers.get(TRACE_ID_HEADER)) || traceId;

    const rawBody = await res.text().catch(() => '');
    let data: {
      ok?: boolean;
      category?: IssueCategory;
      description?: string;
      visualEnvironment?: VisualRoadEnvironment;
      visualContextEvidence?: string;
      photoClearanceToken?: string;
      skipped?: boolean;
      terminal?: boolean;
      retryable?: boolean;
      retryReason?: PhotoAnalysisRetryReason;
      retryAfterMs?: number;
      code?: import('./moderation/types').ModerationErrorCode;
      message?: string;
      error?: string;
      diagnostic?: string;
      detail?: string;
      provider?: VisionProviderId;
    } = {};
    try {
      data = JSON.parse(rawBody);
    } catch {
      data = {};
    }

    if (timedOut) return timeoutResult();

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
        ...requestMeta(),
      };
    }

    if (res.status === 422 && data.retryable) {
      // A retryable 422 (e.g. CSAM storage not ready) must not drop the staged photo.
      return {
        ok: false,
        skipped: true,
        retryable: true,
        retryReason: data.retryReason || 'upstream',
        retryAfterMs: data.retryAfterMs,
        code: data.code,
        diagnostic: data.diagnostic || data.message || 'analyze-photo returned retryable 422',
        detail: data.detail,
        provider: data.provider,
        ...requestMeta(),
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
        ...requestMeta(),
      };
    }

    if (!res.ok) {
      const transient =
        res.status === 413 || res.status === 429 || res.status === 408 || res.status >= 500;
      return {
        ok: false,
        skipped: true,
        retryable: data.retryable ?? transient,
        retryReason: data.retryReason,
        retryAfterMs: data.retryAfterMs,
        // The route's own citizen-facing line, when it has one (the photo-check budget does):
        // the caller shows it instead of the generic "try again" copy.
        error: data.error,
        // A branch that reports no diagnostic must still leave something in the copied report:
        // the route's own technical reason beats a bare status code.
        diagnostic: data.diagnostic || data.error || `analyze-photo HTTP ${res.status}`,
        detail: data.detail,
        provider: data.provider,
        ...requestMeta(),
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
        provider: data.provider,
        ...requestMeta(),
      };
    }
    return {
      ok: false,
      skipped: true,
      retryable: data.retryable ?? true,
      retryReason: data.retryReason || 'upstream',
      retryAfterMs: data.retryAfterMs,
      diagnostic: data.diagnostic || 'analyze-photo returned no usable result',
      detail: data.detail,
      provider: data.provider,
      ...requestMeta(),
    };
  } catch (err) {
    if (timedOut) return timeoutResult();
    if ((err as { name?: string })?.name === 'AbortError') {
      throw err;
    }
    return {
      ok: false,
      skipped: true,
      retryable: true,
      retryReason: 'upstream',
      diagnostic: `analyze-photo network error: ${describeUpstreamError(err)}`,
      ...requestMeta(),
    };
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    signal?.removeEventListener('abort', forwardCallerAbort);
  }
}

/**
 * Runs the photo check with a bounded deadline and one automatic re-check.
 *
 * The server already retries inside its own vision budget (two full attempts, up to
 * `VISION_TOTAL_BUDGET_MS`), so a second pass here only covers a Worker that failed fast:
 * a 5xx, a rate limit, or a transport blip. A pass that already burned the budget is
 * reported immediately, because restarting it would park the citizen in the spinner for a
 * second full ladder. Throttle and local rate-limit failures also return immediately:
 * retrying those would deepen the spike.
 */
export async function requestPhotoAnalysisWithRetry(
  input: Parameters<typeof requestPhotoAnalysis>[0],
  options: {
    signal?: AbortSignal;
    attempts?: number;
    timeoutMs?: number;
    backoffMs?: number;
    /** Skip the automatic re-check when the previous pass took at least this long. */
    maxElapsedMs?: number;
  } = {}
): Promise<PhotoAnalysisResult> {
  const attempts = Math.max(1, options.attempts ?? ANALYZE_PHOTO_CLIENT_RETRY_ATTEMPTS);
  const backoffMs = Math.max(0, options.backoffMs ?? ANALYZE_PHOTO_CLIENT_RETRY_BACKOFF_MS);
  const maxElapsedMs = Math.max(
    0,
    options.maxElapsedMs ?? ANALYZE_PHOTO_CLIENT_RETRY_MAX_ELAPSED_MS
  );

  let last: PhotoAnalysisResult | null = null;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    if (options.signal?.aborted) throw makePhotoAnalysisAbortError();
    const startedAt = Date.now();
    const result = await requestPhotoAnalysis(input, options.signal, options.timeoutMs);
    const elapsedMs = Date.now() - startedAt;
    last = result;

    if (result.ok || result.rejected || !result.retryable) return result;

    const retryableUpstream = !result.retryReason || result.retryReason === 'upstream';
    // A pass that spent the whole server ladder (or the whole client deadline) already
    // answered "upstream unavailable"; hand it to "Check photo again" instead of looping.
    if (!retryableUpstream || elapsedMs >= maxElapsedMs || attempt >= attempts) return result;

    const baseDelay =
      result.retryAfterMs && result.retryAfterMs > 0
        ? Math.min(result.retryAfterMs, backoffMs * 3)
        : backoffMs;
    await sleepWithAbort(baseDelay + Math.random() * baseDelay * 0.5, options.signal);
  }

  return (
    last ?? {
      ok: false,
      skipped: true,
      retryable: true,
      retryReason: 'upstream',
      diagnostic: 'analyze-photo retry exhausted',
    }
  );
}
