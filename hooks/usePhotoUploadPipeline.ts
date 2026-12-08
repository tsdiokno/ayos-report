'use client';

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { compressImage, CompressionResult, type CompressibleSource } from '@/lib/imageCompressor';
import {
  HEIC_DECODE_FAILED_MESSAGE,
  IMAGE_UPLOAD_MAX_PX,
  IMAGE_UPLOAD_QUALITY,
  MAX_PRESIGN_IMAGE_BYTES,
  REDACTION_STYLE,
} from '@/lib/constants';
import { checkCanvasBlankOrDummy } from '@/lib/moderation/image/canvasBlankCheck';
import { classifyImageWithLazyClip } from '@/lib/moderation/image/clipClassifier';
import { extractPhotoCaptureMeta, type PhotoCaptureMeta } from '@/lib/photoCaptureMeta';
import { decodeWorkingCanvas } from '@/lib/photoCanvas';
import { prepareDecodablePhoto } from '@/lib/photoDecode';
import {
  ensureRedactionReady,
  getRedactionSetupSnapshot,
  isRedactionWarm,
  redactPhoto,
  redactionSetupFailureStatus,
  startRedactionPreload,
  subscribeRedactionSetup,
  type RedactionOutcome,
  type RedactionRecord,
  type RedactionSetupSnapshot,
  type RedactionStatus,
} from '@/lib/photoRedaction';
import { decideRedactionGate } from '@/lib/photoRedaction/gate';
import { describeRedactionStatus } from '@/lib/photoRedaction/notices';

import type { ModerationErrorCode } from '@/lib/moderation/types';

export type PhotoPipelineStage = 'stage1_quality' | 'stage1_redaction' | 'stage1_clip';

export interface PhotoRejectionMeta {
  stage: PhotoPipelineStage;
  code?: ModerationErrorCode;
  /** Keep the staged photo and offer a retry instead of dropping it. */
  keepPhoto?: boolean;
}

export interface PhotoPipelineCallbacks {
  /** Cleanup/abort that runs on every pass, including a re-run after a manual blur. */
  onBeforeProcess?: () => void;
  /** Form reset for a FRESH selection only — never on a manual re-blur. */
  onResetForm?: () => void;
  onRejected: (message: string, meta?: PhotoRejectionMeta) => void;
  onCompressed: (
    compressed: CompressionResult,
    selectionId: number,
    isCurrent: () => boolean,
    clipChecked: boolean,
    captureMeta: PhotoCaptureMeta,
    redaction: RedactionRecord
  ) => Promise<void> | void;
  onError?: (err: unknown) => void;
}

export interface PhotoPipelineRunOptions {
  /** True for a newly picked file; false when re-running the blur on the retained one. */
  freshSelection?: boolean;
}

function buildRedactionRecord(
  outcome: RedactionOutcome | null,
  status: RedactionStatus,
  coldStart: boolean
): RedactionRecord {
  const detections = outcome?.applied ? outcome.detections : [];
  const faces = detections.filter((box) => box.kind === 'face').length;
  const plates = detections.filter((box) => box.kind === 'plate').length;
  return {
    status,
    faces,
    plates,
    detector: status === 'applied' || status === 'no_detections' ? 'yunet' : 'none',
    coldStart,
  };
}

