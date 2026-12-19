'use client';

import React, { useState } from 'react';
import { Bookmark } from 'lucide-react';
import { ModalShell } from './ModalShell';
import { ModalHeader, ModalActions } from './ModalPrimitives';
import { Button } from './Button';
import { FILTER_PRESET_LABEL_MAX_LENGTH } from '@/lib/filterPresets';

interface SaveFilterPresetModalProps {
  isOpen: boolean;
  defaultLabel: string;
  onConfirmSave: (label: string) => void;
  onCancel: () => void;
}

export const SaveFilterPresetModal: React.FC<SaveFilterPresetModalProps> = ({
  isOpen,
  defaultLabel,
  onConfirmSave,
  onCancel,
}) => {
  const [label, setLabel] = useState(defaultLabel);
  const [prevSync, setPrevSync] = useState({ isOpen, defaultLabel });

  // Re-seed the draft label when the modal opens or the default changes.
  // Done during render (React's "adjusting state when props change" pattern)
  // instead of in an effect, so the stale label is never painted.
  if (prevSync.isOpen !== isOpen || prevSync.defaultLabel !== defaultLabel) {
    setPrevSync({ isOpen, defaultLabel });
    if (isOpen) setLabel(defaultLabel);
  }

  const trimmedLabel = label.trim();

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onCancel}
      maxWidthClass="sm:max-w-sm"
      ariaLabelledBy="save-filter-preset-title"
      zIndexClass="z-[60]"
      captureEscape
    >
      <ModalHeader onClose={onCancel}>
        <div className="flex items-center gap-2 text-xs font-bold text-stone-700">
          <Bookmark className="w-4 h-4 text-yellow-600 fill-yellow-400" />
          <span>Saved Views</span>
        </div>
      </ModalHeader>

      <form
        className="p-5 space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (trimmedLabel) onConfirmSave(trimmedLabel);
        }}
      >
        <div className="space-y-1.5">
          <h2 id="save-filter-preset-title" className="text-lg font-black text-stone-950 leading-snug">
            Save this view?
          </h2>
          <p className="text-xs text-stone-700 leading-relaxed">
            Saved views appear in the Feed menu so you can reapply these filters later.
          </p>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="save-filter-preset-name" className="text-[11px] font-bold text-stone-700">
            View name
          </label>
          <input
            id="save-filter-preset-name"
            type="text"
            value={label}
            maxLength={FILTER_PRESET_LABEL_MAX_LENGTH}
            onChange={(e) => setLabel(e.target.value)}
            className="w-full h-11 px-3 filter-control-text bg-stone-100 border border-stone-200 rounded-xl text-stone-950 focus:outline-none focus:border-yellow-400 focus:bg-stone-50 transition-colors font-medium"
          />
        </div>

        <ModalActions>
          <Button variant="default" size="md" onClick={onCancel} className="flex-1 filter-control-text text-stone-800 whitespace-nowrap">
            Cancel
          </Button>
          <Button
            variant="positive"
            size="md"
            type="submit"
            disabled={!trimmedLabel}
            className="flex-1 filter-control-text whitespace-nowrap"
          >
            Save view
          </Button>
        </ModalActions>
      </form>
    </ModalShell>
  );
};
