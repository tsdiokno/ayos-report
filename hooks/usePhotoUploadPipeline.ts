'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { compressImage, CompressionResult } from '@/lib/imageCompressor';
import {
  IMAGE_UPLOAD_MAX_PX,
  IMAGE_UPLOAD_QUALITY,
  MAX_PRESIGN_IMAGE_BYTES,
} from '@/lib/constants';
import { checkCanvasBlankOrDummy } from '@/lib/moderation/image/canvasBlankCheck';
import { classifyImageWithLazyClip } from '@/lib/moderation/image/clipClassifier';
import { extractPhotoCaptureMeta, type PhotoCaptureMeta } from '@/lib/photoCaptureMeta';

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
   * 1a. Canvas blank/dummy check
   * 1b. WebP compression & resize, size-bounded; EXIF is stripped here
   * 1c. Lazy client-side CLIP classification on the bounded analysis frame
   * Stops immediately on rejection BEFORE invoking onCompressed (preventing any R2 or AI call).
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

      const blankCheck = await checkCanvasBlankOrDummy(file);
      if (!isCurrent()) return;

      if (!blankCheck.ok) {
        replacePreview('');
        callbacks.onRejected(blankCheck.message, {
          stage: 'stage1_quality',
          code: blankCheck.code,
        });
        return;
      }

      const compressed = await compressImage(file, IMAGE_UPLOAD_MAX_PX, IMAGE_UPLOAD_QUALITY);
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
        setIsModeratingPhoto(false);
      }
    }
  };

  return {
    isCompressing,
    isModeratingPhoto,
    clientClipChecked,
    setClientClipChecked,
    previewUrl,
    replacePreview,
    invalidatePendingPhoto,
    processSelectedPhoto,
  };
}