export function usePhotoUploadPipeline() {
  const selectionIdRef = useRef(0);
  const objectUrlRef = useRef<string | null>(null);
  const [isCompressing, setIsCompressing] = useState(false);
  /** True while the HEIC decode, then the face/plate redaction, is running before compression. */
  const [isPreparingImage, setIsPreparingImage] = useState(false);
  /** True while faces/plates are being blurred (runs after the blank check, before compression). */
  const [isRedacting, setIsRedacting] = useState(false);
  /**
   * Result of the redaction step for the current selection, or `null` when it has not run.
   * `null` and `'disabled'` show no notice (this deployment ships no weights).
   */
  const [redactionStatus, setRedactionStatus] = useState<RedactionStatus | null>(null);
  /** What happened to the last staged photo: shown in the UI and sent as an attestation. */
  const [redactionRecord, setRedactionRecord] = useState<RedactionRecord | null>(null);
  const [isModeratingPhoto, setIsModeratingPhoto] = useState(false);
  const [clientClipChecked, setClientClipChecked] = useState(false);
  /** Local preview shown while verification runs: object URL first, then the compressed frame. */
  const [previewUrl, setPreviewUrl] = useState('');

  const revokePendingObjectUrl = useCallback(() => {
    const pending = objectUrlRef.current;
    objectUrlRef.current = null;
    if (!pending) return;
    // Revoke on the next frame so the <img> can swap to the replacement source first.
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => URL.revokeObjectURL(pending));
    } else {
      URL.revokeObjectURL(pending);
    }
  }, []);

  const replacePreview = useCallback(
    (nextUrl: string) => {
      revokePendingObjectUrl();
      setPreviewUrl(nextUrl);
    },
    [revokePendingObjectUrl]
  );

  const invalidatePendingPhoto = () => {
    selectionIdRef.current += 1;
    revokePendingObjectUrl();
    setPreviewUrl('');
    setIsCompressing(false);
    setIsPreparingImage(false);
    setIsRedacting(false);
    setRedactionStatus(null);
    setRedactionRecord(null);
    setIsModeratingPhoto(false);
    setClientClipChecked(false);
  };

  // Never leak blob memory if the modal unmounts mid-pipeline.
  useEffect(() => {
    return () => {
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
        objectUrlRef.current = null;
      }
    };
  }, []);

  /**
   * Forced setup: the models are downloaded the moment the upload surface mounts, so the copy
   * ("Setting things up for you…") and a real byte percentage are already on screen before the
   * citizen picks anything, and the first photo never waits on a cold download.
   */
  useEffect(() => {
    void startRedactionPreload();
  }, []);

  const redactionSetup: RedactionSetupSnapshot = useSyncExternalStore(
    subscribeRedactionSetup,
    getRedactionSetupSnapshot,
    getRedactionSetupSnapshot
  );

  /**
   * Strict sequential photo waterfall (contract — do not reorder):
   * 0.    EXIF/container read from the ORIGINAL file (before any re-encode)
   * 0.5   HEIC/HEIF pixels made readable when the browser cannot decode them
   * 0.75  ONE decode into a bounded working canvas, with EXIF orientation applied
   * 1a.   Canvas blank/dummy check on the selected file
   * 1a.5  Face/plate redaction plus the citizen's own boxes — nothing below sees an
   *       unredacted pixel unless `decideRedactionGate` allows it under `REDACTION_POLICY`
   * 1b.   WebP compression & resize, size-bounded; EXIF is stripped here
   * 1c.   Lazy client-side CLIP classification on the bounded analysis frame
   * Stops immediately on rejection BEFORE invoking onCompressed (preventing any R2 or AI call).
   *
   * Stage 0 must stay first: the transcode re-encodes the pixels, so EXIF/GPS and the original
   * byte size are only recoverable from the untouched selection. Redaction must stay before
   * compression and BEFORE Stage 2/3, so the R2 object, the local preview, the vision-analysis
   * frame and the CSAM probe only ever see redacted pixels.
   *
   * The local preview mounts synchronously from an object URL so the user sees their photo
   * while the rest of the pipeline runs, and switches to the exact compressed bytes once
   * compression finishes.
   */
  const runStages1 = async (
    file: File,
    callbacks: PhotoPipelineCallbacks,
    options: PhotoPipelineRunOptions
  ) => {
    const selectionId = ++selectionIdRef.current;
    const isCurrent = () => selectionIdRef.current === selectionId;

    setClientClipChecked(false);
    setRedactionRecord(null);
    setIsCompressing(true);
    revokePendingObjectUrl();
    objectUrlRef.current = URL.createObjectURL(file);
    setPreviewUrl(objectUrlRef.current);
    callbacks.onBeforeProcess?.();
    if (options.freshSelection) callbacks.onResetForm?.();
    // Join (or retry) the forced setup while stage 0 runs, so the progress bar is live and the
    // blur step has everything it needs by the time the pixels are ready.
    void startRedactionPreload();

    let working: Awaited<ReturnType<typeof decodeWorkingCanvas>> | null = null;
    try {
      // Stage 0: capture metadata before the canvas re-encode strips EXIF.
      const captureMeta = await extractPhotoCaptureMeta(file);
      if (!isCurrent()) return;

      // Stage 0.5: HEIC/HEIF from an iPhone on a non-WebKit browser. The citizen should
      // never have to convert the file by hand, so transcode it here and keep the
      // original bytes for the savings stat.
      setIsPreparingImage(true);
      const prepared = await prepareDecodablePhoto(file);
      if (!isCurrent()) return;

      if (!prepared.ok) {
        setIsPreparingImage(false);
        replacePreview('');
        callbacks.onRejected(HEIC_DECODE_FAILED_MESSAGE, {
          stage: 'stage1_quality',
          code: 'VALIDATION_ERROR',
        });
        return;
      }

      const stage1File = prepared.file;
      if (prepared.transcoded) {
        // The browser could not draw the original, so show the decoded frame instead.
        const decodedUrl = URL.createObjectURL(stage1File);
        replacePreview(decodedUrl);
        objectUrlRef.current = decodedUrl;
      }

      // Stage 0.75: decode once and share the canvas with redaction and compression.
      working = await decodeWorkingCanvas(stage1File);
      if (!isCurrent()) return;
      setIsPreparingImage(false);

      // Stage 1a: blank/dummy check. It keeps reading the File so the moderation heuristic
      // runs on exactly the same pixels it always has.
      const blankCheck = await checkCanvasBlankOrDummy(stage1File);
      if (!isCurrent()) return;

      if (!blankCheck.ok) {
        replacePreview('');
        callbacks.onRejected(blankCheck.message, {
          stage: 'stage1_quality',
          code: blankCheck.code,
        });
        return;
      }

      // Stage 1a.5: blur faces (and plates, once a license-clean model is wired) BEFORE
      // compression — so the R2 object, the preview, the vision-analysis frame, and the CSAM
      // probe only ever see redacted pixels. The forced setup is awaited here: at 100% the
      // blur runs on its own, with nothing for the citizen to tap.
      const coldStart = !isRedactionWarm();
      setRedactionStatus(null);
      let uploadSource: CompressibleSource = working.canvas;
      let redactedCanvas: HTMLCanvasElement | null = null;
      let outcome: RedactionOutcome | null = null;
      let status: RedactionStatus = 'disabled';

      if (await ensureRedactionReady()) {
        if (!isCurrent()) return;
        setIsRedacting(true);
        try {
          outcome = await redactPhoto(working.canvas, REDACTION_STYLE);
        } finally {
          if (isCurrent()) setIsRedacting(false);
        }
        if (!isCurrent()) return;
        status = outcome.applied ? 'applied' : outcome.reason;
        if (outcome.applied) {
          uploadSource = outcome.canvas;
          redactedCanvas = outcome.canvas;
        }
      } else {
        // No detectors on this client; the recorded status says whether the deployment ships
        // none at all (`disabled`, silent) or the setup genuinely failed (retryable notice).
        status = redactionSetupFailureStatus();
      }

      const redaction = buildRedactionRecord(outcome, status, coldStart);
      const gate = decideRedactionGate(outcome ?? { applied: false, reason: 'disabled' });
      setRedactionStatus(status);
      setRedactionRecord(redaction);
      if (gate.action === 'block') {
        // `require` policy only (`REDACTION_POLICY`). Best-effort never reaches this branch:
        // it keeps the photo, tells the citizen which step was skipped, and lets them continue.
        callbacks.onRejected(
          describeRedactionStatus(status)?.message ??
            'We could not blur this photo, so it was not uploaded.',
          { stage: 'stage1_redaction', keepPhoto: true }
        );
        return;
      }

      let compressed: CompressionResult;
      try {
        compressed = await compressImage(uploadSource, IMAGE_UPLOAD_MAX_PX, IMAGE_UPLOAD_QUALITY, {
          originalSizeBytes: prepared.originalSizeBytes,
        });
      } finally {
        // Same release discipline as the compressor's per-step canvases.
        if (redactedCanvas) {
          redactedCanvas.width = 0;
          redactedCanvas.height = 0;
        }
      }
      if (!isCurrent()) return;

      // Defense in depth: the compressor already enforces this ceiling.
      if (compressed.compressedSizeBytes > MAX_PRESIGN_IMAGE_BYTES) {
        replacePreview('');
        callbacks.onRejected(
          'This photo is too large to upload. Please try a different photo.',
          { stage: 'stage1_quality', code: 'VALIDATION_ERROR' }
        );
        return;
      }

      // The preview now shows exactly the bytes that will be uploaded.
      replacePreview(compressed.dataUrl);

      setIsCompressing(false);
      setIsModeratingPhoto(true);

      const clipResult = await classifyImageWithLazyClip(compressed.moderationDataUrl);
      if (!isCurrent()) return;

      if (!clipResult.ok) {
        setClientClipChecked(false);
        setIsModeratingPhoto(false);
        replacePreview('');
        callbacks.onRejected(clipResult.message, {
          stage: 'stage1_clip',
          code: clipResult.code,
        });
        return;
      }

      const didClipCheck = Boolean(clipResult.ok && !clipResult.skippedFallback);
      setClientClipChecked(didClipCheck);

      await callbacks.onCompressed(
        compressed,
        selectionId,
        isCurrent,
        didClipCheck,
        captureMeta,
        redaction
      );
    } catch (err) {
      if (isCurrent()) {
        replacePreview('');
        callbacks.onError?.(err);
      }
    } finally {
      working?.release();
      if (isCurrent()) {
        setIsCompressing(false);
        setIsPreparingImage(false);
        setIsRedacting(false);
        setIsModeratingPhoto(false);
      }
    }
  };

  /** Runs the whole client-side waterfall for a newly picked photo. */
  const processSelectedPhoto = (
    file: File,
    callbacks: PhotoPipelineCallbacks,
    options: Omit<PhotoPipelineRunOptions, 'freshSelection'> = {}
  ) => runStages1(file, callbacks, { ...options, freshSelection: true });

  /**
   * Re-runs the waterfall on the retained file (a retry after a failed setup or blur): same
   * stages, same painter, same Stage 2/3 — only the form reset is skipped.
   */
  const retryPhotoStages = (file: File, callbacks: PhotoPipelineCallbacks) =>
    runStages1(file, callbacks, { freshSelection: false });

  return {
    isCompressing,
    isPreparingImage,
    isRedacting,
    /** Live byte progress of the forced redaction setup (drives the upload overlay). */
    redactionSetup,
    redactionStatus,
    redactionRecord,
    isModeratingPhoto,
    clientClipChecked,
    setClientClipChecked,
    previewUrl,
    replacePreview,
    invalidatePendingPhoto,
    processSelectedPhoto,
    retryPhotoStages,
  };
}
