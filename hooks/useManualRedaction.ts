'use client';

import { useCallback, useState } from 'react';
import type { NormalizedBox } from '@/lib/photoRedaction';

/**
 * Citizen-drawn blur state, shared by the report and the fix-proof surfaces.
 *
 * The boxes are fractions of the photo, so one controller drives the editor overlay, the
 * redaction canvas and the uploaded artifact regardless of the pixels each of them holds.
 * `apply` hands the boxes back to the caller, which re-runs the ordinary upload waterfall with
 * them (`reapplyRedaction`) — the manual path is the automatic path plus a box list.
 */
export interface ManualRedactionController {
  isOpen: boolean;
  boxes: NormalizedBox[];
  hasBoxes: boolean;
  begin: () => void;
  cancel: () => void;
  add: (box: NormalizedBox) => void;
  undo: () => void;
  clear: () => void;
  /** Drops every box and closes: a newly picked photo needs a clean slate. */
  reset: () => void;
  apply: () => void;
}

export function useManualRedaction(
  onApply: (boxes: readonly NormalizedBox[]) => void | Promise<void>
): ManualRedactionController {
  const [boxes, setBoxes] = useState<NormalizedBox[]>([]);
  const [isOpen, setIsOpen] = useState(false);

  const begin = useCallback(() => setIsOpen(true), []);
  const cancel = useCallback(() => setIsOpen(false), []);
  const add = useCallback((box: NormalizedBox) => {
    setBoxes((prev) => [...prev, box]);
  }, []);
  const undo = useCallback(() => setBoxes((prev) => prev.slice(0, -1)), []);
  const clear = useCallback(() => setBoxes([]), []);
  const reset = useCallback(() => {
    setBoxes([]);
    setIsOpen(false);
  }, []);

  const apply = useCallback(() => {
    if (boxes.length === 0) return;
    setIsOpen(false);
    void onApply(boxes);
  }, [boxes, onApply]);

  return {
    isOpen,
    boxes,
    hasBoxes: boxes.length > 0,
    begin,
    cancel,
    add,
    undo,
    clear,
    reset,
    apply,
  };
}
