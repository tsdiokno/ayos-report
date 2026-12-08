'use client';

import React, { useCallback, useMemo, useRef, useState } from 'react';
import { Check, Eraser, Undo2, X } from 'lucide-react';
import { Button } from '../Button';
import {
  containImageRect,
  toDisplayRect,
  toNormalizedBox,
  type ContainedRect,
  type DisplayRect,
} from '@/lib/photoRedaction/manualBoxes';
import type { NormalizedBox } from '@/lib/photoRedaction';

interface ManualRedactionEditorProps {
  /** Local preview of the staged photo (object URL or compressed frame). */
  previewUrl: string;
  boxes: NormalizedBox[];
  /** Optional stage hint while the pipeline re-runs with the boxes applied. */
  busy?: boolean;
  onAdd: (box: NormalizedBox) => void;
  onUndo: () => void;
  onClear: () => void;
  onApply: () => void;
  onCancel: () => void;
}

/**
 * "Blur it myself": drag over anything the detector missed.
 *
 * This is the guaranteed redaction path for plates while no license-clean plate model ships,
 * and it also covers a missed face, a house number or an ID card. The drag rectangle is mapped
 * through `lib/photoRedaction/manualBoxes` — the same pure geometry the pipeline uses — so what
 * the citizen sees boxed is exactly what `renderRedactedPhoto` blurs on the uploaded artifact.
 *
 * The preview uses a CSS backdrop blur: real shape and location, drawn by the compositor, so
 * the citizen gets an honest preview without a second canvas pipeline.
 */
export const ManualRedactionEditor: React.FC<ManualRedactionEditorProps> = ({
  previewUrl,
  boxes,
  busy = false,
  onAdd,
  onUndo,
  onClear,
  onApply,
  onCancel,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [imageSize, setImageSize] = useState<{ width: number; height: number } | null>(null);
  /** Container box captured on load: the frame for rendering the box overlays. */
  const [containerSize, setContainerSize] = useState<{ width: number; height: number } | null>(null);
  const [drag, setDrag] = useState<DisplayRect | null>(null);
  const dragStartRef = useRef<{ x: number; y: number } | null>(null);

  /** Live geometry for pointer math (event handlers only — never read during render). */
  const measureFrame = useCallback((): ContainedRect | null => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect || !rect.width || !rect.height || !imageSize) return null;
    return containImageRect(imageSize, { width: rect.width, height: rect.height });
  }, [imageSize]);

  const frame: ContainedRect | null = useMemo(() => {
    if (!imageSize || !containerSize) return null;
    return containImageRect(imageSize, containerSize);
  }, [imageSize, containerSize]);

  const handleImageLoad = (event: React.SyntheticEvent<HTMLImageElement>) => {
    setImageSize({
      width: event.currentTarget.naturalWidth,
      height: event.currentTarget.naturalHeight,
    });
    const rect = containerRef.current?.getBoundingClientRect();
    if (rect && rect.width && rect.height) {
      setContainerSize({ width: rect.width, height: rect.height });
    }
  };

  const relativePoint = (event: React.PointerEvent<HTMLDivElement>) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return null;
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (busy || !measureFrame()) return;
    const point = relativePoint(event);
    if (!point) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragStartRef.current = point;
    setDrag({ x: point.x, y: point.y, w: 0, h: 0 });
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const start = dragStartRef.current;
    if (!start) return;
    const point = relativePoint(event);
    if (!point) return;
    setDrag({ x: start.x, y: start.y, w: point.x - start.x, h: point.y - start.y });
  };

  const handlePointerUp = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      const start = dragStartRef.current;
      dragStartRef.current = null;
      setDrag(null);
      if (!start) return;
      const frame = measureFrame();
      if (!frame) return;
      const point = relativePoint(event);
      if (!point) return;
      const box = toNormalizedBox(
        { x: start.x, y: start.y, w: point.x - start.x, h: point.y - start.y },
        frame
      );
      if (box) onAdd(box);
    },
    [measureFrame, onAdd]
  );

  return (
    <div className="space-y-2">
      <div
        ref={containerRef}
        role="application"
        aria-label="Drag over faces, plates or any private detail to blur"
        className="relative w-full aspect-[16/9] rounded-xl overflow-hidden bg-stone-900 border border-stone-300 select-none touch-none"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={previewUrl}
          alt="Drag to blur private details"
          className="w-full h-full object-contain pointer-events-none"
          referrerPolicy="no-referrer"
          draggable={false}
          onLoad={handleImageLoad}
        />

        {frame &&
          boxes.map((box, index) => {
            const rect = toDisplayRect(box, frame);
            return (
              <div
                key={`${index}-${Math.round(box.x * 1000)}-${Math.round(box.y * 1000)}`}
                aria-hidden="true"
                className="absolute backdrop-blur-[6px] bg-stone-950/45 border-2 border-white/80 rounded-sm"
                style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h }}
              />
            );
          })}

        {drag && (
          <div
            aria-hidden="true"
            className="absolute border-2 border-dashed border-yellow-300 bg-yellow-200/25"
            style={{
              left: Math.min(drag.x, drag.x + drag.w),
              top: Math.min(drag.y, drag.y + drag.h),
              width: Math.abs(drag.w),
              height: Math.abs(drag.h),
            }}
          />
        )}

        {busy && (
          <div className="absolute inset-0 bg-stone-950/70 flex items-center justify-center text-stone-50 text-xs font-bold">
            Applying your blur…
          </div>
        )}
      </div>

      <p className="text-[11px] leading-snug text-stone-600">
        Drag a box over every face, plate, or private detail you can still read. Boxes stay on
        this photo for this selection.
      </p>

      <div className="flex flex-wrap items-center gap-2">
        <Button variant="default" size="sm" onClick={onApply} disabled={busy || boxes.length === 0}>
          <Check className="w-4 h-4 mr-1" />
          Apply blur
        </Button>
        <Button variant="surface" size="sm" onClick={onUndo} disabled={busy || boxes.length === 0}>
          <Undo2 className="w-4 h-4 mr-1" />
          Undo
        </Button>
        <Button variant="surface" size="sm" onClick={onClear} disabled={busy || boxes.length === 0}>
          <Eraser className="w-4 h-4 mr-1" />
          Clear
        </Button>
        <Button variant="ghost" size="sm" onClick={onCancel} disabled={busy}>
          <X className="w-4 h-4 mr-1" />
          Cancel
        </Button>
      </div>
    </div>
  );
};
