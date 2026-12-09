'use client';

import React from 'react';

interface MapGestureHintProps {
  /** `null` hides the hint. Copy comes from `resolveMapGestureHint` in `hooks/useLeafletMap.ts`. */
  message: string | null;
  /** Positioning utilities for the wrapper (its own position/inset/z). */
  className?: string;
}

/**
 * Transient guidance shown when a cooperative map blocks a page-scroll gesture.
 *
 * Presentational only: the owning map decides *when* a gesture was blocked
 * (`attachCooperativeGestures` → `onBlocked`) and how long the hint stays up
 * (`MAP_GESTURE_HINT_VISIBLE_MS`). It never takes pointer events, so it can sit over the map
 * without stealing the tap that places a pin, and it fades with `transition-opacity` because no
 * animate plugin is installed (the `animate-in`/`fade-in` utilities used elsewhere are inert).
 */
export const MapGestureHint: React.FC<MapGestureHintProps> = ({ message, className = '' }) => (
  <div
    aria-hidden={message ? undefined : true}
    className={`pointer-events-none absolute z-[450] flex justify-center transition-opacity duration-200 ${
      message ? 'opacity-100' : 'opacity-0'
    } ${className}`}
  >
    {message ? (
      <span
        role="status"
        className="bg-stone-950/85 backdrop-blur-xs text-stone-50 text-[10px] font-semibold px-2.5 py-1 rounded-lg shadow-sm text-center"
      >
        {message}
      </span>
    ) : null}
  </div>
);
