'use client';

import React, { useEffect, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { ModalShell } from './ModalShell';
import { ModalHeader, ModalActions } from './ModalPrimitives';
import { Button } from './Button';
import { DELETE_FILTER_PRESET_COOLDOWN_SECONDS } from '@/lib/constants';

interface DeleteFilterPresetModalProps {
  isOpen: boolean;
  presetLabel: string;
  onConfirmDelete: () => void;
  onCancel: () => void;
}

export const DeleteFilterPresetModal: React.FC<DeleteFilterPresetModalProps> = ({
  isOpen,
  presetLabel,
  onConfirmDelete,
  onCancel,
}) => {
  const [secondsLeft, setSecondsLeft] = useState(DELETE_FILTER_PRESET_COOLDOWN_SECONDS);

  // The parent mounts this modal only while it is open, so each open starts a fresh countdown.
  useEffect(() => {
    if (!isOpen) return;
    const intervalId = setInterval(() => {
      setSecondsLeft((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => clearInterval(intervalId);
  }, [isOpen]);

  const isConfirmEnabled = secondsLeft === 0;

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onCancel}
      maxWidthClass="sm:max-w-sm"
      ariaLabelledBy="delete-filter-preset-title"
      zIndexClass="z-[60]"
      captureEscape
    >
      <ModalHeader onClose={onCancel}>
        <div className="flex items-center gap-2 text-xs font-bold text-stone-700">
          <Trash2 className="w-4 h-4 text-red-600" />
          <span>Saved Views</span>
        </div>
      </ModalHeader>

      <div className="p-5 space-y-4">
        <div className="space-y-1.5">
          <h2 id="delete-filter-preset-title" className="text-lg font-black text-stone-950 leading-snug">
            Delete this view?
          </h2>
          <p className="text-xs font-semibold text-stone-700 line-clamp-2 leading-relaxed">
            {presetLabel}
          </p>
          <p className="text-xs text-stone-700 pt-1 leading-relaxed">
            This saved view will be removed from the Feed menu. The reports themselves are not affected.
          </p>
        </div>

        <ModalActions>
          <Button
            variant="default"
            size="md"
            onClick={onCancel}
            className="flex-1 text-stone-800 whitespace-nowrap"
          >
            Cancel
          </Button>
          <Button
            variant="danger"
            size="md"
            onClick={onConfirmDelete}
            disabled={!isConfirmEnabled}
            className="flex-1 whitespace-nowrap"
            aria-live="polite"
          >
            {isConfirmEnabled ? 'Delete view' : `Delete view (${secondsLeft})`}
          </Button>
        </ModalActions>
      </div>
    </ModalShell>
  );
};
