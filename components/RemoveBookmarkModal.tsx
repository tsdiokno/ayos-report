'use client';

import React from 'react';
import { Bookmark } from 'lucide-react';
import { ModalShell } from './ModalShell';
import { ModalHeader } from './ModalPrimitives';
import { Button } from './Button';

interface RemoveBookmarkModalProps {
  isOpen: boolean;
  reportTitle: string;
  onConfirmRemove: () => void;
  onCancel: () => void;
}

export const RemoveBookmarkModal: React.FC<RemoveBookmarkModalProps> = ({
  isOpen,
  reportTitle,
  onConfirmRemove,
  onCancel,
}) => {
  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onCancel}
      maxWidthClass="sm:max-w-sm"
      ariaLabelledBy="remove-bookmark-title"
    >
        <ModalHeader onClose={onCancel}>
          <div className="flex items-center gap-2 text-xs font-bold text-stone-700">
            <Bookmark className="w-4 h-4 text-yellow-600 fill-yellow-400" />
            <span>Saved Reports</span>
          </div>
        </ModalHeader>

        <div className="p-5 space-y-4">
          <div className="space-y-1.5">
            <h2 id="remove-bookmark-title" className="text-lg font-black text-stone-950 leading-snug">
              Remove from Saved?
            </h2>
            <p className="text-xs font-semibold text-stone-700 line-clamp-2 leading-relaxed">
              {reportTitle}
            </p>
            <p className="text-xs text-stone-700 pt-1 leading-relaxed">
              This report will no longer appear in your Saved list. You can bookmark it again anytime from the feed.
            </p>
          </div>

          <div className="flex items-center gap-2.5 pt-1">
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
              onClick={onConfirmRemove}
              className="flex-1 whitespace-nowrap"
            >
              Remove
            </Button>
          </div>
        </div>
    </ModalShell>
  );
};
