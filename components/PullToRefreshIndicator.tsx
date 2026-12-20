'use client';

import React from 'react';
import { RefreshCw } from 'lucide-react';
import { PULL_TO_REFRESH_COPY } from '@/lib/brand';
import type { PullToRefreshPhase } from '@/hooks/usePullToRefresh';

interface PullToRefreshIndicatorProps {
  phase: PullToRefreshPhase;
  pullOffsetPx: number;
}

/**
 * The pull-to-refresh reveal for the Explore feed, rendered under the filters panel
 * (`app/page.tsx`). Presentational only: the gesture lives in `hooks/usePullToRefresh.ts`.
 *
 * Collapsed and unmounted at rest (`idle` with no offset), so the Explore baselines are unchanged.
 * The reveal height is driven by the pull, snapping back with a short transition; motion is a
 * pressed/pulled feedback only (no hover styling).
 */
export const PullToRefreshIndicator: React.FC<PullToRefreshIndicatorProps> = ({
  phase,
  pullOffsetPx,
}) => {
  if (phase === 'idle' || pullOffsetPx === 0) return null;
  const isDragging = phase === 'pulling' || phase === 'armed';
  return (
    <div
      className="flex items-end justify-center overflow-hidden text-xs font-semibold text-stone-600 select-none"
      style={{
        height: `${pullOffsetPx}px`,
        transition: isDragging ? 'none' : 'height 180ms ease-out',
      }}
      aria-hidden={isDragging}
    >
      <div
        className="flex items-center gap-1.5 pb-2"
        role={isDragging ? undefined : 'status'}
        aria-live={isDragging ? undefined : 'polite'}
      >
        <RefreshCw
          className={`w-3.5 h-3.5 text-yellow-600 shrink-0 ${phase === 'refreshing' ? 'animate-spin' : ''}`}
          aria-hidden="true"
        />
        <span>{PULL_TO_REFRESH_COPY[phase]}</span>
      </div>
    </div>
  );
};
