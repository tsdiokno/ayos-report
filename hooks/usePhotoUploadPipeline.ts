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
import { canvasToPreviewUrl, decodeWorkingCanvas } from '@/lib/photoCanvas';
import { prepareDecodablePhoto } from '@/lib/photoDecode';
import { awaitPickerDismissal } from '@/lib/selectionHandoff';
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
import type { PhotoPipelineStep } from '@/lib/photoCheckPhase';
import type {
  FailureArtifactFacts,
  FailureDiagnostics,
  FailureTraceEntry,
} from '@/lib/failureManifest';


export type PhotoPipelineStage =
  | 'stage1_quality'
  | 'stage1_compress'
  | 'stage1_redaction'
  | 'stage1_clip';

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

/** Clock for the `[pick]` ledger line. Client-side only, so it costs no Worker CPU. */
function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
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
  /** Which visible step owns the wait, so the preview overlay never guesses from a flag. */
  const [pipelineStep, setPipelineStep] = useState<PhotoPipelineStep | null>(null);
  const [clientClipChecked, setClientClipChecked] = useState(false);
  /** Local preview shown while verification runs: object URL first, then the compressed frame. */
  const [previewUrl, setPreviewUrl] = useState('');

  /**
   * Ordered outcome trace for a copied failure manifest (`lib/failureManifest.ts`): the very stage
   * boundaries the `[pick]` ledger line already times, recorded instead of discarded, so a report
   * can state which steps passed and which were skipped. Refs only — recording costs no render.
   */
  const stageTraceRef = useRef<FailureTraceEntry[]>([]);
  const traceStartedAtRef = useRef<number | null>(null);
  const artifactFactsRef = useRef<FailureArtifactFacts>({});

  const resetFailureTrace = useCallback(() => {
    stageTraceRef.current = [];
    traceStartedAtRef.current = null;
    artifactFactsRef.current = {};
  }, []);

  /** Snapshot handed to the owning form hook when it reports a failure. */
  const getFailureDiagnostics = useCallback(
    (): FailureDiagnostics => ({
      startedAtMs: traceStartedAtRef.current,
      trace: [...stageTraceRef.current],
      artifact: { ...artifactFactsRef.current },
    }),
    []
  );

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

  /**
   * Swaps in a preview and parks its blob URL in `objectUrlRef`, so the same revoke plumbing that
   * covers the old selection also covers the bounded preview the pipeline renders from its
   * working canvas.
   */
  const showPreview = useCallback(
    (nextUrl: string) => {
      replacePreview(nextUrl);
      if (nextUrl.startsWith('blob:')) objectUrlRef.current = nextUrl;
    },
    [replacePreview]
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
    setPipelineStep(null);
    setClientClipChecked(false);
    resetFailureTrace();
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
   * −1.   Picker hand-off: a fresh selection waits for the OS sheet to finish dismissing
   *       (`lib/selectionHandoff.ts`) so nothing here runs inside the `change` task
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
   * The local preview is rendered from the bounded working canvas as soon as stage 0.75 lands,
   * and switches to the exact compressed bytes once compression finishes; it never binds the raw
   * selection to an `<img>`, because that costs a full-resolution decode on top of the pipeline's
   * own. The spinner overlay covers the gap between the pick and that first frame.
   */
  const runStages1 = async (
    file: File,
    callbacks: PhotoPipelineCallbacks,
    options: PhotoPipelineRunOptions
  ) => {
    const selectionId = ++selectionIdRef.current;
    const isCurrent = () => selectionIdRef.current === selectionId;
    const pickAt = nowMs();
    // A fresh pass owns a fresh trace: a superseded run must not leave steps behind.
    stageTraceRef.current = [];
    traceStartedAtRef.current = Date.now();
    artifactFactsRef.current = {};

    setClientClipChecked(false);
    setRedactionRecord(null);
    setIsCompressing(true);
    // The first visible step covers the picker hand-off, the EXIF read, the HEIC probe, the
    // single decode, the preview paint and the blank check.
    setPipelineStep('validation');
    revokePendingObjectUrl();
    setPreviewUrl('');
    callbacks.onBeforeProcess?.();
    if (options.freshSelection) callbacks.onResetForm?.();
    // Join (or retry) the forced setup while the picker finishes dismissing, so the progress bar
    // is live and the blur step has everything it needs by the time the pixels are ready.
    void startRedactionPreload();

    // The picker handshake (`lib/selectionHandoff.ts`): a fresh iOS selection is a cross-process
    // copy and the sheet is still animating away, so no file read, decode, or preview may start
    // inside the `<input type="file">` change task. Nothing below belongs to that task.
    if (options.freshSelection) {
      await awaitPickerDismissal();
      if (!isCurrent()) return;
    }
    const dismissedAt = nowMs();

    let working: Awaited<ReturnType<typeof decodeWorkingCanvas>> | null = null;
    /** A decode the native probe already paid for; the working canvas takes it over. */
    let nativeBitmap: ImageBitmap | null = null;
    /** The step currently running, so a thrown exception is attributed to the right one. */
    let traceStep: PhotoPipelineStep = 'validation';
    const recordStage = (entry: FailureTraceEntry) => {
      if (isCurrent()) stageTraceRef.current.push(entry);
    };
    try {
      // Stage 0: capture metadata before the canvas re-encode strips EXIF.
      const captureMeta = await extractPhotoCaptureMeta(file);
      if (!isCurrent()) return;
      const exifAt = nowMs();

      // Stage 0.5: HEIC/HEIF from an iPhone on a non-WebKit browser. The citizen should
      // never have to convert the file by hand, so transcode it here and keep the
      // original bytes for the savings stat.
      setIsPreparingImage(true);
      const prepared = await prepareDecodablePhoto(file, { container: captureMeta.container });
      if (prepared.ok && prepared.nativeBitmap) nativeBitmap = prepared.nativeBitmap;
      if (!isCurrent()) return;
      const preparedAt = nowMs();
      // Artifact facts for the failure manifest: counts and container only, never bytes. The
      // original selection size is the one every decode branch reports as `originalSizeBytes`.
      artifactFactsRef.current = {
        container: captureMeta.container,
        originalBytes: file.size,
      };

      if (!prepared.ok) {
        setIsPreparingImage(false);
        replacePreview('');
        recordStage({
          step: 'validation',
          outcome: 'fail',
          durationMs: preparedAt - pickAt,
          detail: `container=${captureMeta.container} decode=heic_unreadable`,
        });
        callbacks.onRejected(HEIC_DECODE_FAILED_MESSAGE, {
          stage: 'stage1_quality',
          code: 'VALIDATION_ERROR',
        });
        return;
      }

      const stage1File = prepared.file;

      // Stage 0.75: decode once and share the canvas with redaction and compression.
      working = await decodeWorkingCanvas(stage1File, IMAGE_UPLOAD_MAX_PX, {
        source: nativeBitmap,
      });
      nativeBitmap = null; // the working canvas owns the pixels now
      if (!isCurrent()) return;
      setIsPreparingImage(false);
      const decodedAt = nowMs();

      // Preview from that bounded canvas — never the raw selection. Binding the original file to
      // an `<img>` here was a full-resolution decode of the just-picked photo on top of the work
      // the pipeline already does. A browser that cannot encode falls back to the object URL.
      const localPreview = await canvasToPreviewUrl(working.canvas);
      if (!isCurrent()) return;
      if (localPreview) {
        showPreview(localPreview);
      } else if (prepared.transcoded) {
        // The browser could not draw the original, so show the decoded frame instead.
        showPreview(URL.createObjectURL(stage1File));
      } else {
        showPreview(URL.createObjectURL(file));
      }
      const previewAt = nowMs();

      // Stage 1a: blank/dummy check. It samples the single decode the waterfall already made, so
      // the heuristic sees the same pixels without decoding the file a second time.
      const blankCheck = await checkCanvasBlankOrDummy(working.canvas);
      if (!isCurrent()) return;
      const blankAt = nowMs();

      if (!blankCheck.ok) {
        replacePreview('');
        recordStage({
          step: 'validation',
          outcome: 'fail',
          durationMs: blankAt - pickAt,
          detail: `code=${blankCheck.code}`,
        });
        callbacks.onRejected(blankCheck.message, {
          stage: 'stage1_quality',
          code: blankCheck.code,
        });
        return;
      }
      recordStage({
        step: 'validation',
        outcome: 'ok',
        durationMs: blankAt - pickAt,
        detail: `container=${captureMeta.container}`,
      });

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
        setPipelineStep('redaction');
        traceStep = 'redaction';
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
      const redactedAt = nowMs();
      recordStage({
        step: 'redaction',
        outcome: status === 'applied' || status === 'no_detections' ? 'ok' : 'skipped',
        durationMs: redactedAt - blankAt,
        detail: `status=${status} faces=${redaction.faces} plates=${redaction.plates}`,
      });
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
      setPipelineStep('compress');
      traceStep = 'compress';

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
      const compressedAt = nowMs();

      // Defense in depth: the compressor already enforces this ceiling.
      if (compressed.compressedSizeBytes > MAX_PRESIGN_IMAGE_BYTES) {
        replacePreview('');
        recordStage({
          step: 'compress',
          outcome: 'fail',
          durationMs: compressedAt - redactedAt,
          detail: `bytes=${compressed.compressedSizeBytes} ceiling=${MAX_PRESIGN_IMAGE_BYTES}`,
        });
        callbacks.onRejected(
          'This photo is too large to upload. Please try a different photo.',
          { stage: 'stage1_quality', code: 'VALIDATION_ERROR' }
        );
        return;
      }

      artifactFactsRef.current = {
        ...artifactFactsRef.current,
        processedBytes: compressed.compressedSizeBytes,
      };
      recordStage({
        step: 'compress',
        outcome: 'ok',
        durationMs: compressedAt - redactedAt,
        detail: `${Math.max(0, compressed.originalSizeBytes)}B -> ${compressed.compressedSizeBytes}B`,
      });

      // The preview now shows exactly the bytes that will be uploaded.
      replacePreview(compressed.dataUrl);

      // One ledger line per selection (`lib/selectionHandoff.ts` + stages above). Client-side
      // only, so it costs no Worker CPU; it is what makes the picker hand-off measurable on a
      // real device instead of assumed.
      console.info(
        `[pick] container=${captureMeta.container} dismiss=${Math.round(dismissedAt - pickAt)}ms ` +
          `exif=${Math.round(exifAt - dismissedAt)}ms probe=${Math.round(preparedAt - exifAt)}ms ` +
          `decode=${Math.round(decodedAt - preparedAt)}ms preview=${Math.round(previewAt - decodedAt)}ms ` +
          `blank=${Math.round(blankAt - previewAt)}ms redact=${Math.round(redactedAt - blankAt)}ms ` +
          `compress=${Math.round(compressedAt - redactedAt)}ms`
      );

      setIsCompressing(false);
      setIsModeratingPhoto(true);
      setPipelineStep('relevance');
      traceStep = 'relevance';

      const clipResult = await classifyImageWithLazyClip(compressed.moderationDataUrl);
      if (!isCurrent()) return;
      const clipAt = nowMs();

      if (!clipResult.ok) {
        setClientClipChecked(false);
        setIsModeratingPhoto(false);
        replacePreview('');
        recordStage({
          step: 'relevance',
          outcome: 'fail',
          durationMs: clipAt - compressedAt,
          detail: `code=${clipResult.code}`,
        });
        callbacks.onRejected(clipResult.message, {
          stage: 'stage1_clip',
          code: clipResult.code,
        });
        return;
      }

      const didClipCheck = Boolean(clipResult.ok && !clipResult.skippedFallback);
      recordStage({
        step: 'relevance',
        outcome: didClipCheck ? 'ok' : 'skipped',
        durationMs: clipAt - compressedAt,
        detail: didClipCheck ? 'client clip ran' : 'client clip skipped',
      });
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
        // The exception's own message travels as the manifest `detail`; the trace only records
        // which step threw, so a pasted report never has to guess.
        recordStage({ step: traceStep, outcome: 'fail' });
        callbacks.onError?.(err);
      }
    } finally {
      // The working canvas owns the probe's pixels once it is built; anything still held here is
      // an early exit and must be released the same way.
      nativeBitmap?.close();
      working?.release();
      if (isCurrent()) {
        setIsCompressing(false);
        setIsPreparingImage(false);
        setIsRedacting(false);
        setIsModeratingPhoto(false);
        setPipelineStep(null);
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
    /** Step owning the current wait (`null` between steps); drives the preview overlay copy. */
    pipelineStep,
    clientClipChecked,
    setClientClipChecked,
    previewUrl,
    replacePreview,
    invalidatePendingPhoto,
    /** Stage outcomes + byte counts for a copied failure manifest; stable identity. */
    getFailureDiagnostics,
    processSelectedPhoto,
    retryPhotoStages,
  };
}
