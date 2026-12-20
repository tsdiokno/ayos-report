'use client';

import { useCallback, useEffect, useRef } from 'react';
import { syncReportsFromServer } from '@/lib/storage';

/** Authoritative re-sync runs at most once per window, however often focus fires. */
const MIN_REFRESH_INTERVAL_MS = 30_000;

export interface FeedRefreshControls {
  /**
   * Manual authoritative re-sync (pull-to-refresh). It bypasses the focus throttle — a gesture
   * must do something even right after a focus refresh — but shares the in-flight promise, so a
   * pull never stacks a second fetch and resolves only when the sync settles.
   */
  refreshFeedNow: () => Promise<void>;
}

/**
 * Keeps the reports cache current while the app stays open.
 *
 * A report written elsewhere only becomes visible once this client re-reads the authoritative
 * snapshot: the local database is a cache, and the CDN feed document can be minutes behind
 * (it is edge-cached). Installed web apps and long-lived tabs never remounted, so they never
 * refreshed — which made a server-confirmed report look like it had never been posted.
 */
export function useFeedRefresh(): FeedRefreshControls {
  const refreshNowRef = useRef<() => Promise<void>>(() => Promise.resolve());

  useEffect(() => {
    if (typeof window === 'undefined') return;

    let lastRunAt = 0;
    let inFlightPromise: Promise<void> | null = null;

    const runSync = (options: { authoritative: boolean }): Promise<void> => {
      if (inFlightPromise) return inFlightPromise;
      lastRunAt = Date.now();
      inFlightPromise = syncReportsFromServer(options).finally(() => {
        inFlightPromise = null;
      });
      return inFlightPromise;
    };

    const refresh = (options: { authoritative: boolean }) => {
      if (document.visibilityState === 'hidden') return;
      const now = Date.now();
      if (inFlightPromise || now - lastRunAt < MIN_REFRESH_INTERVAL_MS) return;
      void runSync(options);
    };

    refreshNowRef.current = () => runSync({ authoritative: true });

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') refresh({ authoritative: true });
    };
    const handleFocus = () => refresh({ authoritative: true });
    const handleOnline = () => refresh({ authoritative: true });

    // First paint reads the cheap edge-cached feed; reconcile with the live database right
    // after, so a stale document can never outlive the initial load.
    const initialTimer = window.setTimeout(() => refresh({ authoritative: true }), 1_200);

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('focus', handleFocus);
    window.addEventListener('online', handleOnline);

    return () => {
      window.clearTimeout(initialTimer);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('focus', handleFocus);
      window.removeEventListener('online', handleOnline);
      refreshNowRef.current = () => Promise.resolve();
    };
  }, []);

  const refreshFeedNow = useCallback(() => refreshNowRef.current(), []);

  return { refreshFeedNow };
}
