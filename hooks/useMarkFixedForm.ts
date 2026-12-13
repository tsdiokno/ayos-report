'use client';

import React, { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import { UrbanReport } from '@/lib/types';
import {
  assessFixSubjectMatch,
  buildFixGeoInferenceFromGps,
  FixPhotoGeoInference,
} from '@/lib/fixVerification';
import { useDeviceIdentity } from '@/lib/useDeviceIdentity';
import { sanitizeUsername } from '@/lib/security';
import { moderateText } from '@/lib/moderation/text';
import type { ModerationErrorCode, ModerationField } from '@/lib/moderation/types';
import { formatCoordPair, isWithinPhilippines } from '@/lib/phBounds';
import { GeocodedAddress, getCoordinatesForReport, PhotoMetadataStatus } from '@/lib/photoMetadata';
import type { PhotoCaptureSource } from '@/lib/photoLocationData';
import { resolveLocationAcquisition } from '@/lib/photoLocationSource';
import { isMobileCaptureDevice } from '@/lib/installPlatform';
import { isClientTurnstileEnabled, isTurnstileMissingInProd } from '@/components/TurnstileWidget';
import {
  PHOTO_UPLOAD_FAILED_MESSAGE,
  TERMINAL_BLOCK_FALLBACK_MESSAGE,
} from '@/lib/constants';
import {
  classifyPhotoPipelineFailure,
  takeFileInputSelection,
  VALIDATION_STAGE_LABELS,
  type ValidationGateStage,
} from '@/lib/uploadFormHelpers';
import { getRedactionRuntimeFacts, getRedactionSetupFailure } from '@/lib/photoRedaction';
import {
  describeRedactionFacts,
  describeRedactionStatus,
  redactionAdvisoryActionLabel,
} from '@/lib/photoRedaction/notices';
import { createFailureFacts, type FailureFacts } from '@/lib/failureManifest';
import {
  PHOTO_STEP_BY_FAILURE_STAGE,
  PHOTO_STEP_COPY,
  isPhotoFailurePhase,
  resolvePhotoOverlay,
  type PhotoCheckPhase,
  type PhotoOverlayAdvisory,
  type PhotoOverlayFailure,
  type PhotoPipelineStep,
} from '@/lib/photoCheckPhase';
import type { CompressionResult } from '@/lib/imageCompressor';
import type { PhotoCaptureMeta } from '@/lib/photoCaptureMeta';
import {
  deleteUnsubmittedDraftPhoto,
  DraftR2UploadMeta,
  uploadCompressedPhotosToStorage,
  uploadDraftPhotoAndProbe451,
} from '@/lib/r2ClientUpload';
import { describeUpstreamError } from '@/lib/upstreamRetry';
import { getVerifySessionToken } from '@/lib/verifySession';
import {
  usePhotoUploadPipeline,
  type PhotoPipelineCallbacks,
  type PhotoRejectionMeta,
} from './usePhotoUploadPipeline';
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
  notes?: string;
  contributorAlias?: string;
}

export interface VoteFixedResult {
  success: boolean;
  isLikelyFixed: boolean;
  newScore: number;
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
  /**
   * Picker-first entry (`lib/photoPicker.ts`): a proof photo chosen before this sheet mounted.
   * Staged once through the normal waterfall, only after human verification is ready (the
   * caller passes `null` until then, because Stage 2 is verify-gated).
   */
  initialPhotoFile?: File | null;
}

