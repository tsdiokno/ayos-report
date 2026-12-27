'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AI_PHOTO_CHECK_UNAVAILABLE_MESSAGE,
  PHOTO_UPLOAD_FAILED_MESSAGE,
  TERMINAL_BLOCK_FALLBACK_MESSAGE,
} from '@/lib/constants';
import type { PhotoCheckPhase, PhotoPipelineStep } from '@/lib/photoCheckPhase';
import type { RedactionRecord } from '@/lib/photoRedaction';
import type { PhotoCaptureMeta } from '@/lib/photoCaptureMeta';
import type { PhotoCaptureSource } from '@/lib/photoLocationData';
import type { PhotoAnalysisResult } from '@/lib/uploadFormHelpers';
import {
  computeImageFingerprint,
  requestPhotoAnalysisWithRetry,
  takeFileInputSelection,
} from '@/lib/uploadFormHelpers';
import {
  deleteUnsubmittedDraftPhoto,
  DraftR2UploadMeta,
  uploadDraftPhotoAndProbe451,
} from '@/lib/r2ClientUpload';
import { describeUpstreamError } from '@/lib/upstreamRetry';
import {
  usePhotoUploadPipeline,
  type PhotoPipelineCallbacks,
  type PhotoRejectionMeta,
} from './usePhotoUploadPipeline';

export interface PhotoSubmissionFlowOptions {
  uploadFolder: 'reports' | 'fixes';
  initialPhotoUrl?: string;
  initialPhotoSizeKb?: number;
  initialPhotoBytes?: number;
  initialPhotoVerified?: boolean;
  onBeforeProcess?: () => void;
  onClearPhotoErrors?: () => void;
  onResetForm?: () => void;
  onPhotoArtifactsCleared?: () => void;
  onRejected: (message: string, meta?: PhotoRejectionMeta) => void;
  onError?: (err: unknown) => void;
  onUploadFailed: (params: { message: string; technicalDetail?: string }) => void;
  onAnalysisRejected: (result: PhotoAnalysisResult) => void;
  onAnalysisUnavailable: (info: {
    technicalDetail?: string;
    errorMessage: string;
    checkLimitMessage?: string;
  }) => void;
  onTerminalBlock?: (message: string) => void;
  onStage2Uploaded?: (params: {
    draft: DraftR2UploadMeta | null;
    captureMeta: PhotoCaptureMeta | null;
    isCurrent: () => boolean;
  }) => Promise<void> | void;
  onAnalysisApplied?: (
    result: Pick<
      PhotoAnalysisResult,
      'category' | 'description' | 'visualEnvironment' | 'visualContextEvidence'
    > & { photoClearanceToken?: string }
  ) => void;
  onAfterAnalysis?: (params: {
    draft: DraftR2UploadMeta | null;
    captureMeta: PhotoCaptureMeta | null;
    isCurrent: () => boolean;
  }) => Promise<void> | void;
}

/**
 * Shared report/fix photo submission flow. Owns the one photo slot (stage 0-1 pipeline,
 * draft R2 upload + 451 probe, the single combined analyze-photo call, tokens and retries).
 */
