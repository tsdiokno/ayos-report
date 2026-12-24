'use client';

import React from 'react';
import { FeedActionTip } from './FeedActionTip';
import { Button } from './Button';
import { SurfaceCard } from './SurfaceCard';

interface FeedTipNoteProps {
  isVisible: boolean;
  onDismiss: () => void;
  /**
   * `note` is the text-only line under the filters panel (list view, page background).
   * `card` is the same sentence on its own `SurfaceCard` for the full-viewport map view,
   * where bare text over map tiles is unreadable.
   */
  variant?: 'note' | 'card';
}

/**
 * The onboarding note under the filters panel, shown on the explore tab from first use until
 * "Got it" persists the dismissal (`hooks/useFeedTipNote.ts`). When no report list is rendered,
 * `ExploreEmptyState` shows the same sentence inside its placeholder card as well.
 */
export const FeedTipNote: React.FC<FeedTipNoteProps> = ({
  isVisible,
  onDismiss,
  variant = 'note',
}) => {
  if (!isVisible) return null;

  if (variant === 'card') {
    return (
      <SurfaceCard as="section" padding="sm">
        <div className="flex items-center gap-3">
          <p
            role="note"
            aria-label="Feed tip"
            className="flex-1 min-w-0 text-left text-xs text-stone-700 leading-relaxed"
          >
            <FeedActionTip />
          </p>
          <Button
            variant="subtle"
            size="xs"
            onClick={onDismiss}
            className="shrink-0 whitespace-nowrap"
          >
            Got it
          </Button>
        </div>
      </SurfaceCard>
    );
  }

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
