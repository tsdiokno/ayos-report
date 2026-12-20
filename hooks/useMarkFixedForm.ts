'use client';

import React, { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import { FixLocationInput, FixPhotoMeta, ReportLocationSource, UrbanReport } from '@/lib/types';
import { buildFixGeoInferenceFromGps, FixPhotoGeoInference } from '@/lib/fixVerification';
import { useDeviceIdentity } from '@/lib/useDeviceIdentity';
import { sanitizeUsername } from '@/lib/security';
import type { ModerationErrorCode, ModerationField } from '@/lib/moderation/types';
import { formatCoordPair, isWithinPhilippines } from '@/lib/phBounds';
import { DevicePositionFix, GeocodedAddress, getCoordinatesForReport, PhotoMetadataStatus } from '@/lib/photoMetadata';
import { preloadExifr } from '@/lib/photoCaptureMeta';
import type { PhotoCaptureSource } from '@/lib/photoLocationData';
import { resolveLocationAcquisition } from '@/lib/photoLocationSource';
import { isMobileCaptureDevice } from '@/lib/installPlatform';
import { isClientTurnstileEnabled, isTurnstileMissingInProd } from '@/components/TurnstileWidget';
import { TERMINAL_BLOCK_FALLBACK_MESSAGE } from '@/lib/constants';
import {
  classifyPhotoPipelineFailure,
  VALIDATION_STAGE_LABELS,
  type ValidationGateStage,
} from '@/lib/uploadFormHelpers';
import { getRedactionRuntimeFacts, getRedactionSetupFailure } from '@/lib/photoRedaction';
import {
  describeRedactionFacts,
  describeRedactionStatus,
  redactionAdvisoryActionLabel,
} from '@/lib/photoRedaction/notices';
import { createFailureFacts, type FailureDiagnostics, type FailureFacts } from '@/lib/failureManifest';
import {
  PHOTO_STEP_BY_FAILURE_STAGE,
  PHOTO_STEP_COPY,
  isPhotoFailurePhase,
  resolvePhotoOverlay,
  type PhotoOverlayAdvisory,
  type PhotoOverlayFailure,
} from '@/lib/photoCheckPhase';
import { uploadCompressedPhotosToStorage } from '@/lib/r2ClientUpload';
import { describeUpstreamError } from '@/lib/upstreamRetry';
import { getVerifySessionToken } from '@/lib/verifySession';
import { usePhotoSubmissionFlow } from './usePhotoSubmissionFlow';
import { useDeviceLocationFallback } from './useDeviceLocationFallback';
import { useSystemStatus } from './useSystemStatus';

export interface VoteFixedPayload {
  reportId: string;
  hasPhoto: boolean;
  photoDataUrl?: string;
  moderationImageDataUrl?: string;
  imageBytes?: number;
  r2Key?: string;
  csamProbeToken?: string;
  photoClearanceToken?: string;
  draftDeleteToken?: string;
  photoMeta?: FixPhotoMeta;
  fixLocation?: FixLocationInput;
  contributorAlias?: string;
}

export interface VoteFixedResult {
  success: boolean;
  isLikelyFixed: boolean;
  error?: string;
  technicalDetail?: string;
  field?: ModerationField;
  code?: ModerationErrorCode;
  terminal?: boolean;
}

interface UseMarkFixedFormOptions {
  report: UrbanReport;
  onClose: () => void;
  onVoteFixed: (params: VoteFixedPayload) => Promise<VoteFixedResult> | VoteFixedResult;
}

export function useMarkFixedForm({ report, onClose, onVoteFixed }: UseMarkFixedFormOptions) {
  const { username: lockedUsername } = useDeviceIdentity();
  const systemStatus = useSystemStatus();

  const [geoInference, setGeoInference] = useState<FixPhotoGeoInference | null>(null);
  const fixGeoInferenceRef = useRef<FixPhotoGeoInference | null>(null);
  const [isInferringGeo, setIsInferringGeo] = useState(false);
  const [photoFailureStage, setPhotoFailureStage] = useState<ValidationGateStage | null>(null);
  const [fixLocationSource, setFixLocationSource] = useState<ReportLocationSource | null>(null);
  const [fixLocationAccuracyMeters, setFixLocationAccuracyMeters] = useState<number | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [failureReport, setFailureReport] = useState<FailureFacts | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<ModerationField, string>>>({});
  const [flaggedFixMetaStatus, setFlaggedFixMetaStatus] = useState<PhotoMetadataStatus | null>(null);
  const [flaggedFixCoords, setFlaggedFixCoords] = useState<{ lat: number; lng: number } | undefined>(
    undefined
  );
  const [hasUserPinnedFixInPh, setHasUserPinnedFixInPh] = useState(false);
  const [isFixPinInPh, setIsFixPinInPh] = useState(true);
  const [submissionResult, setSubmissionResult] = useState<{
    submitted: boolean;
    isLikelyFixed: boolean;
  } | null>(null);

  const failureDiagnosticsRef = useRef<() => FailureDiagnostics>(() => ({
    startedAtMs: null,
    trace: [],
    artifact: {},
  }));
  const lateHandlersRef = useRef({
    requestDeviceLocationFallback: async (_isCurrent: () => boolean) => {},
    handleLocationPermissionDismiss: () => {},
    getCaptureSource: (): PhotoCaptureSource => 'upload',
    hasClearanceToken: (): boolean => false,
  });

  const reportAnchorCoords = useMemo(() => getCoordinatesForReport(report), [report]);

  const reportFailure = useCallback(
    (params: {
      stage: ValidationGateStage;
      message: string;
      detail?: string;
      code?: ModerationErrorCode;
    }) => {
      setErrorMessage(params.message);
      setFailureReport(
        createFailureFacts({
          surface: 'fix_proof',
          stage: params.stage,
          stageLabel: VALIDATION_STAGE_LABELS[params.stage],
          code: params.code,
          detail: params.detail,
          step: PHOTO_STEP_BY_FAILURE_STAGE[params.stage],
          runtime: params.stage === 'stage1_redaction' ? getRedactionRuntimeFacts() : undefined,
          diagnostics: failureDiagnosticsRef.current(),
        })
      );
    },
    []
  );

  const applyFixGeoInference = useCallback(
    (
      inferred: FixPhotoGeoInference,
      options?: { source?: ReportLocationSource | null; accuracy?: number | null }
    ) => {
      fixGeoInferenceRef.current = inferred;
      setGeoInference(inferred);
      setFlaggedFixMetaStatus(inferred.metadataStatus);
      setFlaggedFixCoords(inferred.coordinates);
      const needsPin =
        inferred.metadataStatus === 'outside_ph' ||
        inferred.metadataStatus === 'missing_metadata';
      setHasUserPinnedFixInPh(!needsPin);
      setIsFixPinInPh(options?.source === 'device_gps' ? !needsPin : true);
      if (options) {
        setFixLocationSource(options.source ?? null);
        setFixLocationAccuracyMeters(options.accuracy ?? null);
      } else if (inferred.metadataStatus === 'valid_ph' && inferred.coordinates) {
        setFixLocationSource('exif');
        setFixLocationAccuracyMeters(null);
      } else {
        setFixLocationSource(null);
        setFixLocationAccuracyMeters(null);
      }
    },
    []
  );


interface UseMarkFixedFormOptions {
  report: UrbanReport;
  onClose: () => void;
  onVoteFixed: (params: VoteFixedPayload) => Promise<VoteFixedResult> | VoteFixedResult;
}

  const photoFlow = usePhotoSubmissionFlow({
    uploadFolder: 'fixes',
    onBeforeProcess: () => {
      setErrorMessage('');
      setFailureReport(null);
      setFieldErrors((prev) => ({ ...prev, photo: undefined }));
      setPhotoFailureStage(null);
      setIsInferringGeo(true);
    },
    onPhotoArtifactsCleared: () => {
      fixGeoInferenceRef.current = null;
      setGeoInference(null);
      setFlaggedFixMetaStatus(null);
      setFlaggedFixCoords(undefined);
      setHasUserPinnedFixInPh(false);
      setIsFixPinInPh(true);
      setFixLocationSource(null);
      setFixLocationAccuracyMeters(null);
      setIsInferringGeo(false);
      setPhotoFailureStage(null);
    },
    onRejected: (message, meta) => {
      setIsInferringGeo(false);
      if (meta?.keepPhoto) {
        setPhotoFailureStage(meta.stage);
        reportFailure({
          stage: meta.stage,
          message,
          detail: meta.detail,
          code: meta.code,
        });
        return;
      }
      setPhotoFailureStage(meta?.stage || 'stage1_quality');
      setFieldErrors((prev) => ({ ...prev, photo: message }));
      reportFailure({
        stage: meta?.stage || 'stage1_quality',
        message,
        detail: meta?.detail,
        code: meta?.code,
      });
    },
    onError: (err) => {
      const failure = classifyPhotoPipelineFailure(err);
      setIsInferringGeo(false);
      setPhotoFailureStage(failure.stage);
      reportFailure({
        stage: failure.stage,
        message: failure.message,
        detail: `client pipeline error: ${describeUpstreamError(err)}`,
      });
    },
    onUploadFailed: (info) => {
      setIsInferringGeo(false);
      setPhotoFailureStage('stage2_security');
      reportFailure({
        stage: 'stage2_security',
        message: info.message,
        detail: info.technicalDetail,
      });
    },
    onAnalysisRejected: (result) => {
      setIsInferringGeo(false);
      setPhotoFailureStage('stage3_relevance');
      setFieldErrors((prev) => ({ ...prev, photo: result.error || undefined }));
      reportFailure({
        stage: 'stage3_relevance',
        message: result.error || 'This photo could not be verified.',
        code: result.code,
      });
    },
    onAnalysisUnavailable: (info) => {
      setIsInferringGeo(false);
      setPhotoFailureStage('stage3_ai');
      const message = info.checkLimitMessage || info.errorMessage;
      setFieldErrors((prev) => ({ ...prev, photo: message }));
      reportFailure({
        stage: 'stage3_ai',
        message,
        detail: info.technicalDetail,
      });
    },
    onTerminalBlock: () => {
      setIsInferringGeo(false);
      setFailureReport(null);
      setFieldErrors({});
      setPhotoFailureStage(null);
    },
    onStage2Uploaded: async ({ captureMeta, isCurrent }) => {
      const inferred = await buildFixGeoInferenceFromGps(captureMeta?.gps ?? null);
      if (!isCurrent()) return;
      applyFixGeoInference(inferred);
      setPhotoFailureStage(null);
      setIsInferringGeo(false);
    },
    onAfterAnalysis: async ({ isCurrent }) => {
      const inferred = fixGeoInferenceRef.current;
      const acquisition = resolveLocationAcquisition({
        hasExifGps: Boolean(inferred?.coordinates),
        metadataStatus: inferred?.metadataStatus,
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
    previewUrl,
    isCompressing,
    isPreparingImage,
    isRedacting,
    redactionSetup,
    redactionStatus,
    captureMetaRef,
    compressedArtifactRef,
    captureSourceRef,
    draftR2Ref,
    photoClearanceTokenRef,
    cleanupDraftPhoto,
    handleRetryPhotoUpload,
    handleRetryPhotoCheck,
    handleRetryPhotoRedaction,
    handleFileChange,
    detachDraftAfterSubmit,
    resetPhotoState,
  } = photoFlow;
  const primaryPipeline = photoFlow.primaryPipeline;
  const getFailureDiagnostics = photoFlow.getFailureDiagnostics;
  const abortAnalysisRef = useRef(photoFlow.abortAnalysis);
  useEffect(() => {
    failureDiagnosticsRef.current = photoFlow.getFailureDiagnostics;
    abortAnalysisRef.current = photoFlow.abortAnalysis;
  });


  useEffect(() => {
    return () => {
      abortAnalysisRef.current();
      cleanupDraftPhoto();
    };
  }, [cleanupDraftPhoto]);

  // Warm the lazy EXIF chunk while this modal is open, the same way the report sheet does: stage 0
  // is the only automatic location source, and a cold fetch there delays the first preview pixel.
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

  const resetFixLocationState = () => {
    fixGeoInferenceRef.current = null;
    setGeoInference(null);
    setFlaggedFixMetaStatus(null);
    setFlaggedFixCoords(undefined);
    setHasUserPinnedFixInPh(false);
    setIsFixPinInPh(true);
    setFixLocationSource(null);
    setFixLocationAccuracyMeters(null);
    setIsInferringGeo(false);
    setPhotoFailureStage(null);
  };

  const handleResetAndClose = () => {
    resetPhotoState(Boolean(submissionResult?.submitted));
    resetFixLocationState();
    setIsSubmitting(false);
    setErrorMessage('');
    setFailureReport(null);
    setFieldErrors({});
    setSubmissionResult(null);
    onClose();
  };

  const handleRemovePhoto = () => {
    resetPhotoState(false);
    resetFixLocationState();
    setErrorMessage('');
    setFailureReport(null);
    setFieldErrors((prev) => ({ ...prev, photo: undefined }));
  };

  const handleFixPinChange = (
    loc: GeocodedAddress & { lat: number; lng: number },
    isUserAction: boolean,
    origin?: 'search'
  ) => {
    const pinInPh = isWithinPhilippines(loc.lat, loc.lng) && loc.isInPhilippines !== false;
    setIsFixPinInPh(pinInPh);
    if (isUserAction) {
      setHasUserPinnedFixInPh(pinInPh);
      if (pinInPh && errorMessage) setErrorMessage('');
      if (pinInPh) {
        setFixLocationSource(origin === 'search' ? 'search_pin' : 'manual_pin');
        setFixLocationAccuracyMeters(null);
        const inferred: FixPhotoGeoInference = {
          hasGps: true,
          metadataStatus: flaggedFixMetaStatus || 'missing_metadata',
          coordinates: { lat: loc.lat, lng: loc.lng },
          address: loc,
        };
        fixGeoInferenceRef.current = inferred;
        setGeoInference(inferred);
      }
    }
  };

  const applyDeviceLocationAsFixPin = async (fix: DevicePositionFix) => {
    const inferred = await buildFixGeoInferenceFromGps({ lat: fix.lat, lng: fix.lng });
    applyFixGeoInference(inferred, {
      source: 'device_gps',
      accuracy:
        typeof fix.accuracyMeters === 'number' && Number.isFinite(fix.accuracyMeters)
          ? Math.round(fix.accuracyMeters)
          : null,
    });
  };

  const {
    isLocationPermissionOpen,
    requestDeviceLocationFallback,
    handleLocationPermissionAllow,
    handleLocationPermissionDismiss,
  } = useDeviceLocationFallback({
    onResolved: applyDeviceLocationAsFixPin,
    onExtractingChange: setIsInferringGeo,
  });

  useEffect(() => {
    lateHandlersRef.current = {
      requestDeviceLocationFallback,
      handleLocationPermissionDismiss,
      getCaptureSource: () => photoFlow.captureSourceRef.current,
      hasClearanceToken: () => Boolean(photoFlow.photoClearanceTokenRef.current),
    };
  });

  const requiresExplicitFixPin = Boolean(
    imageDataUrl &&
      !isInferringGeo &&
      (flaggedFixMetaStatus === 'outside_ph' || flaggedFixMetaStatus === 'missing_metadata')
  );


  const executeFixSubmission = async () => {
    setErrorMessage('');
    setFieldErrors({});
    const hasPhoto = Boolean(imageDataUrl);
    const effectiveAlias = sanitizeUsername(lockedUsername) || '';

    setIsSubmitting(true);
    try {
      const latestStatus = await systemStatus.refreshSystemStatus();
      if (!latestStatus.canSubmit) {
        setErrorMessage(
          latestStatus.reason ||
            'Submissions are currently paused while traffic cools down. Public browsing remains online.'
        );
        return;
      }

      let finalPhotoUrl = draftR2Ref.current?.publicUrl || imageDataUrl || undefined;
      let finalPhotoBytes = draftR2Ref.current?.bytes ?? imageBytes;
      if (hasPhoto && imageDataUrl && !draftR2Ref.current?.publicUrl) {
        const uploaded = await uploadCompressedPhotosToStorage({
          folder: 'fixes',
          photos: [
            {
              blob: compressedArtifactRef.current?.blob ?? null,
              dataUrl: imageDataUrl,
              sizeBytes: imageBytes,
            },
          ],
        });
        if (!uploaded.ok) {
          reportFailure({
            stage: 'stage2_security',
            message: uploaded.error,
            detail: uploaded.technicalDetail,
          });
          return;
        }
        finalPhotoUrl = uploaded.urls[0] || imageDataUrl;
        finalPhotoBytes = uploaded.bytes[0] ?? imageBytes;
      }

      const activeDraft = draftR2Ref.current;
      const photoMeta: FixPhotoMeta | undefined = hasPhoto
        ? {
            exifGps: captureMetaRef.current?.gps ?? undefined,
            capturedAt: captureMetaRef.current?.capturedAt ?? undefined,
            exifReadable: captureMetaRef.current?.exifReadable,
            captureSource: captureSourceRef.current,
          }
        : undefined;
      const fixLocation: FixLocationInput | undefined = geoInference?.coordinates
        ? {
            coordinates: geoInference.coordinates,
            source:
              fixLocationSource ??
              (flaggedFixMetaStatus === 'valid_ph' ? 'exif' : 'manual_pin'),
            accuracyMeters: fixLocationAccuracyMeters ?? undefined,
          }
        : undefined;

      const res = await onVoteFixed({
        reportId: report.id,
        hasPhoto,
        photoDataUrl: finalPhotoUrl,
        moderationImageDataUrl: moderationImageDataUrl || undefined,
        imageBytes: hasPhoto ? finalPhotoBytes : undefined,
        r2Key: hasPhoto ? activeDraft?.r2Key : undefined,
        csamProbeToken: hasPhoto ? activeDraft?.csamProbeToken : undefined,
        photoClearanceToken: hasPhoto ? activeDraft?.photoClearanceToken : undefined,
        draftDeleteToken: hasPhoto ? activeDraft?.draftDeleteToken : undefined,
        photoMeta,
        fixLocation,
        contributorAlias: effectiveAlias || undefined,
      });

      if (!res.success) {
        if (res.terminal) {
          detachDraftAfterSubmit();
          photoFlow.clearStagedPhoto();
          resetFixLocationState();
          photoFlow.setTerminalBlockMessage(res.error || TERMINAL_BLOCK_FALLBACK_MESSAGE);
          return;
        }
        if (res.field === 'photo') {
          cleanupDraftPhoto();
          photoFlow.clearStagedPhoto();
          resetFixLocationState();
        }
        const msg = res.error || 'Could not submit fix confirmation. Please try again.';
        if (res.field) setFieldErrors({ [res.field]: msg });
        reportFailure({
          stage: 'server_submit',
          message: msg,
          detail: res.technicalDetail,
          code: res.code,
        });
        return;
      }

      detachDraftAfterSubmit();
      setSubmissionResult({ submitted: true, isLikelyFixed: res.isLikelyFixed });
    } finally {
      setIsSubmitting(false);
    }
  };

  const photoFailure = useMemo<PhotoOverlayFailure | null>(() => {
    if (!photoFailureStage || terminalBlockMessage || !isPhotoFailurePhase(photoCheckPhase)) {
      return null;
    }
    const step = PHOTO_STEP_BY_FAILURE_STAGE[photoFailureStage];
    if (!step) return null;
    return { step, body: errorMessage || undefined };
  }, [photoFailureStage, terminalBlockMessage, photoCheckPhase, errorMessage]);

  const photoAdvisory = useMemo<PhotoOverlayAdvisory | null>(() => {
    if (photoFailure || !imageDataUrl) return null;
    const redactionNotice = describeRedactionStatus(redactionStatus);
    if (redactionNotice) {
      return {
        step: 'redaction',
        message: redactionNotice.message,
        actionLabel: redactionAdvisoryActionLabel(redactionRecord),
      };
    }
    if (!requiresExplicitFixPin || (hasUserPinnedFixInPh && isFixPinInPh)) return null;
    if (flaggedFixMetaStatus === 'outside_ph') {
      return {
        step: 'location',
        message: `Photo metadata is outside the Philippines${
          flaggedFixCoords
            ? ` (${formatCoordPair(flaggedFixCoords.lat, flaggedFixCoords.lng)})`
            : ''
        }. Please choose another or enter the fix location manually on the map below.`,
      };
    }
    return { step: 'location', message: PHOTO_STEP_COPY.location.error };
  }, [
    photoFailure,
    imageDataUrl,
    redactionStatus,
    redactionRecord,
    requiresExplicitFixPin,
    hasUserPinnedFixInPh,
    isFixPinInPh,
    flaggedFixMetaStatus,
    flaggedFixCoords,
  ]);


  const photoAdvisoryReport = useMemo<FailureFacts | null>(() => {
    if (!photoAdvisory || photoAdvisory.step !== 'redaction' || terminalBlockMessage) return null;
    if (!redactionRecord) return null;
    return createFailureFacts({
      surface: 'fix_proof',
      stage: 'stage1_redaction',
      stageLabel: VALIDATION_STAGE_LABELS.stage1_redaction,
      step: 'redaction',
      detail: describeRedactionFacts(redactionRecord, getRedactionSetupFailure()),
      diagnostics: getFailureDiagnostics(),
      continued: true,
      runtime: getRedactionRuntimeFacts(),
    });
  }, [photoAdvisory, terminalBlockMessage, redactionRecord, getFailureDiagnostics]);

  const photoOverlay = useMemo(
    () =>
      resolvePhotoOverlay({
        phase: photoCheckPhase,
        setupPercent:
          redactionSetup.phase === 'downloading' ? redactionSetup.percent : null,
        activeStep: ownedStep ?? primaryPipeline.pipelineStep,
        failure: photoFailure,
        advisory: photoAdvisory,
      }),
    [
      photoCheckPhase,
      redactionSetup,
      primaryPipeline.pipelineStep,
      ownedStep,
      photoFailure,
      photoAdvisory,
    ]
  );

  const photoFailureReport = useMemo(
    () =>
      failureReport &&
      !terminalBlockMessage &&
      isPhotoFailurePhase(photoCheckPhase) &&
      PHOTO_STEP_BY_FAILURE_STAGE[failureReport.stage]
        ? failureReport
        : null,
    [failureReport, terminalBlockMessage, photoCheckPhase]
  );

  const photoReferenceReport = useMemo(
    () => photoFailureReport ?? photoAdvisoryReport,
    [photoFailureReport, photoAdvisoryReport]
  );

  const bannerFailureReport = useMemo(
    () => (failureReport && !photoFailureReport ? failureReport : null),
    [failureReport, photoFailureReport]
  );

  const handleRetryPhotoStep = () => {
    if (!photoOverlay || photoOverlay.kind === 'busy') return;
    if (photoOverlay.action?.kind !== 'retry') return;
    if (photoOverlay.step === 'upload') {
      void handleRetryPhotoUpload();
      return;
    }
    if (photoOverlay.step === 'analysis') {
      void handleRetryPhotoCheck();
      return;
    }
    if (photoOverlay.step === 'redaction') {
      void handleRetryPhotoRedaction();
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (terminalBlockMessage) return;
    setErrorMessage('');
    setFieldErrors({});

    if (!systemStatus.canSubmit) {
      setErrorMessage(
        systemStatus.reason ||
          'Submissions are currently paused while traffic cools down. Public browsing remains online.'
      );
      return;
    }

    if (requiresExplicitFixPin && (!hasUserPinnedFixInPh || !isFixPinInPh)) {
      setErrorMessage(
        flaggedFixMetaStatus === 'outside_ph'
          ? 'This photo’s metadata is outside the Philippines. Pin the fix location inside the Philippines below to confirm it is legitimate.'
          : 'This photo has no location metadata. Tap or drag the map pin inside the Philippines below to confirm the fix location.'
      );
      return;
    }

    if (isTurnstileMissingInProd) {
      setErrorMessage(
        'Human verification is not configured on this deployment. Submissions are temporarily disabled.'
      );
      return;
    }

    if (isClientTurnstileEnabled && !getVerifySessionToken()) {
      setErrorMessage('Please complete the human verification check before submitting.');
      return;
    }

    await executeFixSubmission();
  };

  return {
    systemStatus,
    photoDataUrl: imageDataUrl || null,
    imageSizeKb,
    isInferringGeo,
    isCompressing,
    isRedacting,
    redactionSetup,
    redactionStatus,
    isSubmitting,
    errorMessage,
    setErrorMessage,
    photoFailureReport,
    photoReferenceReport,
    bannerFailureReport,
    fieldErrors,
    setFieldErrors,
    terminalBlockMessage,
    flaggedFixMetaStatus,
    flaggedFixCoords,
    hasUserPinnedFixInPh,
    isFixPinInPh,
    requiresExplicitFixPin,
    submissionResult,
    reportAnchorCoords,
    previewUrl: previewUrl || imageDataUrl,
    isPreparingImage,
    isLocationPermissionOpen,
    handleLocationPermissionAllow,
    handleLocationPermissionDismiss,
    photoCheckPhase,
    photoOverlay,
    handleRetryPhotoStep,
    handleRetryPhotoUpload,
    handleRetryPhotoRedaction,
    handleResetAndClose,
    handleFileChange,
    handleRemovePhoto,
    handleFixPinChange,
    executeFixSubmission,
    handleSubmit,
  };
}

