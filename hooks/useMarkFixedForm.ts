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
import { isWithinPhilippines } from '@/lib/phBounds';
import { GeocodedAddress, getCoordinatesForReport, PhotoMetadataStatus } from '@/lib/photoMetadata';
import type { PhotoCaptureSource } from '@/lib/photoLocationData';
import { resolveLocationAcquisition } from '@/lib/photoLocationSource';
import { isMobileCaptureDevice } from '@/lib/installPlatform';
import { isClientTurnstileEnabled, isTurnstileMissingInProd } from '@/components/TurnstileWidget';
import {
  PHOTO_UPLOAD_FAILED_MESSAGE,
  TERMINAL_BLOCK_FALLBACK_MESSAGE,
} from '@/lib/constants';
import { describePhotoPipelineFailure, takeFileInputSelection } from '@/lib/uploadFormHelpers';
import type { PhotoCheckPhase } from '@/lib/photoCheckPhase';
import type { NormalizedBox } from '@/lib/photoRedaction';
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
import { useManualRedaction } from './useManualRedaction';
import { useDeviceLocationFallback } from './useDeviceLocationFallback';
import { useSystemStatus } from './useSystemStatus';

export interface VoteFixedPayload {
  reportId: string;
  hasPhoto: boolean;
  photoDataUrl?: string;
  moderationImageDataUrl?: string;
  imageBytes?: number;
  clientClipChecked?: boolean;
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
}

export function useMarkFixedForm({ report, onClose, onVoteFixed }: UseMarkFixedFormOptions) {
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
  /** CLIP result carried with the frame so submit never reads stale hook state. */
  const clipCheckedRef = useRef(false);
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
  const [errorTechnicalDetail, setErrorTechnicalDetail] = useState('');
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
    clipCheckedRef.current = false;
    fixArtifactRef.current = null;
    setNotes('');
    setIsSubmitting(false);
    setErrorMessage('');
    setErrorTechnicalDetail('');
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
        setErrorMessage(PHOTO_UPLOAD_FAILED_MESSAGE);
        setErrorTechnicalDetail(stage2.technicalDetail || stage2.error || '');
        return;
      }

      draftR2Ref.current = stage2.draft ?? null;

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
      }
    }
  };

  /** Re-runs Stage 2 for the already-compressed fix proof (no re-pick, no re-compress). */
  const handleRetryPhotoUpload = async () => {
    const artifact = fixArtifactRef.current;
    if (!artifact) return;
    setErrorMessage('');
    setErrorTechnicalDetail('');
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
      setErrorTechnicalDetail('');
      setFieldErrors((prev) => ({ ...prev, photo: undefined }));
      setIsInferringGeo(true);
      setPhotoCheckPhase('verifying');
      clipCheckedRef.current = false;
    },
    onRejected: (message: string, meta?: PhotoRejectionMeta) => {
      cleanupDraftPhoto();
      setIsInferringGeo(false);
      if (meta?.keepPhoto) {
        // Retryable (`require` policy only): keep the proof so the citizen can retry or draw
        // their own boxes instead of re-picking the file.
        setPhotoCheckPhase('redaction_blocked');
        setErrorMessage(message);
        return;
      }
      fixArtifactRef.current = null;
      setPhotoCheckPhase('rejected');
      setPhotoDataUrl(null);
      setPhotoBlob(null);
      setPhotoBytes(0);
      setModerationImageDataUrl(null);
      setGeoInference(null);
      setFlaggedFixMetaStatus(null);
      setFlaggedFixCoords(undefined);
      setFieldErrors((prev) => ({ ...prev, photo: message }));
      setErrorMessage(message);
    },
    onCompressed: async (compressed, _selectionId, isCurrent, clipChecked, captureMeta) => {
      clipCheckedRef.current = clipChecked;
      fixArtifactRef.current = { compressed, captureMeta };
      setPhotoDataUrl(compressed.dataUrl);
      setPhotoBlob(compressed.blob);
      setPhotoBytes(compressed.compressedSizeBytes);
      setModerationImageDataUrl(compressed.moderationDataUrl);
      await runFixStage2({ compressed, captureMeta, isCurrent });
    },
    onError: (err) => {
      console.error('Image processing failed:', err);
      fixArtifactRef.current = null;
      setPhotoCheckPhase('rejected');
      setErrorMessage(describePhotoPipelineFailure(err));
      setErrorTechnicalDetail(`client pipeline error: ${describeUpstreamError(err)}`);
      setIsInferringGeo(false);
    },
  });

  /**
   * "Blur it myself" for a fix proof: the same waterfall with the citizen's boxes added.
   */
  const manualRedaction = useManualRedaction(async (boxes) => {
    const last = lastSelectionRef.current;
    if (!last) return;
    setPhotoCheckPhase('verifying');
    await photoPipeline.reapplyRedaction(last.file, boxes, fixPipelineCallbacks());
  });

  /**
   * Runs the client-side proof pipeline for one selection. Extracted from the file input
   * handler so a skipped blur can be retried on the retained file.
   */
  const runFixPipeline = async (
    file: File,
    captureSource: PhotoCaptureSource,
    extraBoxes: readonly NormalizedBox[] = manualRedaction.boxes
  ) => {
    captureSourceRef.current = captureSource;
    lastSelectionRef.current = { file, captureSource };
    await photoPipeline.processSelectedPhoto(file, fixPipelineCallbacks(), { extraBoxes });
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

  /** Re-runs the pipeline on the retained proof photo after a skipped blur. */
  const handleRetryPhotoRedaction = async () => {
    const last = lastSelectionRef.current;
    if (!last) return;
    setPhotoCheckPhase('verifying');
    await runFixPipeline(last.file, last.captureSource);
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
    clipCheckedRef.current = false;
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
          setErrorMessage(uploaded.error);
          setErrorTechnicalDetail(uploaded.technicalDetail || '');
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
        clientClipChecked: hasPhoto ? clipCheckedRef.current || photoPipeline.clientClipChecked : undefined,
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
        setErrorMessage(msg);
        setErrorTechnicalDetail(res.technicalDetail || '');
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
    isModeratingPhoto: photoPipeline.isModeratingPhoto,
    notes,
    setNotes,
    isCompressing: photoPipeline.isCompressing,
    isRedacting: photoPipeline.isRedacting,
    redactionStatus: photoPipeline.redactionStatus,
    /** Citizen-drawn blur ("Blur it myself") for the proof photo. */
    manualRedaction,
    isSubmitting,
    errorMessage,
    setErrorMessage,
    errorTechnicalDetail,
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
