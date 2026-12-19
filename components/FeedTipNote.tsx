'use client';

import React from 'react';
import { FeedActionTip } from './FeedActionTip';
import { Button } from './Button';

interface FeedTipNoteProps {
  isVisible: boolean;
  onDismiss: () => void;
}

/**
 * The text-only (not a card) onboarding note under the filters panel, shown on the explore
 * tab from first use until "Got it" persists the dismissal (`hooks/useFeedTipNote.ts`). When
 * no report list is rendered, `ExploreEmptyState` shows the same sentence inside its
 * placeholder card as well.
 */
export const FeedTipNote: React.FC<FeedTipNoteProps> = ({ isVisible, onDismiss }) => {
  if (!isVisible) return null;
  return (
    <p
      role="note"
      aria-label="Feed tip"
      className="px-3 sm:px-0 text-center text-xs text-stone-600 leading-relaxed"
    >
      <FeedActionTip />{' '}
      <Button
        variant="link"
        size="inline"
        onClick={onDismiss}
        className="text-[11px] font-semibold text-stone-500 underline underline-offset-2 px-1 py-1"
      >
        Got it
      </Button>
    </p>
  );
};
