'use client';

import { useRef, useState } from 'react';
import { compressImage, CompressionResult } from '@/lib/imageCompressor';
import { IMAGE_UPLOAD_MAX_PX, IMAGE_UPLOAD_QUALITY } from '@/lib/constants';
import { checkCanvasBlankOrDummy } from '@/lib/moderation/image/canvasBlankCheck';
import { classifyImageWithLazyClip } from '@/lib/moderation/image/clipClassifier';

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
    clipChecked: boolean
  ) => Promise<void> | void;
  onError?: (err: unknown) => void;
}

export function usePhotoUploadPipeline() {
  const selectionIdRef = useRef(0);
  const [isCompressing, setIsCompressing] = useState(false);
  const [isModeratingPhoto, setIsModeratingPhoto] = useState(false);
  const [clientClipChecked, setClientClipChecked] = useState(false);

  const invalidatePendingPhoto = () => {
    selectionIdRef.current += 1;
    setIsCompressing(false);
    setIsModeratingPhoto(false);
    setClientClipChecked(false);
  };

  /**
   * Strict sequential Stage 1 waterfall:
   * 1. Canvas blank/dummy check
   * 2. WebP compression & EXIF strip
   * 3. Lazy client-side CLIP classification
   * Stops immediately on rejection BEFORE invoking onCompressed (preventing any R2 or AI call).
   */
  const processSelectedPhoto = async (file: File, callbacks: ProcessPhotoCallbacks) => {
    const selectionId = ++selectionIdRef.current;
    const isCurrent = () => selectionIdRef.current === selectionId;

    setClientClipChecked(false);
    setIsCompressing(true);
    callbacks.onBeforeProcess?.();

    try {
      const blankCheck = await checkCanvasBlankOrDummy(file);
      if (!isCurrent()) return;

      if (!blankCheck.ok) {
        callbacks.onRejected(blankCheck.message, {
          stage: 'stage1_quality',
          code: blankCheck.code,
        });
        return;
      }

      const compressed = await compressImage(file, IMAGE_UPLOAD_MAX_PX, IMAGE_UPLOAD_QUALITY);
      if (!isCurrent()) return;

      setIsCompressing(false);
      setIsModeratingPhoto(true);

      const clipResult = await classifyImageWithLazyClip(
        compressed.moderationDataUrl || compressed.dataUrl
      );
      if (!isCurrent()) return;

      if (!clipResult.ok) {
        setClientClipChecked(false);
        setIsModeratingPhoto(false);
        callbacks.onRejected(clipResult.message, {
          stage: 'stage1_clip',
          code: clipResult.code,
        });
        return;
      }

      const didClipCheck = Boolean(clipResult.ok && !clipResult.skippedFallback);
      setClientClipChecked(didClipCheck);

      await callbacks.onCompressed(compressed, selectionId, isCurrent, didClipCheck);
    } catch (err) {
      if (isCurrent()) {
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
    invalidatePendingPhoto,
    processSelectedPhoto,
  };
}
