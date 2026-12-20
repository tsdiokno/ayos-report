'use client';

import { useEffect, useRef, useState, type RefObject } from 'react';
import {
  PULL_TO_REFRESH_DAMPING,
  PULL_TO_REFRESH_DRAG_START_PX,
  PULL_TO_REFRESH_INDICATOR_OFFSET_PX,
  PULL_TO_REFRESH_MAX_PULL_PX,
  PULL_TO_REFRESH_RESULT_HOLD_MS,
  PULL_TO_REFRESH_THRESHOLD_PX,
} from '@/lib/constants';

export type PullToRefreshPhase = 'idle' | 'pulling' | 'armed' | 'refreshing' | 'done' | 'failed';

export interface UsePullToRefreshOptions {
  /**
   * False disables the gesture entirely — the map view owns touch there (Leaflet's cooperative
   * gestures), and an inactive tab has no host element to listen on.
   */
  enabled: boolean;
  /** Runs the refresh; resolves `true` when the indicator should settle as done. */
  onRefresh: () => Promise<boolean>;
}

export interface UsePullToRefreshResult {
  /** Attach to the host element that sits below the filters component. */
  hostRef: RefObject<HTMLDivElement | null>;
  /** Current reveal height of the indicator in px. */
  pullOffsetPx: number;
  phase: PullToRefreshPhase;
}

/**
 * Pull-to-refresh for the content under the Explore filters.
 *
 * Why it exists: a refresh gesture that reloaded the document would lose the geolocation grant
 * on iOS Safari, so the gesture refreshes in place instead (`app/page.tsx` re-syncs the feed and,
 * on Near Me, asks for a brand-new device fix with `maximumAge: 0`). While armed, the move handler
 * is non-passive and calls `preventDefault()` so the browser neither scrolls the page back nor runs
 * its own pull-to-refresh reload.
 *
 * The gesture arms only when: single touch, the touch starts inside the host (so the filter bar
 * itself never drags), the page is already at the top, the drag is downward and vertical (a
 * horizontal swipe belongs to the browser), and the target is not inside a dialog (ModalShell's
 * backdrop owns touches while a modal is open). Everything else passes through untouched.
 */
export function usePullToRefresh({
  enabled,
  onRefresh,
}: UsePullToRefreshOptions): UsePullToRefreshResult {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [pullOffsetPx, setPullOffsetPx] = useState(0);
  const [phase, setPhase] = useState<PullToRefreshPhase>('idle');
  const onRefreshRef = useRef(onRefresh);
  const isRefreshingRef = useRef(false);
  const aliveRef = useRef(true);
  const resultTimerRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    onRefreshRef.current = onRefresh;
  }, [onRefresh]);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      if (resultTimerRef.current !== undefined) window.clearTimeout(resultTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const host = hostRef.current;
    if (!host || !enabled) return;

    let active = false;
    let armed = false;
    let startX = 0;
    let startY = 0;
    let offset = 0;

    const clearGesture = () => {
      active = false;
      armed = false;
      offset = 0;
    };

    const handleTouchStart = (event: TouchEvent) => {
      if (isRefreshingRef.current) return;
      if (event.touches.length !== 1) return;
      if (window.scrollY > 0) return;
      const target = event.target as Element | null;
      if (target && typeof target.closest === 'function' && target.closest('[role="dialog"]')) {
        return;
      }
      const touch = event.touches[0];
      startX = touch.clientX;
      startY = touch.clientY;
      active = true;
      armed = false;
      offset = 0;
      // A new touch during the settled-copy hold cancels the collapse timer so it can never reset
      // an in-progress pull; the next 8 px decides whether this is a pull or a plain tap/scroll.
      if (resultTimerRef.current !== undefined) {
        window.clearTimeout(resultTimerRef.current);
        resultTimerRef.current = undefined;
      }
      setPullOffsetPx(0);
      setPhase((prev) =>
        prev === 'done' || prev === 'failed' || prev === 'pulling' || prev === 'armed'
          ? 'idle'
          : prev
      );
    };

    const handleTouchMove = (event: TouchEvent) => {
      if (!active || event.touches.length !== 1) return;
      const touch = event.touches[0];
      const dx = touch.clientX - startX;
      const dy = touch.clientY - startY;
      if (!armed) {
        // A horizontal swipe is the browser's; an upward drag is a normal scroll.
        if (Math.abs(dx) > Math.abs(dy)) {
          clearGesture();
          return;
        }
        if (dy < PULL_TO_REFRESH_DRAG_START_PX) return;
        armed = true;
      }
      // The pull is ours now: stop page bounce and the browser's own pull-to-refresh reload.
      if (event.cancelable) event.preventDefault();
      offset = Math.min(
        PULL_TO_REFRESH_MAX_PULL_PX,
        (dy - PULL_TO_REFRESH_DRAG_START_PX) * PULL_TO_REFRESH_DAMPING
      );
      setPullOffsetPx(offset);
      setPhase(offset >= PULL_TO_REFRESH_THRESHOLD_PX ? 'armed' : 'pulling');
    };

    const handleTouchEnd = (event: TouchEvent) => {
      if (!active) return;
      const triggered =
        event.type === 'touchend' && armed && offset >= PULL_TO_REFRESH_THRESHOLD_PX;
      clearGesture();
      if (!triggered) {
        setPullOffsetPx(0);
        setPhase((prev) => (prev === 'pulling' || prev === 'armed' ? 'idle' : prev));
        return;
      }
      isRefreshingRef.current = true;
      setPhase('refreshing');
      setPullOffsetPx(PULL_TO_REFRESH_INDICATOR_OFFSET_PX);
      void onRefreshRef
        .current()
        .catch(() => false)
        .then((ok) => {
          isRefreshingRef.current = false;
          if (!aliveRef.current) return;
          // Hold the settled copy on screen for `RESULT_HOLD`, then collapse.
          setPhase(ok ? 'done' : 'failed');
          setPullOffsetPx(PULL_TO_REFRESH_INDICATOR_OFFSET_PX);
          if (resultTimerRef.current !== undefined) window.clearTimeout(resultTimerRef.current);
          resultTimerRef.current = window.setTimeout(() => {
            if (!aliveRef.current) return;
            setPullOffsetPx(0);
            setPhase('idle');
          }, PULL_TO_REFRESH_RESULT_HOLD_MS);
        });
    };

    host.addEventListener('touchstart', handleTouchStart, { passive: true });
    host.addEventListener('touchmove', handleTouchMove, { passive: false });
    host.addEventListener('touchend', handleTouchEnd);
    host.addEventListener('touchcancel', handleTouchEnd);

    return () => {
      host.removeEventListener('touchstart', handleTouchStart);
      host.removeEventListener('touchmove', handleTouchMove);
      host.removeEventListener('touchend', handleTouchEnd);
      host.removeEventListener('touchcancel', handleTouchEnd);
    };
  }, [enabled]);

  return { hostRef, pullOffsetPx, phase };
}