export function usePhotoSubmissionFlow(options: PhotoSubmissionFlowOptions) {
  const primaryPipeline = usePhotoUploadPipeline();
  const { getFailureDiagnostics } = primaryPipeline;
  const optionsRef = useRef(options);
  useEffect(() => {
    optionsRef.current = options;
  }, [options]);

  const initialReady = Boolean(options.initialPhotoVerified);
  const [imageDataUrl, setImageDataUrl] = useState<string>(options.initialPhotoUrl || '');
  const [primaryBlob, setPrimaryBlob] = useState<Blob | null>(null);
  const [moderationImageDataUrl, setModerationImageDataUrl] = useState<string>('');
  const [imageSizeKb, setImageSizeKb] = useState<number>(options.initialPhotoSizeKb ?? 0);
  const [imageBytes, setImageBytes] = useState<number>(options.initialPhotoBytes ?? 0);
  const [redactionRecord, setRedactionRecord] = useState<RedactionRecord | null>(null);
  const redactionRecordRef = useRef<RedactionRecord | null>(null);
  const [isAnalyzingPhoto, setIsAnalyzingPhoto] = useState(false);
  const [photoCheckPhase, setPhotoCheckPhase] = useState<PhotoCheckPhase>(
    initialReady ? 'ready' : 'idle'
  );
  const [ownedStep, setOwnedStep] = useState<PhotoPipelineStep | null>(null);
  const [isPhotoVerified, setIsPhotoVerified] = useState(initialReady);
  const [terminalBlockMessage, setTerminalBlockMessage] = useState('');

  const analysisFrameRef = useRef<string>('');
  const captureMetaRef = useRef<PhotoCaptureMeta | null>(null);
  const compressedArtifactRef = useRef<{ blob: Blob; sizeBytes: number } | null>(null);
  const captureSourceRef = useRef<PhotoCaptureSource>('upload');
  const lastSelectionRef = useRef<{ file: File; captureSource: PhotoCaptureSource } | null>(null);
  const aiAbortControllerRef = useRef<AbortController | null>(null);
  const aiRequestSeqRef = useRef(0);
  const draftR2Ref = useRef<DraftR2UploadMeta | null>(null);
  const photoClearanceTokenRef = useRef<string | null>(null);
  const photoAnalysisCacheRef = useRef<
    Map<
      string,
      {
        category?: PhotoAnalysisResult['category'];
        description?: string;
        visualEnvironment?: PhotoAnalysisResult['visualEnvironment'];
        visualContextEvidence?: string;
        r2Key?: string;
        photoClearanceToken?: string;
      }
    >
  >(new Map());

  const cleanupDraftPhoto = useCallback(() => {
    const activeDraft = draftR2Ref.current;
    draftR2Ref.current = null;
    photoClearanceTokenRef.current = null;
    setIsPhotoVerified(false);
    if (activeDraft) {
      void deleteUnsubmittedDraftPhoto({
        r2Key: activeDraft.r2Key,
        draftDeleteToken: activeDraft.draftDeleteToken,
      });
    }
  }, []);

  const clearStagedPhoto = useCallback(() => {
    setImageDataUrl('');
    setPrimaryBlob(null);
    setModerationImageDataUrl('');
    setImageSizeKb(0);
    setImageBytes(0);
  }, []);

  const clearPhotoArtifacts = useCallback(() => {
    clearStagedPhoto();
    analysisFrameRef.current = '';
    captureMetaRef.current = null;
    compressedArtifactRef.current = null;
    optionsRef.current.onPhotoArtifactsCleared?.();
  }, [clearStagedPhoto]);

  const abortAnalysis = useCallback(() => {
    aiAbortControllerRef.current?.abort();
    aiRequestSeqRef.current += 1;
  }, []);

  const analyzePhotoOnce = useCallback(
    async (frameDataUrl: string, draftMeta?: DraftR2UploadMeta | null) => {
      if (!frameDataUrl.startsWith('data:image/') && !draftMeta?.r2Key) {
        setIsAnalyzingPhoto(false);
        return;
      }

      aiAbortControllerRef.current?.abort();
      const controller = new AbortController();
      aiAbortControllerRef.current = controller;
      const seq = ++aiRequestSeqRef.current;

      setIsAnalyzingPhoto(true);
      setPhotoCheckPhase('verifying');

      try {
        const fingerprint = await computeImageFingerprint(frameDataUrl);
        if (seq !== aiRequestSeqRef.current || controller.signal.aborted) return;

        const cached = photoAnalysisCacheRef.current.get(fingerprint);
        if (cached && cached.r2Key === (draftMeta?.r2Key ?? undefined)) {
          photoClearanceTokenRef.current = cached.photoClearanceToken || null;
          setIsPhotoVerified(Boolean(cached.photoClearanceToken));
          setPhotoCheckPhase(cached.photoClearanceToken ? 'ready' : 'rejected');
          optionsRef.current.onAnalysisApplied?.(cached);
          return;
        }

        const result = await requestPhotoAnalysisWithRetry(
          {
            imageDataUrl: frameDataUrl.startsWith('data:image/') ? frameDataUrl : undefined,
            r2Key: draftMeta?.r2Key,
            csamProbeToken: draftMeta?.csamProbeToken,
            draftDeleteToken: draftMeta?.draftDeleteToken,
            redaction: redactionRecordRef.current ?? undefined,
          },
          { signal: controller.signal }
        );
        if (seq !== aiRequestSeqRef.current || controller.signal.aborted) return;

        if (result.rejected) {
          // One ledger line per verdict, carrying the trace id the Worker logged the same
          // request under: a rejection is a real answer, so it belongs in the tab alongside the
          // "unavailable" line instead of being visible only as an overlay. Verdict code and
          // trace only — never the moderated text or the photo.
          console.warn(
            `[photo-check] rejected: code=${result.code ?? 'unknown'}${
              result.terminal ? ' terminal=true' : ''
            } trace=${result.traceId ?? 'none'}`
          );
          setIsPhotoVerified(false);
          setPhotoCheckPhase('rejected');
          clearPhotoArtifacts();
          if (result.terminal) {
            draftR2Ref.current = null;
            photoClearanceTokenRef.current = null;
            const message = result.error || TERMINAL_BLOCK_FALLBACK_MESSAGE;
            setTerminalBlockMessage(message);
            optionsRef.current.onTerminalBlock?.(message);
          } else {
            cleanupDraftPhoto();
            optionsRef.current.onAnalysisRejected(result);
          }
          return;
        }

        if (result.ok && result.category && result.description) {
          // The other half of the ledger: the cleared verdict names its category and provider
          // and joins the Worker's `[vision] ... outcome=ok` line by trace id. No description,
          // no photo, no token.
          console.info(
            `[photo-check] ok: category=${result.category} provider=${
              result.provider ?? 'unknown'
            } trace=${result.traceId ?? 'none'}`
          );
          photoClearanceTokenRef.current = result.photoClearanceToken || null;
          setIsPhotoVerified(Boolean(result.photoClearanceToken));
          setPhotoCheckPhase(result.photoClearanceToken ? 'ready' : 'rejected');
          if (draftR2Ref.current && result.photoClearanceToken) {
            draftR2Ref.current = {
              ...draftR2Ref.current,
              photoClearanceToken: result.photoClearanceToken,
            };
          }
          photoAnalysisCacheRef.current.set(fingerprint, {
            category: result.category,
            description: result.description,
            visualEnvironment: result.visualEnvironment,
            visualContextEvidence: result.visualContextEvidence,
            r2Key: draftMeta?.r2Key,
            photoClearanceToken: result.photoClearanceToken,
          });
          optionsRef.current.onAnalysisApplied?.(result);
        } else {
          setIsPhotoVerified(false);
          setPhotoCheckPhase('unavailable');
          const diagnosticText = result.provider
            ? `${result.provider}: ${result.diagnostic}`
            : result.diagnostic;
          // The trace id rides on the copied report's detail as well, so a pasted manifest and
          // the Worker log answer for the same request without anyone opening a console.
          const technicalDetail = result.traceId
            ? `${diagnosticText} trace=${result.traceId}`
            : diagnosticText;
          // One line per failed check in the browser console, carrying the upstream's own
          // message when the server forwarded one, plus the trace id the Worker logged this
          // request under, the HTTP status and the request size: the manifest detail stays the
          // terse diagnostic, so this is the only place the real production error is readable
          // from the tab the check ran in.
          console.warn(
            `[photo-check] analysis unavailable: ${technicalDetail ?? 'no diagnostic'}${
              result.detail ? ` detail=${result.detail}` : ''
            }${result.retryReason ? ` retryReason=${result.retryReason}` : ''}${
              result.httpStatus !== undefined ? ` status=${result.httpStatus}` : ''
            }${result.requestBytes !== undefined ? ` bytes=${result.requestBytes}` : ''}`
          );
          optionsRef.current.onAnalysisUnavailable({
            technicalDetail,
            errorMessage: AI_PHOTO_CHECK_UNAVAILABLE_MESSAGE,
            checkLimitMessage: result.retryReason === 'check_limit' ? result.error : undefined,
          });
        }
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') return;
        if (seq === aiRequestSeqRef.current) {
          console.warn('[photo-check] analysis failed:', err);
          setIsPhotoVerified(false);
          setPhotoCheckPhase('unavailable');
          optionsRef.current.onAnalysisUnavailable({
            technicalDetail: describeUpstreamError(err),
            errorMessage: AI_PHOTO_CHECK_UNAVAILABLE_MESSAGE,
          });
        }
      } finally {
        if (seq === aiRequestSeqRef.current) {
          setIsAnalyzingPhoto(false);
        }
      }
    },
    [clearPhotoArtifacts, cleanupDraftPhoto]
  );


  const runStage2 = async (params: {
    blob: Blob;
    sizeBytes: number;
    isCurrent: () => boolean;
  }) => {
    const { blob, sizeBytes, isCurrent } = params;
    setOwnedStep('upload');
    const stage2 = await uploadDraftPhotoAndProbe451({
      folder: optionsRef.current.uploadFolder,
      blob,
      sizeBytes,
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
      photoClearanceTokenRef.current = null;
      setIsPhotoVerified(false);
      setIsAnalyzingPhoto(false);
      if (stage2.terminal) {
        setPhotoCheckPhase('rejected');
        clearPhotoArtifacts();
        const message = stage2.error || TERMINAL_BLOCK_FALLBACK_MESSAGE;
        setTerminalBlockMessage(message);
        optionsRef.current.onTerminalBlock?.(message);
        return;
      }
      setPhotoCheckPhase('upload_failed');
      optionsRef.current.onUploadFailed({
        message: PHOTO_UPLOAD_FAILED_MESSAGE,
        technicalDetail: stage2.technicalDetail || stage2.error,
      });
      return;
    }

    draftR2Ref.current = stage2.draft ?? null;
    photoClearanceTokenRef.current = null;
    setPhotoCheckPhase('verifying');

    try {
      setOwnedStep('location');
      await optionsRef.current.onStage2Uploaded?.({
        draft: draftR2Ref.current,
        captureMeta: captureMetaRef.current,
        isCurrent,
      });
      if (!isCurrent()) return;
      setOwnedStep('analysis');
      await analyzePhotoOnce(analysisFrameRef.current, draftR2Ref.current);
      if (!isCurrent()) return;
      await optionsRef.current.onAfterAnalysis?.({
        draft: draftR2Ref.current,
        captureMeta: captureMetaRef.current,
        isCurrent,
      });
    } finally {
      if (isCurrent()) setOwnedStep(null);
    }
  };

  const runStage2Ref = useRef(runStage2);
  useEffect(() => {
    runStage2Ref.current = runStage2;
  });

  const handleRetryPhotoUpload = async () => {
    const artifact = compressedArtifactRef.current;
    if (!artifact) return;
    optionsRef.current.onClearPhotoErrors?.();
    setPhotoCheckPhase('verifying');
    await runStage2Ref.current({
      blob: artifact.blob,
      sizeBytes: artifact.sizeBytes,
      isCurrent: () => compressedArtifactRef.current === artifact,
    });
  };

  const handleRetryPhotoCheck = async () => {
    const frame = analysisFrameRef.current;
    if (!frame && !draftR2Ref.current?.r2Key) return;
    optionsRef.current.onClearPhotoErrors?.();
    setOwnedStep('analysis');
    await analyzePhotoOnce(frame, draftR2Ref.current);
    setOwnedStep(null);
  };


  const buildCallbacks = (): PhotoPipelineCallbacks => ({
    onBeforeProcess: () => {
      optionsRef.current.onBeforeProcess?.();
      cleanupDraftPhoto();
      setIsPhotoVerified(false);
      setPhotoCheckPhase('verifying');
      setOwnedStep(null);
      analysisFrameRef.current = '';
      captureMetaRef.current = null;
      redactionRecordRef.current = null;
      setRedactionRecord(null);
      setIsAnalyzingPhoto(false);
    },
    onResetForm: () => {
      optionsRef.current.onResetForm?.();
    },
    onRejected: (message: string, meta?: PhotoRejectionMeta) => {
      cleanupDraftPhoto();
      setIsAnalyzingPhoto(false);
      if (meta?.keepPhoto) {
        setPhotoCheckPhase('redaction_blocked');
        optionsRef.current.onRejected(message, meta);
        return;
      }
      setPhotoCheckPhase('rejected');
      clearPhotoArtifacts();
      optionsRef.current.onRejected(message, meta);
    },
    onCompressed: async (result, _selectionId, isCurrent, captureMeta, redaction) => {
      analysisFrameRef.current = result.moderationDataUrl;
      captureMetaRef.current = captureMeta;
      redactionRecordRef.current = redaction;
      setRedactionRecord(redaction);
      compressedArtifactRef.current = {
        blob: result.blob,
        sizeBytes: result.compressedSizeBytes,
      };
      captureSourceRef.current = lastSelectionRef.current?.captureSource ?? 'upload';
      setImageDataUrl(result.dataUrl);
      setPrimaryBlob(result.blob);
      setModerationImageDataUrl(result.moderationDataUrl);
      setImageSizeKb(Math.max(1, Math.round(result.compressedSizeBytes / 1024)));
      setImageBytes(result.compressedSizeBytes);

      await runStage2Ref.current({
        blob: result.blob,
        sizeBytes: result.compressedSizeBytes,
        isCurrent,
      });
    },
    onError: (err) => {
      console.error('Image compression or metadata error:', err);
      cleanupDraftPhoto();
      setIsAnalyzingPhoto(false);
      setPhotoCheckPhase('rejected');
      clearPhotoArtifacts();
      optionsRef.current.onError?.(err);
    },
  });

  const processSelectedPhoto = async (file: File, captureSource: PhotoCaptureSource) => {
    lastSelectionRef.current = { file, captureSource };
    await primaryPipeline.processSelectedPhoto(file, buildCallbacks());
  };

  const handleFileChange = async (
    e: React.ChangeEvent<HTMLInputElement>,
    captureSource: PhotoCaptureSource = 'upload'
  ) => {
    const file = takeFileInputSelection(e.target);
    if (!file) return;
    lastSelectionRef.current = { file, captureSource };
    await primaryPipeline.processSelectedPhoto(file, buildCallbacks());
  };

  const handleRetryPhotoRedaction = async () => {
    const last = lastSelectionRef.current;
    if (!last) return;
    optionsRef.current.onClearPhotoErrors?.();
    setPhotoCheckPhase('verifying');
    setOwnedStep(null);
    await primaryPipeline.retryPhotoStages(last.file, buildCallbacks());
  };

  const applyPresetPhoto = (presetUrl: string, sizeKb: number) => {
    primaryPipeline.invalidatePendingPhoto();
    abortAnalysis();
    cleanupDraftPhoto();
    setIsAnalyzingPhoto(false);
    setPhotoCheckPhase('ready');
    setOwnedStep(null);
    analysisFrameRef.current = '';
    captureMetaRef.current = null;
    compressedArtifactRef.current = null;
    redactionRecordRef.current = null;
    setRedactionRecord(null);
    setImageDataUrl(presetUrl);
    setPrimaryBlob(null);
    setModerationImageDataUrl('');
    setImageSizeKb(sizeKb);
    setImageBytes(sizeKb * 1024);
    setIsPhotoVerified(true);
  };

  const detachDraftAfterSubmit = () => {
    draftR2Ref.current = null;
    photoClearanceTokenRef.current = null;
  };

  const resetPhotoState = (keepDraft = false) => {
    primaryPipeline.invalidatePendingPhoto();
    abortAnalysis();
    if (keepDraft) {
      draftR2Ref.current = null;
      photoClearanceTokenRef.current = null;
    } else {
      cleanupDraftPhoto();
    }
    const ready = Boolean(optionsRef.current.initialPhotoVerified);
    setImageDataUrl(optionsRef.current.initialPhotoUrl || '');
    setPrimaryBlob(null);
    setModerationImageDataUrl('');
    setImageSizeKb(optionsRef.current.initialPhotoSizeKb ?? 0);
    setImageBytes(optionsRef.current.initialPhotoBytes ?? 0);
    setRedactionRecord(null);
    redactionRecordRef.current = null;
    setIsAnalyzingPhoto(false);
    setPhotoCheckPhase(ready ? 'ready' : 'idle');
    setOwnedStep(null);
    setIsPhotoVerified(ready);
    setTerminalBlockMessage('');
    analysisFrameRef.current = '';
    captureMetaRef.current = null;
    compressedArtifactRef.current = null;
  };


  return {
    primaryPipeline,
    getFailureDiagnostics,
    imageDataUrl,
    moderationImageDataUrl,
    imageSizeKb,
    imageBytes,
    redactionRecord,
    primaryBlob,
    isPhotoVerified,
    isAnalyzingPhoto,
    photoCheckPhase,
    ownedStep,
    terminalBlockMessage,
    setTerminalBlockMessage,
    previewUrl: primaryPipeline.previewUrl || imageDataUrl,
    isCompressing: primaryPipeline.isCompressing,
    isPreparingImage: primaryPipeline.isPreparingImage,
    isRedacting: primaryPipeline.isRedacting,
    redactionSetup: primaryPipeline.redactionSetup,
    redactionStatus: primaryPipeline.redactionStatus,
    analysisFrameRef,
    captureMetaRef,
    compressedArtifactRef,
    captureSourceRef,
    lastSelectionRef,
    draftR2Ref,
    photoClearanceTokenRef,
    redactionRecordRef,
    cleanupDraftPhoto,
    clearStagedPhoto,
    clearPhotoArtifacts,
    abortAnalysis,
    analyzePhotoOnce,
    handleRetryPhotoUpload,
    handleRetryPhotoCheck,
    handleRetryPhotoRedaction,
    processSelectedPhoto,
    handleFileChange,
    applyPresetPhoto,
    detachDraftAfterSubmit,
    resetPhotoState,
    invalidatePendingPhoto: primaryPipeline.invalidatePendingPhoto,
  };
}

