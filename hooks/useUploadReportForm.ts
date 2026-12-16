'use client';

import React, { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import {
  IssueCategory,
  ReverseGeocodeRoadClass,
  UrbanReport,
  VisualRoadEnvironment,
} from '@/lib/types';
import {
  CATEGORY_LABELS,
  deduceAccountableAgency,
  reconcileJurisdictionWithPhoto,
} from '@/lib/agencies';
import { findSimilarReports, SimilarityResult } from '@/lib/similarity';
import {
  buildDeviceFallbackLocationMeta,
  buildLocationMetaFromExifGps,
  detectLocationFromPhoto,
  PhotoLocationMetadata,
  GeocodedAddress,
  DevicePositionFix,
} from '@/lib/photoMetadata';
import { preloadExifr } from '@/lib/photoCaptureMeta';
import { resolveLocationAcquisition } from '@/lib/photoLocationSource';
import {
  describeLocationSource,
  formatLocationSummaryLines,
  resolveLocationDisclosure,
  type ReportLocationSearchTarget,
  type ReportLocationSource,
  type ReportLocationView,
} from '@/lib/reportLocationDisclosure';
import type { AddressSearchSuggestion } from '@/lib/geo/addressSearch/addressSearchContract';
import { resolvePinAddress } from '@/lib/geo/pinAddress';
import { isMobileCaptureDevice } from '@/lib/installPlatform';
import type { PhotoCaptureMeta } from '@/lib/photoCaptureMeta';
import { PRESET_PHOTO_TRIAGE, type PhotoCaptureSource } from '@/lib/photoLocationData';
import { useDeviceIdentity } from '@/lib/useDeviceIdentity';
import { sanitizeUsername } from '@/lib/security';
import type { ModerationErrorCode, ModerationField } from '@/lib/moderation/types';
import { isTurnstileMissingInProd, isClientTurnstileEnabled } from '@/components/TurnstileWidget';
import { IS_DUMMY_MODE_ENABLED } from '@/lib/demoConfig';
import { formatCoordPair, isWithinPhilippines } from '@/lib/phBounds';
import {
  DEFAULT_PH_COORDS,
  TERMINAL_BLOCK_FALLBACK_MESSAGE,
} from '@/lib/constants';
import {
  PHOTO_STEP_BY_FAILURE_STAGE,
  PHOTO_STEP_COPY,
  resolvePhotoOverlay,
  type PhotoOverlayAdvisory,
  type PhotoOverlayFailure,
} from '@/lib/photoCheckPhase';
import { getRedactionRuntimeFacts, getRedactionSetupFailure } from '@/lib/photoRedaction';
import {
  describeRedactionFacts,
  describeRedactionStatus,
  redactionAdvisoryActionLabel,
} from '@/lib/photoRedaction/notices';
import {
  createFailureFacts,
  type FailureDiagnostics,
  type FailureFacts,
} from '@/lib/failureManifest';
import {
  buildNewReportPayload,
  classifyPhotoPipelineFailure,
  formatValidationGateError,
  getInitialLocationMeta,
  toPresetGeocodedAddress,
  validateUploadPreSubmit,
  VALIDATION_STAGE_LABELS,
  type ValidationGateStage,
} from '@/lib/uploadFormHelpers';
import { dispatchAgencyEmailForReport } from '@/lib/reportDispatch/client';
import {
  DraftR2UploadMeta,
  uploadCompressedPhotosToStorage,
} from '@/lib/r2ClientUpload';
import { describeUpstreamError } from '@/lib/upstreamRetry';
import { getVerifySessionToken } from '@/lib/verifySession';
import { usePhotoSubmissionFlow } from './usePhotoSubmissionFlow';
import { useDeviceLocationFallback } from './useDeviceLocationFallback';
import { useSystemStatus } from './useSystemStatus';

export interface UploadModerationActionResult {
  ok: boolean;
  report?: UrbanReport;
  error?: string;
  field?: ModerationField;
  code?: ModerationErrorCode;
  terminal?: boolean;
  /** Bug-report fine print from the server (`HTTP 500 · <diagnostic>`), when provided. */
  technicalDetail?: string;
}

/** The failure the form is showing, plus what a copied support report needs about it. */
interface ValidationFailureState {
  stage: ValidationGateStage;
  stageLabel: string;
  message: string;
  code?: ModerationErrorCode;
  technicalDetail?: string;
  occurredAt: string;
  diagnostics: FailureDiagnostics;
}

interface UseUploadReportFormOptions {
  onClose: () => void;
  onSubmitReport: (
    report: UrbanReport,
    candidateUsername?: string,
    moderationImageDataUrl?: string,
    moderationMeta?: {
      r2Key?: string;
      csamProbeToken?: string;
      photoClearanceToken?: string;
      draftDeleteToken?: string;
    }
  ) => Promise<UploadModerationActionResult> | void;
  existingReports: UrbanReport[];
  onUpvoteExistingReport?: (
    reportId: string,
    candidateUsername?: string
  ) => Promise<UploadModerationActionResult> | void;
  /**
   * Picker-first entry (`lib/photoPicker.ts`): the citizen picked a photo before this sheet
   * mounted. It is staged through the normal fresh-selection waterfall once, after human
   * verification is ready (the caller passes `null` until then, because Stage 2 is verify-gated).
   */
  initialPhotoFile?: File | null;
}

const DEFAULT_PRESET_URL = '/images/ph_road_pothole_1793237331296.jpg';

/**
 * Two coordinates this close are the same pin (≈11 cm), so a resolve that finishes after the
 * citizen moved the map must not overwrite their choice.
 */
const LOCATION_RESOLVE_EPSILON = 1e-6;

/**
 * Citizen-facing note when stage 0 produced no location. Driven by the read REASON and
 * not by the container: `exifr` reads EXIF from JPEG, PNG, WebP, HEIC/HEIF and AVIF
 * alike, so a missing GPS means either "this photo has no tag" or "the reader never
 * loaded" — never "this format cannot carry GPS".
 */
function describeCaptureMetadataNote(meta?: PhotoCaptureMeta | null): string | undefined {
  if (!meta || meta.exifReadable) return undefined;
  if (meta.reason === 'reader_unavailable') {
    return "We couldn't read this photo's metadata, so its location wasn't applied.";
  }
  if (meta.reason === 'unsupported_format') {
    return "This photo's format has no readable metadata, so we couldn't apply a location.";
  }
  return 'This photo has no location tag. Galleries and messaging apps usually strip it.';
}

export function useUploadReportForm({
  onClose,
  onSubmitReport,
  existingReports,
  onUpvoteExistingReport,
  initialPhotoFile = null,
}: UseUploadReportFormOptions) {
  const { username: lockedUsername } = useDeviceIdentity();
  const systemStatus = useSystemStatus();
  const initialPresetMeta = getInitialLocationMeta();
  const defaultInitialCoords = initialPresetMeta.coordinates || { ...DEFAULT_PH_COORDS };
  const initialPresetTriage = IS_DUMMY_MODE_ENABLED ? PRESET_PHOTO_TRIAGE[DEFAULT_PRESET_URL] : undefined;
  const initialCategory: IssueCategory = initialPresetTriage?.category || 'roads_potholes';
  const initialDescription = initialPresetTriage?.description || '';

  const [submittedReport, setSubmittedReport] = useState<UrbanReport | null>(null);
  const [submittedAsExisting, setSubmittedAsExisting] = useState(false);
  const [description, setDescription] = useState(initialDescription);
  const [aiSuggestedDescription, setAiSuggestedDescription] = useState(initialDescription);
  const [isEditingDescription, setIsEditingDescription] = useState(false);

  const [category, setCategory] = useState<IssueCategory>(initialCategory);
  const [aiSuggestedCategory, setAiSuggestedCategory] = useState<IssueCategory | null>(
    initialPresetTriage?.category || null
  );

  const [dismissedSimilar, setDismissedSimilar] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [validationFailure, setValidationFailure] = useState<ValidationFailureState | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<ModerationField, string>>>({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isConfirmingExisting, setIsConfirmingExisting] = useState(false);

  const [detectedLocationMeta, setDetectedLocationMeta] =
    useState<PhotoLocationMetadata>(initialPresetMeta);
  const [isExtractingLocation, setIsExtractingLocation] = useState(false);
  const [hasUserPinnedInPh, setHasUserPinnedInPh] = useState(IS_DUMMY_MODE_ENABLED);
  const [isMapPinInPh, setIsMapPinInPh] = useState(true);

  const [mapCoordinates, setMapCoordinates] = useState<{ lat: number; lng: number }>(
    defaultInitialCoords
  );
  const [photoOriginalCoords, setPhotoOriginalCoords] = useState<{ lat: number; lng: number }>(
    defaultInitialCoords
  );

  /** The committed location, captured when the drawer opens so `Cancel` can restore it exactly. */
  interface LocationSnapshot {
    coordinates: { lat: number; lng: number };
    source: ReportLocationSource;
    accuracyMeters: number | null;
    street: string;
    barangay: string;
    city: string;
    cityCode: string;
    province: string;
    regionId: string;
    landmark: string;
    roadClass: ReverseGeocodeRoadClass;
    roadType?: string;
    hasUserPinnedInPh: boolean;
    isCommitted: boolean;
  }

  /**
   * How the pin on screen was produced (`lib/reportLocationDisclosure.ts`). `null` means nothing
   * usable has been acquired yet, which is exactly what opens the correction drawer.
   */
  const [locationSource, setLocationSource] = useState<ReportLocationSource | null>(
    IS_DUMMY_MODE_ENABLED ? 'exif' : null
  );
  /**
   * Whether that pin is the location the citizen stands behind. Only two things commit it: an
   * acquisition that arrived with the photo (EXIF GPS, or the device fix), and the drawer's
   * explicit `Confirm`. A hand-moved or search-picked pin is a draft until then, which is what keeps
   * the picker on screen while the citizen adjusts it.
   */
  const [isLocationCommitted, setIsLocationCommitted] = useState(IS_DUMMY_MODE_ENABLED);
  const [locationAccuracyMeters, setLocationAccuracyMeters] = useState<number | null>(null);
  const [isEditingLocation, setIsEditingLocation] = useState(false);
  /** Non-null only when the drawer opened on an already-valid location: the one Cancel case. */
  const [locationSnapshot, setLocationSnapshot] = useState<LocationSnapshot | null>(null);
  const [searchTarget, setSearchTarget] = useState<ReportLocationSearchTarget | null>(null);
  /** Address resolved for an acquired fix, so the drawer opens warm instead of geocoding again. */
  const [acquiredAddress, setAcquiredAddress] = useState<GeocodedAddress | null>(null);
  /** True while that resolve is in flight; the summary card says "Finding the address…". */
  const [isResolvingAddress, setIsResolvingAddress] = useState(false);
  /** Tags the next citizen pin as `search_pin` (a picked suggestion) instead of `manual_pin`. */
  const pendingSearchPickRef = useRef(false);
  const searchNonceRef = useRef(0);
  /** One in-flight automatic address resolve at a time; a new one aborts the previous. */
  const locationResolveAbortRef = useRef<AbortController | null>(null);
  const locationResolveSeqRef = useRef(0);

  const [selectedRegionId, setSelectedRegionId] = useState(initialPresetMeta.regionId);
  const [selectedCityName, setSelectedCityName] = useState(initialPresetMeta.city);
  /** PSGC adm3 code of the resolved city/municipality; the agency dispatch routing key. */
  const [selectedCityCode, setSelectedCityCode] = useState('');
  const [selectedProvince, setSelectedProvince] = useState(initialPresetMeta.province);
  const [selectedBarangay, setSelectedBarangay] = useState(initialPresetMeta.barangay);
  const [street, setStreet] = useState(initialPresetMeta.street);
  const [landmark, setLandmark] = useState(initialPresetMeta.landmark || '');
  const [isSevere, setIsSevere] = useState(false);

  const [roadClass, setRoadClass] = useState<ReverseGeocodeRoadClass>('unknown');
  const [roadType, setRoadType] = useState<string | undefined>(undefined);
  const [visualEnvironment, setVisualEnvironment] = useState<VisualRoadEnvironment>(
    initialPresetTriage?.visualEnvironment || 'unknown'
  );
  const [visualContextEvidence, setVisualContextEvidence] = useState<string>(
    initialPresetTriage?.visualContextEvidence || ''
  );

  /**
   * The accountable agency is derived from live form state, never picked by hand:
   * category + reverse-geocoded jurisdiction + the photo's visual-environment reconciliation.
   * A manual description override re-runs this through the category it commits.
   */
  const { assignedAgency, agencyRationale } = useMemo(() => {
    const mapCtx = {
      lat: mapCoordinates.lat,
      lng: mapCoordinates.lng,
      street,
      city: selectedCityName,
      province: selectedProvince,
      regionId: selectedRegionId,
      roadClass,
      roadType,
    };
    const baseDeduction = deduceAccountableAgency(
      category,
      `${street} ${selectedCityName} ${selectedProvince}`,
      '',
      mapCtx
    );
    const reconciled = reconcileJurisdictionWithPhoto({
      category,
      deterministicResult: baseDeduction,
      mapContext: mapCtx,
      visualEnvironment,
      visualContextEvidence,
    });
    return { assignedAgency: reconciled.agencyId, agencyRationale: reconciled.rationale };
  }, [
    category,
    mapCoordinates.lat,
    mapCoordinates.lng,
    street,
    selectedCityName,
    selectedProvince,
    selectedRegionId,
    roadClass,
    roadType,
    visualEnvironment,
    visualContextEvidence,
  ]);

  const descriptionEditedRef = useRef(false);
  const categoryEditedRef = useRef(false);
  const failureDiagnosticsRef = useRef<() => FailureDiagnostics>(() => ({
    startedAtMs: null,
    trace: [],
    artifact: {},
  }));
  const stage2LocationMetaRef = useRef<PhotoLocationMetadata | null>(null);
  const lateHandlersRef = useRef({
    handleLocationPermissionDismiss: () => {},
    cancelLocationResolve: () => {},
    extractAndApplyPhotoLocation: async (
      _meta?: PhotoCaptureMeta | null,
      _presetUrl?: string
    ): Promise<PhotoLocationMetadata | null> => null,
    requestDeviceLocationFallback: async (_isCurrent: () => boolean) => {},
    getCaptureSource: (): PhotoCaptureSource => 'upload',
    hasClearanceToken: (): boolean => false,
  });

  // Warm the lazy EXIF chunk while the modal is open: stage 0 is the only automatic
  // location source, and a cold fetch on a slow connection used to drop the GPS.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const supportsIdleCallback = typeof window.requestIdleCallback === 'function';
    const handle = supportsIdleCallback
      ? window.requestIdleCallback(() => preloadExifr(), { timeout: 2_000 })
      : window.setTimeout(preloadExifr, 500);
    return () => {
      if (supportsIdleCallback) window.cancelIdleCallback(handle);
      else window.clearTimeout(handle);
    };
  }, []);

  const clearValidationErrors = useCallback(() => {
    setSubmitError('');
    setValidationFailure(null);
  }, []);

  const reportValidationFailure = useCallback(
    (params: {
      stage: ValidationGateStage;
      code?: ModerationErrorCode;
      rawMessage?: string;
      field?: ModerationField;
      technicalDetail?: string;
    }) => {
      const formatted = formatValidationGateError(params);
      // Snapshot the pipeline's stage trace here, at the moment of failure: the pipeline's refs
      // keep moving (a retry starts a new trace), so the copied report must freeze what happened.
      const diagnostics = failureDiagnosticsRef.current();
      setValidationFailure({
        ...formatted,
        code: params.code,
        occurredAt: new Date().toISOString(),
        diagnostics,
      });
      setSubmitError(formatted.message);
      if (params.field) {
        setFieldErrors((prev) => ({ ...prev, [params.field!]: formatted.message }));
      }
      return formatted;
    },
    []
  );

  const photoFlow = usePhotoSubmissionFlow({
    uploadFolder: 'reports',
    initialPhotoUrl: IS_DUMMY_MODE_ENABLED ? DEFAULT_PRESET_URL : '',
    initialPhotoSizeKb: IS_DUMMY_MODE_ENABLED ? 48 : 0,
    initialPhotoBytes: IS_DUMMY_MODE_ENABLED ? 48 * 1024 : 0,
    initialPhotoVerified: IS_DUMMY_MODE_ENABLED,
    onBeforeProcess: () => {
      lateHandlersRef.current.handleLocationPermissionDismiss();
      lateHandlersRef.current.cancelLocationResolve();
      setAcquiredAddress(null);
      setFieldErrors((prev) => ({ ...prev, photo: undefined, description: undefined }));
      clearValidationErrors();
    },
    onClearPhotoErrors: () => {
      clearValidationErrors();
      setFieldErrors((prev) => ({ ...prev, photo: undefined }));
    },
    onResetForm: () => {
      descriptionEditedRef.current = false;
      categoryEditedRef.current = false;
      setIsEditingDescription(false);
      setRoadClass('unknown');
      setRoadType(undefined);
      setVisualEnvironment('unknown');
      setVisualContextEvidence('');
      setAiSuggestedDescription('');
      setAiSuggestedCategory(null);
      setDescription('');
      setDismissedSimilar(false);
    },
    onPhotoArtifactsCleared: () => {
      setAiSuggestedDescription('');
      setAiSuggestedCategory(null);
      setDescription('');
      setVisualEnvironment('unknown');
      setVisualContextEvidence('');
    },
    onRejected: (message, meta) => {
      if (meta?.keepPhoto) {
        reportValidationFailure({
          stage: meta.stage,
          code: meta.code,
          rawMessage: message,
          technicalDetail: meta.detail,
        });
        return;
      }
      reportValidationFailure({
        stage: meta?.stage || 'stage1_quality',
        code: meta?.code,
        rawMessage: message,
        field: 'photo',
        technicalDetail: meta?.detail,
      });
    },
    onError: (err) => {
      const failure = classifyPhotoPipelineFailure(err);
      reportValidationFailure({
        stage: failure.stage,
        rawMessage: failure.message,
        field: 'photo',
        technicalDetail: `client pipeline error: ${describeUpstreamError(err)}`,
      });
    },
    onUploadFailed: (info) => {
      reportValidationFailure({
        stage: 'stage2_security',
        rawMessage: info.message,
        technicalDetail: info.technicalDetail,
      });
    },
    onAnalysisRejected: (result) => {
      reportValidationFailure({
        stage: 'stage3_relevance',
        code: result.code,
        rawMessage: result.error,
        field: 'photo',
      });
    },
    onAnalysisUnavailable: (info) => {
      reportValidationFailure({
        stage: 'stage3_ai',
        rawMessage: info.checkLimitMessage || info.errorMessage,
        field: 'photo',
        technicalDetail: info.technicalDetail || 'analyze-photo returned no usable result',
      });
    },
    onTerminalBlock: () => {
      clearValidationErrors();
    },
    onStage2Uploaded: async ({ captureMeta, isCurrent }) => {
      const meta = await lateHandlersRef.current.extractAndApplyPhotoLocation(
        captureMeta,
        undefined
      );
      stage2LocationMetaRef.current = meta;
      if (!isCurrent()) return;
    },
    onAnalysisApplied: (result) => {
      const nextVisualEnv = result.visualEnvironment || 'unknown';
      const nextVisualEvidence = result.visualContextEvidence || '';
      setAiSuggestedCategory(result.category ?? null);
      setAiSuggestedDescription(result.description || '');
      setVisualEnvironment(nextVisualEnv);
      setVisualContextEvidence(nextVisualEvidence);
      if (!descriptionEditedRef.current && result.description) {
        setDescription(result.description);
        setIsEditingDescription(false);
      }
      if (!categoryEditedRef.current && result.category) {
        setCategory(result.category);
      }
    },
    onAfterAnalysis: async ({ isCurrent }) => {
      const meta = stage2LocationMetaRef.current;
      const acquisition = resolveLocationAcquisition({
        hasExifGps: Boolean(meta?.exifCoordinates),
        metadataStatus: meta?.metadataStatus,
        captureSource: lateHandlersRef.current.getCaptureSource(),
        isMobileCameraDevice: isMobileCaptureDevice(),
      });
      if (acquisition !== 'device_consent') return;
      if (!lateHandlersRef.current.hasClearanceToken()) return;
      await lateHandlersRef.current.requestDeviceLocationFallback(isCurrent);
    },
  });
  const {
    imageDataUrl,
    moderationImageDataUrl,
    imageSizeKb,
    imageBytes,
    redactionRecord,
    isPhotoVerified,
    isAnalyzingPhoto,
    photoCheckPhase,
    ownedStep,
    terminalBlockMessage,
    analysisFrameRef,
    captureMetaRef,
    compressedArtifactRef,
    captureSourceRef,
    lastSelectionRef,
    draftR2Ref,
    photoClearanceTokenRef,
    cleanupDraftPhoto,
    clearPhotoArtifacts,
    handleRetryPhotoUpload,
    handleRetryPhotoCheck,
    handleRetryPhotoRedaction,
    handleFileChange,
  } = photoFlow;
  const primaryPipeline = photoFlow.primaryPipeline;
  const getFailureDiagnostics = photoFlow.getFailureDiagnostics;
  const abortAnalysisRef = useRef(photoFlow.abortAnalysis);
  useEffect(() => {
    failureDiagnosticsRef.current = photoFlow.getFailureDiagnostics;
    abortAnalysisRef.current = photoFlow.abortAnalysis;
  });

  // Latest coordinates for async callbacks (`resolveAcquiredAddress` guards a stale pin).
  const mapCoordinatesRef = useRef({
    lat: defaultInitialCoords.lat,
    lng: defaultInitialCoords.lng,
  });

  useEffect(() => {
    mapCoordinatesRef.current = mapCoordinates;
  }, [mapCoordinates]);

  useEffect(() => {
    return () => {
      abortAnalysisRef.current();
      locationResolveAbortRef.current?.abort();
      cleanupDraftPhoto();
    };
  }, [cleanupDraftPhoto]);

  const handleModalClose = () => {
    const resetMeta = getInitialLocationMeta();
    const resetCoords = resetMeta.coordinates || { ...DEFAULT_PH_COORDS };
    const resetTriage = IS_DUMMY_MODE_ENABLED ? PRESET_PHOTO_TRIAGE[DEFAULT_PRESET_URL] : undefined;
    const resetCat: IssueCategory = resetTriage?.category || 'roads_potholes';
    const resetDesc = resetTriage?.description || '';

    photoFlow.resetPhotoState(Boolean(submittedReport && !submittedAsExisting));
    handleLocationPermissionDismiss();
    cancelLocationResolve();
    setAcquiredAddress(null);
    descriptionEditedRef.current = false;
    categoryEditedRef.current = false;

    setIsEditingDescription(false);
    setSubmittedReport(null);
    setSubmittedAsExisting(false);
    setIsConfirmingExisting(false);
    setDescription(resetDesc);
    setAiSuggestedDescription(resetDesc);
    setCategory(resetCat);
    setAiSuggestedCategory(resetTriage?.category || null);
    setRoadClass('unknown');
    setRoadType(undefined);
    setVisualEnvironment(resetTriage?.visualEnvironment || 'unknown');
    setVisualContextEvidence(resetTriage?.visualContextEvidence || '');
    setIsSevere(false);
    setDismissedSimilar(false);
    setSubmitError('');
    setValidationFailure(null);
    setFieldErrors({});
    setIsSubmitting(false);
    setDetectedLocationMeta(resetMeta);
    setHasUserPinnedInPh(IS_DUMMY_MODE_ENABLED);
    setIsMapPinInPh(true);
    setMapCoordinates(resetCoords);
    setPhotoOriginalCoords(resetCoords);
    setLocationSource(IS_DUMMY_MODE_ENABLED ? 'exif' : null);
    setIsLocationCommitted(IS_DUMMY_MODE_ENABLED);
    setLocationAccuracyMeters(null);
    setIsEditingLocation(false);
    setLocationSnapshot(null);
    setSearchTarget(null);
    setSelectedRegionId(resetMeta.regionId);
    setSelectedCityName(resetMeta.city);
    setSelectedProvince(resetMeta.province);
    setSelectedBarangay(resetMeta.barangay);
    setStreet(resetMeta.street);
    setLandmark(resetMeta.landmark || '');
    onClose();
  };

  const handleToggleDescriptionEdit = () => {
    setIsEditingDescription((prev) => !prev);
  };

  /**
   * The human replacement for the vision AI's classification: picking a category on the
   * Description field commits both the mirrored description text and the category itself,
   * which the agency memo then re-derives deterministically.
   */
  const handleCategoryChange = (newCat: IssueCategory) => {
    categoryEditedRef.current = true;
    descriptionEditedRef.current = true;
    setCategory(newCat);
    setDescription(CATEGORY_LABELS[newCat].description);
    setIsEditingDescription(false);
    if (fieldErrors.description) {
      setFieldErrors((prev) => ({ ...prev, description: undefined }));
    }
  };

  /** The only Auto: restores the vision AI's category + description pair at once. */
  const handleResetDescriptionToAi = () => {
    if (!aiSuggestedCategory) return;
    categoryEditedRef.current = false;
    descriptionEditedRef.current = false;
    setCategory(aiSuggestedCategory);
    setDescription(aiSuggestedDescription);
    setIsEditingDescription(false);
    if (fieldErrors.description) {
      setFieldErrors((prev) => ({ ...prev, description: undefined }));
    }
  };

  const similarReports: SimilarityResult[] = useMemo(() => {
    if (!existingReports || existingReports.length === 0) return [];
    return findSimilarReports(
      {
        description,
        category,
        primaryAgency: assignedAgency,
        region: selectedRegionId,
        city: selectedCityName,
        barangay: selectedBarangay,
        street,
        landmark,
        coordinates: mapCoordinates,
      },
      existingReports,
      48
    );
  }, [
    description,
    category,
    assignedAgency,
    selectedRegionId,
    selectedCityName,
    selectedBarangay,
    street,
    landmark,
    mapCoordinates,
    existingReports,
  ]);

  const presetLocationAddress = useMemo(
    () => toPresetGeocodedAddress(detectedLocationMeta),
    [detectedLocationMeta]
  );

  /** Stops an automatic address resolve: a new selection, a closed modal, or a citizen pin. */
  const cancelLocationResolve = () => {
    locationResolveAbortRef.current?.abort();
    locationResolveAbortRef.current = null;
    locationResolveSeqRef.current += 1;
    setIsResolvingAddress(false);
  };

  /**
   * Resolves the street and the PSGC names for a location the photo acquired by itself (EXIF GPS
   * or the device fix).
   *
   * The picker used to be the only place that reverse-geocoded, so a photo with GPS showed bare
   * coordinates on the summary card until the citizen tapped `Change` and confirmed a pin — even
   * though the address was already knowable. This runs the same seam the picker uses
   * (`lib/geo/pinAddress.ts`: PSGC polygons + one reverse geocode), bounded by that seam's own
   * timeouts and aborted by `cancelLocationResolve`. The result is applied only while the pin is
   * still the one the photo produced, so it can never overwrite a citizen's own placement.
   */
  const resolveAcquiredAddress = async (coordinates: { lat: number; lng: number }) => {
    cancelLocationResolve();
    const seq = locationResolveSeqRef.current;
    const controller = new AbortController();
    locationResolveAbortRef.current = controller;
    setIsResolvingAddress(true);
    try {
      const resolved = await resolvePinAddress(coordinates, controller.signal);
      if (controller.signal.aborted || seq !== locationResolveSeqRef.current) return;

      const context = mapCoordinatesRef.current;
      const stillOnAcquiredPin =
        Math.abs(context.lat - coordinates.lat) < LOCATION_RESOLVE_EPSILON &&
        Math.abs(context.lng - coordinates.lng) < LOCATION_RESOLVE_EPSILON;
      if (!stillOnAcquiredPin) return;

      setStreet(resolved.street);
      setSelectedBarangay(resolved.barangay);
      setSelectedCityName(resolved.city);
      setSelectedCityCode(resolved.cityCode || '');
      setSelectedProvince(resolved.province);
      setSelectedRegionId(resolved.regionId);
      setLandmark(resolved.landmark || '');
      setRoadClass(resolved.roadClass || 'unknown');
      setRoadType(resolved.roadType);
      // The drawer starts from this instead of geocoding the very same pin a second time.
      setAcquiredAddress(resolved);
    } catch (err) {
      if ((err as { name?: string })?.name !== 'AbortError') {
        console.warn('Could not resolve the acquired address:', err);
      }
    } finally {
      if (seq === locationResolveSeqRef.current) setIsResolvingAddress(false);
    }
  };

  const applyPhotoLocationMeta = (meta: PhotoLocationMetadata) => {
    // A new acquisition invalidates whatever the previous photo resolved.
    cancelLocationResolve();
    setAcquiredAddress(null);
    setDetectedLocationMeta(meta);
    const needsExplicitPin =
      meta.metadataStatus === 'outside_ph' || meta.metadataStatus === 'missing_metadata';
    setHasUserPinnedInPh(!needsExplicitPin);

    // Only a PH-valid acquisition becomes a coordinate. `missing_metadata` and `outside_ph` carry
    // `PH_DEFAULT_CENTER` as a *viewport* suggestion, and writing it into `mapCoordinates` claimed
    // a location the photo never had (the summary card then read "City of Manila" for a gallery
    // pick with no GPS). Those paths keep the previous centre, leave `locationSource` null, and
    // open the correction drawer instead of inventing an address.
    const acquired = meta.metadataStatus === 'valid_ph' && Boolean(meta.coordinates);
    if (acquired && meta.coordinates) {
      setMapCoordinates(meta.coordinates);
      setPhotoOriginalCoords(meta.coordinates);
      setIsMapPinInPh(isWithinPhilippines(meta.coordinates.lat, meta.coordinates.lng));
    }
    setLocationSource(
      acquired
        ? meta.source === 'device_fallback'
          ? 'device_gps'
          : meta.source === 'exif_gps' || meta.source === 'preset_metadata'
          ? 'exif'
          : null
        : null
    );
    // The programmatic commit: a location that arrived with the photo needs no confirmation, so the
    // card opens on it. An unresolved or out-of-PH acquisition commits nothing and stays in the
    // drawer, where the citizen places the pin themselves.
    setIsLocationCommitted(acquired);
    setLocationAccuracyMeters(acquired ? meta.accuracyMeters ?? null : null);
    setSelectedRegionId(meta.regionId);
    setSelectedCityName(meta.city);
    // A new acquisition invalidates the previous pin's PSGC code; the resolve below fills it.
    setSelectedCityCode('');
    setSelectedProvince(meta.province);
    setSelectedBarangay(meta.barangay);
    setStreet(meta.street);
    setLandmark(meta.landmark || '');
    setDismissedSimilar(false);

    // A photo that brought its own GPS, or a device fix, arrives as bare coordinates: resolve the
    // street and the administrative names now, so the card never needs `Change` → `Confirm`.
    // Preset metadata already carries them, and an unresolved/out-of-PH acquisition resolves
    // nothing (there is no coordinate to stand behind).
    if (acquired && meta.coordinates && !meta.street && !meta.barangay && !meta.city) {
      void resolveAcquiredAddress(meta.coordinates);
    }
  };

  /**
   * Applies photo location metadata. When `captureMeta` is supplied (pipeline stage 0)
   * no file is re-read; the preset path still resolves from the preset metadata map.
   */
  const extractAndApplyPhotoLocation = async (
    captureMeta?: PhotoCaptureMeta | null,
    presetUrl?: string
  ): Promise<PhotoLocationMetadata | null> => {
    setIsExtractingLocation(true);
    try {
      const meta = presetUrl
        ? await detectLocationFromPhoto(undefined, presetUrl)
        : buildLocationMetaFromExifGps(
            captureMeta?.gps ?? null,
            describeCaptureMetadataNote(captureMeta)
          );
      applyPhotoLocationMeta(meta);
      return meta;
    } catch (err) {
      console.warn('Location extraction error:', err);
      return null;
    } finally {
      setIsExtractingLocation(false);
    }
  };

  /**
   * Applies a device GPS fix as the photo location. `buildDeviceFallbackLocationMeta`
   * returns null outside the Philippines, which correctly leaves the manual pin in place.
   */
  const applyDeviceLocation = (fix: DevicePositionFix) => {
    const meta = buildDeviceFallbackLocationMeta(fix);
    if (meta) applyPhotoLocationMeta(meta);
  };

  /**
   * Shared step 2 of the location cascade (`lib/photoLocationSource.ts`): a verified
   * live capture with no EXIF GPS asks for the device fix, once, after the photo is
   * validated. The consent sheet itself is rendered by the caller.
   */
  const {
    isLocationPermissionOpen,
    requestDeviceLocationFallback,
    handleLocationPermissionAllow,
    handleLocationPermissionDismiss,
  } = useDeviceLocationFallback({
    onResolved: applyDeviceLocation,
    onExtractingChange: setIsExtractingLocation,
  });

  useEffect(() => {
    lateHandlersRef.current = {
      handleLocationPermissionDismiss,
      cancelLocationResolve,
      extractAndApplyPhotoLocation,
      requestDeviceLocationFallback,
      getCaptureSource: () => photoFlow.captureSourceRef.current,
      hasClearanceToken: () => Boolean(photoFlow.photoClearanceTokenRef.current),
    };
  });

  const handleMapLocationChange = (
    loc: GeocodedAddress & { lat: number; lng: number },
    isUserAction: boolean
  ) => {
    const pinInPh = isWithinPhilippines(loc.lat, loc.lng) && loc.isInPhilippines !== false;
    setIsMapPinInPh(pinInPh);
    if (isUserAction) {
      // A live pin — hand-moved or search-picked — is a draft, so it writes provenance but never
      // `isLocationCommitted`: the drawer stays open until the citizen confirms it.
      cancelLocationResolve();
      setAcquiredAddress(null);
      setHasUserPinnedInPh(pinInPh);
      if (pinInPh && (submitError || validationFailure)) clearValidationErrors();
      // A citizen-placed pin is its own provenance, and it is no longer the device fix, so that
      // fix's accuracy radius must not survive on the card. An out-of-PH pan records no source at
      // all: there is nothing to stand behind yet.
      if (pinInPh) {
        setLocationSource(pendingSearchPickRef.current ? 'search_pin' : 'manual_pin');
        setLocationAccuracyMeters(null);
      }
      pendingSearchPickRef.current = false;
    }
    const nextRoadClass = loc.roadClass || 'unknown';
    setRoadClass(nextRoadClass);
    setRoadType(loc.roadType);
    setSelectedRegionId(loc.regionId);
    setSelectedCityName(loc.city);
    setSelectedCityCode(loc.cityCode || '');
    setSelectedProvince(loc.province);
    setSelectedBarangay(loc.barangay);
    setStreet(loc.street);
    setLandmark(loc.landmark || '');
    setMapCoordinates({ lat: loc.lat, lng: loc.lng });
  };

  const handlePresetSelect = async (presetUrl: string, sizeKb: number) => {
    cancelLocationResolve();
    setAcquiredAddress(null);
    photoFlow.applyPresetPhoto(presetUrl, sizeKb);

    descriptionEditedRef.current = false;
    categoryEditedRef.current = false;
    setIsEditingDescription(false);
    setRoadClass('unknown');
    setRoadType(undefined);
    setDismissedSimilar(false);
    setFieldErrors((prev) => ({ ...prev, photo: undefined, description: undefined }));
    clearValidationErrors();

    const presetTriage = PRESET_PHOTO_TRIAGE[presetUrl];
    const nextCat: IssueCategory = presetTriage?.category || 'roads_potholes';
    const nextDesc = presetTriage?.description || '';
    const nextVisualEnv = presetTriage?.visualEnvironment || 'unknown';
    const nextVisualEvidence = presetTriage?.visualContextEvidence || '';
    setCategory(nextCat);
    setAiSuggestedCategory(presetTriage?.category || null);
    setDescription(nextDesc);
    setAiSuggestedDescription(nextDesc);
    setVisualEnvironment(nextVisualEnv);
    setVisualContextEvidence(nextVisualEvidence);

    await extractAndApplyPhotoLocation(undefined, presetUrl);
  };

  // Picker-first entry (`lib/photoPicker.ts`): the citizen selected this photo before the sheet
  // mounted, so it goes through the exact fresh-selection waterfall — once, even across a
  // StrictMode re-run or a gate that flips to ready later. The caller resets the prop on close.
  const processSelectedPhotoRef = useRef(photoFlow.processSelectedPhoto);
  useEffect(() => {
    processSelectedPhotoRef.current = photoFlow.processSelectedPhoto;
  });
  const consumedInitialPhotoRef = useRef<File | null>(null);
  useEffect(() => {
    if (!initialPhotoFile || consumedInitialPhotoRef.current === initialPhotoFile) return;
    consumedInitialPhotoRef.current = initialPhotoFile;
    void processSelectedPhotoRef.current(initialPhotoFile, 'upload');
  }, [initialPhotoFile]);


  const executeReportSubmission = async () => {
    clearValidationErrors();
    setFieldErrors({});

    // The device handle names the submission; there is nothing to ask the citizen.
    const chosenUsername = sanitizeUsername(lockedUsername) || '';

    setIsSubmitting(true);
    try {
      const latestStatus = await systemStatus.refreshSystemStatus();
      if (!latestStatus.canSubmit) {
        reportValidationFailure({
          stage: 'pre_submit_capacity',
          rawMessage:
            latestStatus.reason ||
            'Submissions are currently paused while high traffic cools down. Public map browsing remains online.',
        });
        return;
      }

      let finalPrimaryUrl = draftR2Ref.current?.publicUrl || imageDataUrl;
      let finalPrimaryBytes = draftR2Ref.current?.bytes ?? imageBytes;

      if (!draftR2Ref.current?.publicUrl) {
        const uploadResult = await uploadCompressedPhotosToStorage({
          folder: 'reports',
          photos: [
            {
              blob: compressedArtifactRef.current?.blob ?? null,
              dataUrl: imageDataUrl,
              sizeBytes: imageBytes,
            },
          ],
        });
        if (!uploadResult.ok) {
          reportValidationFailure({
            stage: 'stage2_security',
            rawMessage: uploadResult.error,
            field: 'photo',
            technicalDetail: uploadResult.technicalDetail,
          });
          return;
        }
        finalPrimaryUrl = uploadResult.urls[0] || imageDataUrl;
        finalPrimaryBytes = uploadResult.bytes[0] ?? imageBytes;
      }

      const newReport = buildNewReportPayload({
        street,
        selectedBarangay,
        selectedCityName,
        cityCode: selectedCityCode,
        selectedProvince,
        selectedRegionId,
        landmark,
        mapCoordinates,
        locationSource,
        locationAccuracyMeters,
        category,
        description,
        assignedAgency,
        agencyRationale,
        imageDataUrl: finalPrimaryUrl,
        imageSizeKb: Math.max(1, Math.round(finalPrimaryBytes / 1024)),
        imageBytes: finalPrimaryBytes,
        isSevere,
        chosenUsername,
      });

      const activeDraft = draftR2Ref.current;
      const result = await onSubmitReport(
        newReport,
        chosenUsername,
        moderationImageDataUrl || undefined,
        {
          r2Key: activeDraft?.r2Key,
          csamProbeToken: activeDraft?.csamProbeToken,
          photoClearanceToken:
            photoClearanceTokenRef.current || activeDraft?.photoClearanceToken,
          draftDeleteToken: activeDraft?.draftDeleteToken,
        }
      );
      if (result && !result.ok) {
        if (result.terminal) {
          photoFlow.detachDraftAfterSubmit();
          photoFlow.clearStagedPhoto();
          setValidationFailure(null);
          photoFlow.setTerminalBlockMessage(result.error || TERMINAL_BLOCK_FALLBACK_MESSAGE);
          return;
        }
        if (result.field === 'photo') {
          cleanupDraftPhoto();
          photoFlow.clearStagedPhoto();
        }
        const msg = result.error || 'Could not post report. Please try again.';
        if (result.field === 'description') setIsEditingDescription(true);
        reportValidationFailure({
          stage: 'server_submit',
          code: result.code,
          rawMessage: msg,
          field: result.field,
          technicalDetail: result.technicalDetail,
        });
        return;
      }
      photoFlow.detachDraftAfterSubmit();
      setSubmittedAsExisting(false);
      setSubmittedReport(result?.report || newReport);

      // The report is already stored, so the initial agency dispatch runs after the success
      // state and never blocks (or fails) the submission. It is the only initial-dispatch call
      // site; confirmation-milestone follow-ups are triggered from the verify route, and fix
      // votes never mail.
      if (result?.report) {
        void dispatchAgencyEmailForReport({
          report: result.report,
          imageBlob: compressedArtifactRef.current?.blob ?? null,
        }).then((outcome) => {
          if (outcome.status !== 'sent') {
            console.info(
              `[dispatch] client outcome=${outcome.status}${
                outcome.reason ? ` reason=${outcome.reason}` : ''
              }`
            );
          }
        });
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const requiresExplicitPhPin =
    detectedLocationMeta?.metadataStatus === 'outside_ph' ||
    detectedLocationMeta?.metadataStatus === 'missing_metadata';

  /** Opens the correction drawer, snapshotting the committed location so Cancel can restore it. */
  const beginLocationEdit = () => {
    setLocationSnapshot(
      locationSource
        ? {
            coordinates: { ...mapCoordinates },
            source: locationSource,
            accuracyMeters: locationAccuracyMeters,
            street,
            barangay: selectedBarangay,
            city: selectedCityName,
            cityCode: selectedCityCode,
            province: selectedProvince,
            regionId: selectedRegionId,
            landmark,
            roadClass,
            roadType,
            hasUserPinnedInPh,
            isCommitted: isLocationCommitted,
          }
        : null
    );
    setIsEditingLocation(true);
    // Opening the drawer un-commits: whatever the citizen moves from here is a draft until they
    // confirm again (or cancel back to the snapshot), so an edit can never post itself.
    setIsLocationCommitted(false);
  };

  /**
   * Collapses the drawer and commits the pin on screen. The form already holds the settled pin, so
   * nothing else moves; this is simply the only explicit way back to the card.
   */
  const confirmLocationEdit = () => {
    setIsLocationCommitted(true);
    setIsEditingLocation(false);
    setLocationSnapshot(null);
    // A "confirm the pin" rejection is answered by this click, so its banner must not outlive it.
    if (isMapPinInPh && (submitError || validationFailure)) clearValidationErrors();
  };

  /** Restores the snapshot taken at open; only offered when one exists (never in manual_pin). */
  const cancelLocationEdit = () => {
    const snapshot = locationSnapshot;
    setIsEditingLocation(false);
    setLocationSnapshot(null);
    setSearchTarget(null);
    if (!snapshot) return;

    setLocationSource(snapshot.source);
    setLocationAccuracyMeters(snapshot.accuracyMeters);
    setMapCoordinates({ ...snapshot.coordinates });
    setStreet(snapshot.street);
    setSelectedBarangay(snapshot.barangay);
    setSelectedCityName(snapshot.city);
    setSelectedCityCode(snapshot.cityCode);
    setSelectedProvince(snapshot.province);
    setSelectedRegionId(snapshot.regionId);
    setLandmark(snapshot.landmark);
    setRoadClass(snapshot.roadClass);
    setRoadType(snapshot.roadType);
    setHasUserPinnedInPh(snapshot.hasUserPinnedInPh);
    setIsLocationCommitted(snapshot.isCommitted);
  };

  /**
   * A search hit carries coordinates and a display label; the picker re-settles the address from
   * PSGC + one reverse geocode. The flag only makes the resulting pin report `search_pin`.
   */
  const handleSearchPick = (suggestion: AddressSearchSuggestion) => {
    pendingSearchPickRef.current = true;
    searchNonceRef.current += 1;
    setSearchTarget({
      lat: suggestion.lat,
      lng: suggestion.lng,
      label: suggestion.label,
      nonce: searchNonceRef.current,
    });
  };

  const locationSummary = formatLocationSummaryLines({
    street,
    barangay: selectedBarangay,
    city: selectedCityName,
    province: selectedProvince,
  });

  const location: ReportLocationView = {
    mode: resolveLocationDisclosure({
      isPhotoVerified,
      isCommitted: isLocationCommitted,
      isEditRequested: isEditingLocation,
    }),
    source: locationSource,
    provenanceLabel: describeLocationSource(locationSource),
    primaryLine: locationSummary.primaryLine,
    secondaryLine: locationSummary.secondaryLine,
    coordinates: mapCoordinates,
    accuracyMeters: locationAccuracyMeters,
    isPinInPh: isMapPinInPh,
    isResolvingAddress,
    requiresExplicitPin: requiresExplicitPhPin,
    hasUserPinned: hasUserPinnedInPh,
    canCancel: locationSnapshot !== null,
    // A preset's address, or the one already resolved for an EXIF/device acquisition, so opening
    // the drawer never geocodes the same pin a second time.
    initialAddress: presetLocationAddress ?? acquiredAddress,
    originalPhotoCoordinates: photoOriginalCoords,
    searchTarget,
    beginEdit: beginLocationEdit,
    confirmEdit: confirmLocationEdit,
    cancelEdit: cancelLocationEdit,
    onLocationChange: handleMapLocationChange,
    onSearchPick: handleSearchPick,
  };

  /**
   * The failed step the preview reports. A terminal block owns the whole modal body
   * (`TerminalBlockCard`, Close only) and never becomes an overlay: a blocked photo must not
   * look re-submittable. Form-level failures (description, Turnstile, capacity) have no photo
   * step and keep their own copy.
   */
  const photoFailure = useMemo<PhotoOverlayFailure | null>(() => {
    if (!validationFailure || terminalBlockMessage) return null;
    const step = PHOTO_STEP_BY_FAILURE_STAGE[validationFailure.stage];
    if (!step) return null;
    return {
      step,
      body: validationFailure.message,
    };
  }, [validationFailure, terminalBlockMessage]);

  /**
   * Facts for the copyable support report. `null` when the failure has no diagnostic (a rejection
   * whose copy already says everything), so no technical row ever appears without something in it.
   */
  const failureFacts = useMemo<FailureFacts | null>(() => {
    if (!validationFailure) return null;
    return createFailureFacts({
      surface: 'report_upload',
      stage: validationFailure.stage,
      stageLabel: validationFailure.stageLabel,
      code: validationFailure.code,
      detail: validationFailure.technicalDetail,
      step: PHOTO_STEP_BY_FAILURE_STAGE[validationFailure.stage],
      diagnostics: validationFailure.diagnostics,
      occurredAt: validationFailure.occurredAt,
      // A blocked blur is the one failure whose report needs the engine: `warmup:` / `session:`
      // separate "this runtime cannot run the model" from "this photo's tensor is wrong", and the
      // citizen gets a usable next step instead of another round trip. Every other stage has no
      // wasm session to describe.
      runtime:
        validationFailure.stage === 'stage1_redaction' ? getRedactionRuntimeFacts() : undefined,
    });
  }, [validationFailure]);

  /** A photo-step failure: the reference row belongs under the preview. */
  const photoFailureReport = useMemo(
    () =>
      failureFacts && !terminalBlockMessage && PHOTO_STEP_BY_FAILURE_STAGE[failureFacts.stage]
        ? failureFacts
        : null,
    [failureFacts, terminalBlockMessage]
  );

  /** A form-level failure: the reference row belongs under the banner. */
  const bannerFailureReport = useMemo(
    () =>
      failureFacts && !terminalBlockMessage && !PHOTO_STEP_BY_FAILURE_STAGE[failureFacts.stage]
        ? failureFacts
        : null,
    [failureFacts, terminalBlockMessage]
  );

  /**
   * Advisories are strips inside the frame, never scrims: a photo with no GPS tag can still be
   * posted once the map pin is confirmed, so the citizen has to keep seeing the pixels. A blur
   * that failed on a warm setup never reaches this branch — the pipeline halts that step and the
   * overlay shows the standard retry — so only causes a retry cannot fix are advised here.
   * A failure always outranks them.
   */
  const photoAdvisory = useMemo<PhotoOverlayAdvisory | null>(() => {
    if (photoFailure || !isPhotoVerified) return null;
    const redactionNotice = describeRedactionStatus(primaryPipeline.redactionStatus);
    if (redactionNotice) {
      return {
        step: 'redaction',
        message: redactionNotice.message,
        // A failure that survived its own rebuild-and-retry has nothing left to retry, and
        // `decideRedactionGate` already treats it as final: the strip keeps the fact and drops the
        // button instead of promising a loop that has failed twice on this device.
        actionLabel: redactionAdvisoryActionLabel(primaryPipeline.redactionRecord),
      };
    }
    if (!requiresExplicitPhPin || hasUserPinnedInPh) return null;
    if (detectedLocationMeta?.metadataStatus === 'outside_ph') {
      const coords = detectedLocationMeta.exifCoordinates;
      return {
        step: 'location',
        message: `Photo metadata is outside the Philippines${
          coords ? ` (${formatCoordPair(coords.lat, coords.lng)})` : ''
        }. Please choose another or enter the location manually on the map below.`,
      };
    }
    return { step: 'location', message: PHOTO_STEP_COPY.location.error };
  }, [
    photoFailure,
    primaryPipeline.redactionStatus,
    primaryPipeline.redactionRecord,
    isPhotoVerified,
    requiresExplicitPhPin,
    hasUserPinnedInPh,
    detectedLocationMeta,
  ]);

  /**
   * Degraded-but-continuing. When this client cannot blur at all, `best_effort` keeps the photo —
   * the citizen reads a strip, not a scrim — but that strip is still a failed step with a "Try
   * again" button and no facts to copy. This is that row: the same facts the halting error would
   * carry, so a report about a blur that never runs is possible even though the photo continued.
   * Never rendered alongside a failure: `photoFailure` outranks the advisory.
   */
  const photoAdvisoryReport = useMemo<FailureFacts | null>(() => {
    if (!photoAdvisory || photoAdvisory.step !== 'redaction' || terminalBlockMessage) return null;
    const record = primaryPipeline.redactionRecord;
    if (!record) return null;
    return createFailureFacts({
      surface: 'report_upload',
      stage: 'stage1_redaction',
      stageLabel: VALIDATION_STAGE_LABELS.stage1_redaction,
      step: 'redaction',
      detail: describeRedactionFacts(record, getRedactionSetupFailure()),
      diagnostics: getFailureDiagnostics(),
      // The photo continued (best_effort policy): the copied report must say so, or a degraded
      // photo reads as a blocked upload and every diagnosis starts from a false premise.
      continued: true,
      runtime: getRedactionRuntimeFacts(),
    });
  }, [
    photoAdvisory,
    terminalBlockMessage,
    primaryPipeline.redactionRecord,
    getFailureDiagnostics,
  ]);

  /** One reference row per preview: a failed step outranks a skipped one. */
  const photoReferenceReport = useMemo(
    () => photoFailureReport ?? photoAdvisoryReport,
    [photoFailureReport, photoAdvisoryReport]
  );

  /** The one state the preview renders; copy and precedence live in `lib/photoCheckPhase.ts`. */
  const photoOverlay = useMemo(
    () =>
      resolvePhotoOverlay({
        phase: photoCheckPhase,
        setupPercent:
          primaryPipeline.redactionSetup.phase === 'downloading'
            ? primaryPipeline.redactionSetup.percent
            : null,
        // Pipeline stages and this hook's stages never overlap, so `??` is one owner per wait.
        activeStep: ownedStep ?? primaryPipeline.pipelineStep,
        failure: photoFailure,
        advisory: photoAdvisory,
      }),
    [
      photoCheckPhase,
      primaryPipeline.redactionSetup,
      primaryPipeline.pipelineStep,
      ownedStep,
      photoFailure,
      photoAdvisory,
    ]
  );

  /** Re-runs the failed step on the retained photo (non-retryable steps re-pick instead). */
  const handleRetryPhotoStep = () => {
    if (!photoOverlay || photoOverlay.kind === 'busy') return;
    if (photoOverlay.action?.kind !== 'retry') return;
    if (photoOverlay.step === 'upload') {
      void handleRetryPhotoUpload();
      return;
    }
    if (photoOverlay.step === 'redaction') {
      void handleRetryPhotoRedaction();
      return;
    }
    void handleRetryPhotoCheck();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (terminalBlockMessage) return;
    if (!isPhotoVerified) return;
    setFieldErrors({});
    clearValidationErrors();

    if (!systemStatus.canSubmit) {
      reportValidationFailure({
        stage: 'pre_submit_capacity',
        rawMessage:
          systemStatus.reason ||
          'Submissions are currently paused while traffic cools down. Public map browsing remains online.',
      });
      return;
    }

    const preCheck = validateUploadPreSubmit({
      imageDataUrl,
      isMapPinInPh,
      mapCoordinates,
      requiresExplicitPhPin,
      hasUserPinnedInPh,
      isLocationCommitted,
      metadataStatus: detectedLocationMeta?.metadataStatus,
      description,
      isTurnstileMissingInProd,
      isClientTurnstileEnabled,
      verificationProof: getVerifySessionToken(),
    });
    if (!preCheck.ok) {
      if (preCheck.field) {
        setFieldErrors({ [preCheck.field]: preCheck.message });
        if (preCheck.field === 'description') setIsEditingDescription(true);
      }
      setValidationFailure({
        stage: preCheck.stage,
        stageLabel: preCheck.stageLabel,
        message: preCheck.message,
        occurredAt: new Date().toISOString(),
        diagnostics: primaryPipeline.getFailureDiagnostics(),
      });
      setSubmitError(preCheck.message);
      return;
    }

    await executeReportSubmission();
  };

  const confirmSameIssueWithReport = async (reportId: string, candidateUsername?: string) => {
    if (!onUpvoteExistingReport) return;
    setSubmitError('');
    setIsConfirmingExisting(true);
    try {
      const res = await onUpvoteExistingReport(reportId, candidateUsername);
      if (res && !res.ok) {
        const msg = res.error || 'Could not confirm existing report. Please try again.';
        if (res.field) setFieldErrors({ [res.field]: msg });
        setSubmitError(msg);
        return;
      }
      const matched =
        similarReports.find((item) => item.report.id === reportId)?.report ||
        existingReports.find((r) => r.id === reportId);
      cleanupDraftPhoto();
      if (matched) {
        // The author's own report is acknowledged, never confirmed: `toggleUpvote` wrote no
        // verification for it, so the banner must not claim one (`lib/reportVoting.ts`).
        const updatedMatched: UrbanReport =
          matched.userAuthored || matched.userVerified || matched.isLikelyFixed
            ? matched
            : {
                ...matched,
                userVerified: true,
                verificationsCount: (matched.verificationsCount || 1) + 1,
              };
        setSubmittedAsExisting(true);
        setSubmittedReport(updatedMatched);
      } else {
        handleModalClose();
      }
    } finally {
      setIsConfirmingExisting(false);
    }
  };

  const handleUpvoteExisting = async (reportId: string) => {
    if (!onUpvoteExistingReport || isConfirmingExisting) return;
    await confirmSameIssueWithReport(reportId, sanitizeUsername(lockedUsername) || undefined);
  };

  return {
    systemStatus,
    lockedUsername,
    submittedReport,
    submittedAsExisting,
    description,
    aiSuggestedDescription,
    isEditingDescription,
    category,
    aiSuggestedCategory,
    dismissedSimilar,
    setDismissedSimilar,
    submitError,
    setSubmitError,
    validationFailure,
    clearValidationErrors,
    fieldErrors,
    setFieldErrors,
    terminalBlockMessage,
    isSubmitting,
    isConfirmingExisting,
    imageDataUrl,
    imageSizeKb,
    /** Local preview (object URL → compressed frame) so the photo mounts immediately. */
    previewUrl: primaryPipeline.previewUrl || imageDataUrl,
    isCompressing: primaryPipeline.isCompressing,
    isPreparingImage: primaryPipeline.isPreparingImage,
    isRedacting: primaryPipeline.isRedacting,
    /** Forced setup progress for the blur (copy + live byte percentage). */
    redactionSetup: primaryPipeline.redactionSetup,
    redactionStatus: primaryPipeline.redactionStatus,
    /** What the blur step actually did (drives the honest success line + attestation). */
    redactionRecord,
    isPhotoVerified,
    isAnalyzingPhoto,
    photoCheckPhase,
    /** The single state the photo preview renders (copy + precedence in lib/photoCheckPhase). */
    photoOverlay,
    /** Copyable support facts; the modal places each one under its own surface. */
    photoFailureReport,
    /** The same row for a skipped (not failed) blur, so a degrade is reportable too. */
    photoReferenceReport,
    bannerFailureReport,
    handleRetryPhotoStep,
    handleRetryPhotoCheck,
    handleRetryPhotoUpload,
    handleRetryPhotoRedaction,
    detectedLocationMeta,
    presetLocationAddress,
    isExtractingLocation,
    hasUserPinnedInPh,
    isMapPinInPh,
    requiresExplicitPhPin,
    mapCoordinates,
    photoOriginalCoords,
    selectedCityName,
    selectedProvince,
    selectedRegionId,
    isSevere,
    setIsSevere,
    assignedAgency,
    agencyRationale,
    similarReports,
    hasSimilarMatches: similarReports.length > 0,
    handleModalClose,
    handleToggleDescriptionEdit,
    handleResetDescriptionToAi,
    handleCategoryChange,
    handleMapLocationChange,
    /** The two-state disclosure view read by `components/upload/ReportLocationSection.tsx`. */
    location,
    handlePresetSelect,
    handleFileChange,
    handleSubmit,
    handleUpvoteExisting,
    isLocationPermissionOpen,
    handleLocationPermissionAllow,
    handleLocationPermissionDismiss,
  };
}
