'use client';

import { useEffect } from 'react';
import { syncReportsFromServer } from '@/lib/storage';

/** Authoritative re-sync runs at most once per window, however often focus fires. */
const MIN_REFRESH_INTERVAL_MS = 30_000;

/**
 * Keeps the reports cache current while the app stays open.
 *
 * A report written elsewhere only becomes visible once this client re-reads the authoritative
 * snapshot: the local database is a cache, and the CDN feed document can be minutes behind
 * (it is edge-cached). Installed web apps and long-lived tabs never remounted, so they never
 * refreshed — which made a server-confirmed report look like it had never been posted.
 */
export function useFeedRefresh(): void {
  useEffect(() => {
    if (typeof window === 'undefined') return;

    let lastRunAt = 0;
    let inFlight = false;

    const refresh = (options: { authoritative: boolean }) => {
      if (document.visibilityState === 'hidden') return;
      const now = Date.now();
      if (inFlight || now - lastRunAt < MIN_REFRESH_INTERVAL_MS) return;
      inFlight = true;
      lastRunAt = now;
      void syncReportsFromServer(options).finally(() => {
        inFlight = false;
      });
    };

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
    };
  }, []);
}