export function useMarkFixedForm({
  report,
  onClose,
  onVoteFixed,
  initialPhotoFile = null,
}: UseMarkFixedFormOptions) {
  const { username: lockedUsername } = useDeviceIdentity();
  const systemStatus = useSystemStatus();

  const [photoDataUrl, setPhotoDataUrl] = useState<string | null>(null);
  const [photoBlob, setPhotoBlob] = useState<Blob | null>(null);
  const [photoBytes, setPhotoBytes] = useState<number>(0);
  const [moderationImageDataUrl, setModerationImageDataUrl] = useState<string | null>(null);
  const [geoInference, setGeoInference] = useState<FixPhotoGeoInference | null>(null);
  const [isInferringGeo, setIsInferringGeo] = useState(false);
  /** Verification phase for the fix proof photo (no AI stage: ends after Stage 2). */
  const [photoCheckPhase, setPhotoCheckPhase] = useState<PhotoCheckPhase>('idle');
  /** Failure stage of the last photo step, so the overlay shows that step's copy + remedy. */
  const [photoFailureStage, setPhotoFailureStage] = useState<ValidationGateStage | null>(null);
  /**
   * Step owned by this hook rather than by `usePhotoUploadPipeline` (Stage 2 storage, then the
   * EXIF/geo read). The two never overlap, so exactly one source names the current wait.
   */
  const [ownedStep, setOwnedStep] = useState<PhotoPipelineStep | null>(null);
  /** Compressed proof + capture metadata kept so a failed R2 upload can be retried. */
  const fixArtifactRef = useRef<{
    compressed: CompressionResult;
    captureMeta: PhotoCaptureMeta;
  } | null>(null);
  const [notes, setNotes] = useState('');
  /** Last picked proof photo, so a skipped blur can be retried without re-picking. */
  const lastSelectionRef = useRef<{ file: File; captureSource: PhotoCaptureSource } | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  /** Copyable support facts for the current failure; `null` when there is no diagnostic. */
  const [failureReport, setFailureReport] = useState<FailureFacts | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<ModerationField, string>>>({});
  const [terminalBlockMessage, setTerminalBlockMessage] = useState('');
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

  const photoPipeline = usePhotoUploadPipeline();
  /** Stable function identity, so the failure reporter below does not re-create per render. */
  const { getFailureDiagnostics } = photoPipeline;

  const draftR2Ref = useRef<DraftR2UploadMeta | null>(null);
  /** Which input produced the proof: a live "Take Photo" or a gallery pick. */
  const captureSourceRef = useRef<PhotoCaptureSource>('upload');
  const reportAnchorCoords = useMemo(() => getCoordinatesForReport(report), [report]);

  const cleanupDraftPhoto = useCallback(() => {
    const activeDraft = draftR2Ref.current;
    draftR2Ref.current = null;
    if (activeDraft) {
      void deleteUnsubmittedDraftPhoto({
        r2Key: activeDraft.r2Key,
        draftDeleteToken: activeDraft.draftDeleteToken,
      });
    }
  }, []);

  useEffect(() => {
    return () => {
      cleanupDraftPhoto();
    };
  }, [cleanupDraftPhoto]);

  /**
   * Records a failure together with the facts a copied support report needs. One call site per
   * failure keeps the citizen-facing message and the reference row describing the same thing, and
   * the visible step is derived from the stage so neither can drift.
   */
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
          // A blocked blur is the one failure whose report needs the engine (`warmup:`/`session:`
          // separate a runtime that cannot run the model from a bad tensor on this photo).
          runtime: params.stage === 'stage1_redaction' ? getRedactionRuntimeFacts() : undefined,
          diagnostics: getFailureDiagnostics(),
        })
      );
    },
    [getFailureDiagnostics]
  );

  const handleResetAndClose = () => {
    photoPipeline.invalidatePendingPhoto();
    if (!submissionResult?.submitted) {
      cleanupDraftPhoto();
    } else {
      draftR2Ref.current = null;
    }
    setPhotoDataUrl(null);
    setPhotoBlob(null);
    setPhotoBytes(0);
    setModerationImageDataUrl(null);
    setGeoInference(null);
    setIsInferringGeo(false);
    setPhotoCheckPhase('idle');
    setOwnedStep(null);
    setPhotoFailureStage(null);
    fixArtifactRef.current = null;
    setNotes('');
    setIsSubmitting(false);
    setErrorMessage('');
    setFailureReport(null);
    setFieldErrors({});
    setTerminalBlockMessage('');
    setFlaggedFixMetaStatus(null);
    setFlaggedFixCoords(undefined);
    setHasUserPinnedFixInPh(false);
    setIsFixPinInPh(true);
    setSubmissionResult(null);
    onClose();
  };

  const assessment = useMemo(
    () =>
      assessFixSubjectMatch({
        report,
        hasPhoto: Boolean(photoDataUrl),
        geoInference,
        notes,
      }),
    [report, photoDataUrl, geoInference, notes]
  );

  /**
   * Stage 2 (R2 upload + optional 451 probe) for a fix proof, followed by geo inference.
   * R2 is the end storage, so a storage failure keeps the proof and offers a retry.
   */
  const runFixStage2 = async (params: {
    compressed: CompressionResult;
    captureMeta: PhotoCaptureMeta;
    isCurrent: () => boolean;
  }) => {
    const { compressed, captureMeta, isCurrent } = params;
    setIsInferringGeo(true);
    setOwnedStep('upload');
    setPhotoFailureStage(null);
    try {
      const stage2 = await uploadDraftPhotoAndProbe451({
        folder: 'fixes',
        blob: compressed.blob,
        sizeBytes: compressed.compressedSizeBytes,
      });

      if (!isCurrent()) {
        if (stage2.ok && stage2.draft) {
          void deleteUnsubmittedDraftPhoto({
            r2Key: stage2.draft.r2Key,
            draftDeleteToken: stage2.draft.draftDeleteToken,
          });
        }
        return;
      }

      if (!stage2.ok) {
        draftR2Ref.current = null;
        if (stage2.terminal) {
          fixArtifactRef.current = null;
          setPhotoCheckPhase('rejected');
          setPhotoDataUrl(null);
          setPhotoBlob(null);
          setPhotoBytes(0);
          setModerationImageDataUrl(null);
          setGeoInference(null);
          setFlaggedFixMetaStatus(null);
          setFlaggedFixCoords(undefined);
          setTerminalBlockMessage(stage2.error || TERMINAL_BLOCK_FALLBACK_MESSAGE);
          return;
        }
        setPhotoCheckPhase('upload_failed');
        setPhotoFailureStage('stage2_security');
        reportFailure({
          stage: 'stage2_security',
          message: PHOTO_UPLOAD_FAILED_MESSAGE,
          detail: stage2.technicalDetail || stage2.error,
        });
        return;
      }

      draftR2Ref.current = stage2.draft ?? null;

      setOwnedStep('location');
      // Stage-0 EXIF GPS: no re-read of the original file after compression.
      const inferred = await buildFixGeoInferenceFromGps(captureMeta.gps);
      if (!isCurrent()) return;
      setPhotoCheckPhase('ready');
      setGeoInference(inferred);
      setFlaggedFixMetaStatus(inferred.metadataStatus);
      setFlaggedFixCoords(inferred.coordinates);
      const needsPin =
        inferred.metadataStatus === 'outside_ph' ||
        inferred.metadataStatus === 'missing_metadata';
      setHasUserPinnedFixInPh(!needsPin);
      setIsFixPinInPh(true);

      // Location cascade: EXIF was applied above; a live capture on a phone asks for the
      // device fix; everything else keeps the manual pin.
      const acquisition = resolveLocationAcquisition({
        hasExifGps: Boolean(inferred.coordinates),
        metadataStatus: inferred.metadataStatus,
        captureSource: captureSourceRef.current,
        isMobileCameraDevice: isMobileCaptureDevice(),
      });
      if (acquisition === 'device_consent') {
        await requestDeviceLocationFallback(isCurrent);
      }
    } finally {
      if (isCurrent()) {
        setIsInferringGeo(false);
        setOwnedStep(null);
      }
    }
  };

  /** Re-runs Stage 2 for the already-compressed fix proof (no re-pick, no re-compress). */
  const handleRetryPhotoUpload = async () => {
    const artifact = fixArtifactRef.current;
    if (!artifact) return;
    setErrorMessage('');
    setFailureReport(null);
    setFieldErrors((prev) => ({ ...prev, photo: undefined }));
    setPhotoCheckPhase('verifying');
    await runFixStage2({
      compressed: artifact.compressed,
      captureMeta: artifact.captureMeta,
      isCurrent: () => fixArtifactRef.current === artifact,
    });
  };

  /**
   * Callbacks shared by every pass through the proof waterfall (first run, retry, manual blur).
   */
  const fixPipelineCallbacks = (): PhotoPipelineCallbacks => ({
    onBeforeProcess: () => {
      cleanupDraftPhoto();
      setErrorMessage('');
      setFailureReport(null);
      setFieldErrors((prev) => ({ ...prev, photo: undefined }));
      setIsInferringGeo(true);
      setPhotoCheckPhase('verifying');
      // The pipeline owns every stage it runs; clear this hook's stage and last failure.
      setOwnedStep(null);
      setPhotoFailureStage(null);
    },
    onRejected: (message: string, meta?: PhotoRejectionMeta) => {
      cleanupDraftPhoto();
      setIsInferringGeo(false);
      if (meta?.keepPhoto) {
        // Retryable (a warm-setup blur failure, or a `require`-policy block): keep the proof so
        // the citizen can retry the step instead of re-picking the file.
        setPhotoCheckPhase('redaction_blocked');
        setPhotoFailureStage(meta.stage);
        // Same facts the halting error would carry on the report surface: the pipeline's
        // allow-listed verdict/counts/error class, so the copyable row exists here too.
        reportFailure({
          stage: meta.stage,
          message,
          detail: meta.detail,
          code: meta.code,
        });
        return;
      }
      fixArtifactRef.current = null;
      setPhotoCheckPhase('rejected');
      setPhotoFailureStage(meta?.stage || 'stage1_quality');
      setPhotoDataUrl(null);
      setPhotoBlob(null);
      setPhotoBytes(0);
      setModerationImageDataUrl(null);
      setGeoInference(null);
      setFlaggedFixMetaStatus(null);
      setFlaggedFixCoords(undefined);
      setFieldErrors((prev) => ({ ...prev, photo: message }));
      reportFailure({
        stage: meta?.stage || 'stage1_quality',
        message,
        detail: meta?.detail,
        code: meta?.code,
      });
    },
    onCompressed: async (compressed, _selectionId, isCurrent, captureMeta) => {
      fixArtifactRef.current = { compressed, captureMeta };
      setPhotoDataUrl(compressed.dataUrl);
      setPhotoBlob(compressed.blob);
      setPhotoBytes(compressed.compressedSizeBytes);
      setModerationImageDataUrl(compressed.moderationDataUrl);
      await runFixStage2({ compressed, captureMeta, isCurrent });
    },
    onError: (err) => {
      console.error('Image processing failed:', err);
      // An encode/budget failure is the optimization step; anything else is the read step.
      const failure = classifyPhotoPipelineFailure(err);
      fixArtifactRef.current = null;
      setPhotoCheckPhase('rejected');
      setPhotoFailureStage(failure.stage);
      reportFailure({
        stage: failure.stage,
        message: failure.message,
        detail: `client pipeline error: ${describeUpstreamError(err)}`,
      });
      setIsInferringGeo(false);
    },
  });

  /**
   * Retries the setup/blur by re-running the waterfall on the retained proof photo.
   */
  const runFixPipeline = async (file: File, captureSource: PhotoCaptureSource) => {
    captureSourceRef.current = captureSource;
    lastSelectionRef.current = { file, captureSource };
    await photoPipeline.processSelectedPhoto(file, fixPipelineCallbacks());
  };

  const handleFileChange = async (
    e: React.ChangeEvent<HTMLInputElement>,
    captureSource: PhotoCaptureSource = 'upload'
  ) => {
    const file = takeFileInputSelection(e.target);
    if (!file) return;
    lastSelectionRef.current = { file, captureSource };
    await runFixPipeline(file, captureSource);
  };

  // Picker-first entry (`lib/photoPicker.ts`): the proof photo was chosen before the sheet
  // mounted. Same fresh-selection waterfall, once; the caller resets the prop on close.
  const runFixPipelineRef = useRef(runFixPipeline);
  useEffect(() => {
    runFixPipelineRef.current = runFixPipeline;
  });
  const consumedInitialPhotoRef = useRef<File | null>(null);
  useEffect(() => {
    if (!initialPhotoFile || consumedInitialPhotoRef.current === initialPhotoFile) return;
    consumedInitialPhotoRef.current = initialPhotoFile;
    void runFixPipelineRef.current(initialPhotoFile, 'upload');
  }, [initialPhotoFile]);

  /** Re-runs the pipeline on the retained proof photo after a skipped blur. */
  const handleRetryPhotoRedaction = async () => {
    const last = lastSelectionRef.current;
    if (!last) return;
    setPhotoCheckPhase('verifying');
    // The pipeline owns every stage it re-runs; clear this hook's stage so it cannot override.
    setOwnedStep(null);
    // Same photo, not a new selection: `retryPhotoStages` keeps the form reset (notes, category,
    // AI suggestions) out of a retry the citizen did not ask to start over.
    await photoPipeline.retryPhotoStages(last.file, fixPipelineCallbacks());
  };

  const handleRemovePhoto = () => {
    photoPipeline.invalidatePendingPhoto();
    cleanupDraftPhoto();
    fixArtifactRef.current = null;
    setPhotoDataUrl(null);
    setPhotoBlob(null);
    setPhotoBytes(0);
    setModerationImageDataUrl(null);
    setGeoInference(null);
    setIsInferringGeo(false);
    setPhotoCheckPhase('idle');
    setOwnedStep(null);
    setPhotoFailureStage(null);
    setFlaggedFixMetaStatus(null);
    setFlaggedFixCoords(undefined);
    setHasUserPinnedFixInPh(false);
    setIsFixPinInPh(true);
    setFieldErrors((prev) => ({ ...prev, photo: undefined }));
  };

  const handleFixPinChange = (
    loc: GeocodedAddress & { lat: number; lng: number },
    isUserAction: boolean
  ) => {
    const pinInPh = isWithinPhilippines(loc.lat, loc.lng) && loc.isInPhilippines !== false;
    setIsFixPinInPh(pinInPh);
    if (isUserAction) {
      setHasUserPinnedFixInPh(pinInPh);
      if (pinInPh && errorMessage) setErrorMessage('');
    }
    if (isUserAction && pinInPh) {
      setGeoInference({
        hasGps: true,
        metadataStatus: flaggedFixMetaStatus || 'missing_metadata',
        coordinates: { lat: loc.lat, lng: loc.lng },
        address: loc,
      });
    }
  };

  /**
   * Applies a device GPS fix as the fix-proof location (step 2 of the location cascade in
   * `lib/photoLocationSource.ts`). Reuses the EXIF inference so the likelihood assessment
   * always sees the same shape.
   */
  const applyDeviceLocationAsFixPin = async (coords: { lat: number; lng: number }) => {
    const inferred = await buildFixGeoInferenceFromGps(coords);
    setGeoInference(inferred);
    setFlaggedFixMetaStatus(inferred.metadataStatus);
    setFlaggedFixCoords(inferred.coordinates);
    const needsPin = inferred.metadataStatus !== 'valid_ph';
    setHasUserPinnedFixInPh(!needsPin);
    setIsFixPinInPh(!needsPin);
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

  const executeFixSubmission = async () => {
    setErrorMessage('');
    setFieldErrors({});
    const hasPhoto = Boolean(photoDataUrl);
    // The device handle names the proof; there is nothing to ask the citizen.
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

      let finalPhotoUrl = draftR2Ref.current?.publicUrl || photoDataUrl || undefined;
      let finalPhotoBytes = draftR2Ref.current?.bytes ?? photoBytes;
      if (hasPhoto && photoDataUrl && !draftR2Ref.current?.publicUrl) {
        const uploaded = await uploadCompressedPhotosToStorage({
          folder: 'fixes',
          photos: [{ blob: photoBlob, dataUrl: photoDataUrl, sizeBytes: photoBytes }],
        });
        if (!uploaded.ok) {
          reportFailure({
            stage: 'stage2_security',
            message: uploaded.error,
            detail: uploaded.technicalDetail,
          });
          return;
        }
        finalPhotoUrl = uploaded.urls[0] || photoDataUrl;
        finalPhotoBytes = uploaded.bytes[0] ?? photoBytes;
      }

      const activeDraft = draftR2Ref.current;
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
        notes: notes.trim() || undefined,
        contributorAlias: effectiveAlias || undefined,
      });

      if (!res.success) {
        if (res.terminal) {
          draftR2Ref.current = null;
          setPhotoDataUrl(null);
          setPhotoBlob(null);
          setPhotoBytes(0);
          setModerationImageDataUrl(null);
          setTerminalBlockMessage(res.error || TERMINAL_BLOCK_FALLBACK_MESSAGE);
          return;
        }
        if (res.field === 'photo') {
          cleanupDraftPhoto();
          setPhotoDataUrl(null);
          setPhotoBlob(null);
          setPhotoBytes(0);
          setModerationImageDataUrl(null);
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

      draftR2Ref.current = null;
      setSubmissionResult({ submitted: true, isLikelyFixed: res.isLikelyFixed });
    } finally {
      setIsSubmitting(false);
    }
  };

  const requiresExplicitFixPin = Boolean(
    photoDataUrl &&
      !isInferringGeo &&
      (flaggedFixMetaStatus === 'outside_ph' || flaggedFixMetaStatus === 'missing_metadata')
  );

  /**
   * The failed step the preview reports. A terminal block owns the whole modal body
   * (`TerminalBlockCard`, Close only) and submission-time failures are form-level copy, so only
   * a real photo-stage failure reaches the overlay.
   */
  const photoFailure = useMemo<PhotoOverlayFailure | null>(() => {
    if (!photoFailureStage || terminalBlockMessage || !isPhotoFailurePhase(photoCheckPhase)) {
      return null;
    }
    const step = PHOTO_STEP_BY_FAILURE_STAGE[photoFailureStage];
    if (!step) return null;
    return {
      step,
      body: errorMessage || undefined,
    };
  }, [photoFailureStage, terminalBlockMessage, photoCheckPhase, errorMessage]);

  /**
   * A blur this client cannot run at all, or an unconfirmed pin, is a strip, never a scrim: the
   * proof stays visible. A blur that failed on a warm setup is a step error instead (the pipeline
   * halts before Stage 2/3), so only causes a retry cannot fix are advised here.
   */
  const photoAdvisory = useMemo<PhotoOverlayAdvisory | null>(() => {
    if (photoFailure || !photoDataUrl) return null;
    const redactionNotice = describeRedactionStatus(photoPipeline.redactionStatus);
    if (redactionNotice) {
      return {
        step: 'redaction',
        message: redactionNotice.message,
        // A failure that survived its own rebuild-and-retry has nothing left to retry, and
        // `decideRedactionGate` already treats it as final.
        actionLabel: redactionAdvisoryActionLabel(photoPipeline.redactionRecord),
      };
    }
    if (!requiresExplicitFixPin || (hasUserPinnedFixInPh && isFixPinInPh)) {
      return null;
    }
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
    photoPipeline.redactionStatus,
    photoPipeline.redactionRecord,
    photoDataUrl,
    requiresExplicitFixPin,
    hasUserPinnedFixInPh,
    isFixPinInPh,
    flaggedFixMetaStatus,
    flaggedFixCoords,
  ]);

  /**
   * Degraded-but-continuing: the blur was skipped rather than failing, so the proof continues and
   * the citizen sees a strip. That strip is still a failed step, and without a reference row a
   * report about a blur that never runs carries no facts in it.
   */
  const photoAdvisoryReport = useMemo<FailureFacts | null>(() => {
    if (!photoAdvisory || photoAdvisory.step !== 'redaction' || terminalBlockMessage) return null;
    const record = photoPipeline.redactionRecord;
    if (!record) return null;
    return createFailureFacts({
      surface: 'fix_proof',
      stage: 'stage1_redaction',
      stageLabel: VALIDATION_STAGE_LABELS.stage1_redaction,
      step: 'redaction',
      detail: describeRedactionFacts(record, getRedactionSetupFailure()),
      diagnostics: getFailureDiagnostics(),
      // The proof continued (best_effort policy): the copied report must say so, or a degraded
      // photo reads as a blocked upload.
      continued: true,
      runtime: getRedactionRuntimeFacts(),
    });
  }, [photoAdvisory, terminalBlockMessage, photoPipeline.redactionRecord, getFailureDiagnostics]);

  /** The one state the preview renders; copy and precedence live in `lib/photoCheckPhase.ts`. */
  const photoOverlay = useMemo(
    () =>
      resolvePhotoOverlay({
        phase: photoCheckPhase,
        setupPercent:
          photoPipeline.redactionSetup.phase === 'downloading'
            ? photoPipeline.redactionSetup.percent
            : null,
        // Pipeline stages and this hook's stages never overlap, so `??` is one owner per wait.
        activeStep: ownedStep ?? photoPipeline.pipelineStep,
        failure: photoFailure,
        advisory: photoAdvisory,
      }),
    [
      photoCheckPhase,
      photoPipeline.redactionSetup,
      photoPipeline.pipelineStep,
      ownedStep,
      photoFailure,
      photoAdvisory,
    ]
  );

  /** A failed photo step: the reference row belongs under the preview, never inside the scrim. */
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

  /** One reference row per preview: a failed step outranks a skipped one. */
  const photoReferenceReport = useMemo(
    () => photoFailureReport ?? photoAdvisoryReport,
    [photoFailureReport, photoAdvisoryReport]
  );

  /** Anything else (storage, submit, capacity): the row belongs under the message banner. */
  const bannerFailureReport = useMemo(
    () => (failureReport && !photoFailureReport ? failureReport : null),
    [failureReport, photoFailureReport]
  );

  /** Re-runs the failed step on the retained proof (non-retryable steps re-pick instead). */
  const handleRetryPhotoStep = () => {
    if (!photoOverlay || photoOverlay.kind === 'busy') return;
    if (photoOverlay.action?.kind !== 'retry') return;
    if (photoOverlay.step === 'upload') {
      void handleRetryPhotoUpload();
      return;
    }
    void handleRetryPhotoRedaction();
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

    if (notes.trim()) {
      const notesCheck = moderateText({ field: 'comment', value: notes });
      if (!notesCheck.ok) {
        setFieldErrors({ comment: notesCheck.message });
        setErrorMessage(notesCheck.message);
        return;
      }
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
    photoDataUrl,
    isInferringGeo,
    notes,
    setNotes,
    isCompressing: photoPipeline.isCompressing,
    isRedacting: photoPipeline.isRedacting,
    /** Forced setup progress for the blur (copy + live byte percentage). */
    redactionSetup: photoPipeline.redactionSetup,
    redactionStatus: photoPipeline.redactionStatus,
    isSubmitting,
    errorMessage,
    setErrorMessage,
    /** Copyable support facts; the modal places each one under its own surface. */
    photoFailureReport,
    /** The same row for a skipped (not failed) blur, so a degrade is reportable too. */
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
    assessment,
    /** Local preview (object URL → compressed frame) so the proof mounts immediately. */
    previewUrl: photoPipeline.previewUrl || photoDataUrl,
    isPreparingImage: photoPipeline.isPreparingImage,
    isLocationPermissionOpen,
    handleLocationPermissionAllow,
    handleLocationPermissionDismiss,
    photoCheckPhase,
    /** The single state the photo preview renders (copy + precedence in lib/photoCheckPhase). */
    photoOverlay,
    handleRetryPhotoStep,
    handleRetryPhotoUpload,
    handleRetryPhotoRedaction,
    showLikelihoodCard: Boolean(photoDataUrl) || notes.trim().length > 0 || isInferringGeo,
    handleResetAndClose,
    handleFileChange,
    handleRemovePhoto,
    handleFixPinChange,
    executeFixSubmission,
    handleSubmit,
  };
}
