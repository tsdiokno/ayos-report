'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { compressImage, CompressionResult } from '@/lib/imageCompressor';
import {
  HEIC_DECODE_FAILED_MESSAGE,
  IMAGE_UPLOAD_MAX_PX,
  IMAGE_UPLOAD_QUALITY,
  MAX_PRESIGN_IMAGE_BYTES,
} from '@/lib/constants';
import { checkCanvasBlankOrDummy } from '@/lib/moderation/image/canvasBlankCheck';
import { classifyImageWithLazyClip } from '@/lib/moderation/image/clipClassifier';
import { extractPhotoCaptureMeta, type PhotoCaptureMeta } from '@/lib/photoCaptureMeta';
import { prepareDecodablePhoto } from '@/lib/photoDecode';

import type { ModerationErrorCode } from '@/lib/moderation/types';

export type PhotoPipelineStage = 'stage1_quality' | 'stage1_clip';

export interface PhotoRejectionMeta {
  stage: PhotoPipelineStage;
  code?: ModerationErrorCode;
}

interface ProcessPhotoCallbacks {
  onBeforeProcess?: () => void;
  onRejected: (message: string, meta?: PhotoRejectionMeta) => void;
  onCompressed: (
    compressed: CompressionResult,
    selectionId: number,
    isCurrent: () => boolean,
    clipChecked: boolean,
    captureMeta: PhotoCaptureMeta
  ) => Promise<void> | void;
  onError?: (err: unknown) => void;
}

export function usePhotoUploadPipeline() {
  const selectionIdRef = useRef(0);
  const objectUrlRef = useRef<string | null>(null);
  const [isCompressing, setIsCompressing] = useState(false);
  /** True while a HEIC/HEIF selection is being made readable (wasm decoder). */
  const [isPreparingImage, setIsPreparingImage] = useState(false);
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
   * Strict sequential photo waterfall (contract — do not reorder):
   * 0. EXIF/container read from the ORIGINAL file (stage 0, before any re-encode)
   * 0.5 HEIC/HEIF pixels made readable when the browser cannot decode them
   * 1a. Canvas blank/dummy check
   * 1b. WebP compression & resize, size-bounded; EXIF is stripped here
   * 1c. Lazy client-side CLIP classification on the bounded analysis frame
   * Stops immediately on rejection BEFORE invoking onCompressed (preventing any R2 or AI call).
   *
   * Stage 0 must stay first: the transcode re-encodes the pixels, so EXIF/GPS and the
   * original byte size are only recoverable from the untouched selection.
   *
   * The local preview mounts synchronously from an object URL so the user sees their
   * photo while the rest of the pipeline runs, and switches to the exact compressed
   * bytes once compression finishes.
   */
  const processSelectedPhoto = async (file: File, callbacks: ProcessPhotoCallbacks) => {
    const selectionId = ++selectionIdRef.current;
    const isCurrent = () => selectionIdRef.current === selectionId;

    setClientClipChecked(false);
    setIsCompressing(true);
    revokePendingObjectUrl();
    objectUrlRef.current = URL.createObjectURL(file);
    setPreviewUrl(objectUrlRef.current);
    callbacks.onBeforeProcess?.();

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
      setIsPreparingImage(false);

      if (!prepared.ok) {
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

      const compressed = await compressImage(stage1File, IMAGE_UPLOAD_MAX_PX, IMAGE_UPLOAD_QUALITY, {
        originalSizeBytes: prepared.originalSizeBytes,
      });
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

      await callbacks.onCompressed(compressed, selectionId, isCurrent, didClipCheck, captureMeta);
    } catch (err) {
      if (isCurrent()) {
        replacePreview('');
        callbacks.onError?.(err);
      }
    } finally {
      if (isCurrent()) {
        setIsCompressing(false);
        setIsPreparingImage(false);
        setIsModeratingPhoto(false);
      }
    }
  };

  return {
    isCompressing,
    isPreparingImage,
    isModeratingPhoto,
    clientClipChecked,
    setClientClipChecked,
    previewUrl,
    replacePreview,
    invalidatePendingPhoto,
    processSelectedPhoto,
  };
}
