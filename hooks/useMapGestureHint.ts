import { useCallback, useEffect, useRef, useState } from 'react';
import { MAP_GESTURE_HINT_VISIBLE_MS } from '@/lib/constants';
import { resolveMapGestureHint, type MapGestureBlockedReason } from '@/hooks/useLeafletMap';

/**
 * Transient cooperative-gesture guidance for a map surface.
 *
 * The map only tells the citizen what to do when it actually blocks a page scroll, and the hint
 * clears itself after `MAP_GESTURE_HINT_VISIBLE_MS`. Wire `onBlocked` into
 * `attachCooperativeGestures` and render `message` through `components/map/MapGestureHint.tsx`.
 */
export function useMapGestureHint(): {
  message: string | null;
  onBlocked: (reason: MapGestureBlockedReason) => void;
} {
  const [message, setMessage] = useState<string | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const onBlocked = useCallback((reason: MapGestureBlockedReason) => {
    setMessage(resolveMapGestureHint(reason));
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      setMessage(null);
    }, MAP_GESTURE_HINT_VISIBLE_MS);
  }, []);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  return { message, onBlocked };
}
