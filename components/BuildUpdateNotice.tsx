'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Button } from './Button';
import { APP_NAME } from '@/lib/brand';
import { BUILD_ID } from '@/lib/buildInfo';
import { BUILD_CHECK_MIN_INTERVAL_MS, BUILD_CHECK_TIMEOUT_MS } from '@/lib/constants';
import { withTimeout } from '@/lib/asyncTimeout';

/**
 * One-tap escape from a stale build.
 *
 * A tab or installed app that stays alive across a deploy keeps the old build's chunk names. Its
 * already-loaded views keep working (they are in memory, and `/_next/static/*` is immutable), but
 * any view it has not opened yet is a chunk the server no longer has — which is why a single tap
 * could fail while everything else looked fine. Comparing this bundle's `BUILD_ID` with the live
 * `/api/health` build is cheaper than waiting for that to happen: the notice arrives before the
 * citizen reaches the broken view.
 *
 * Fail-open and bounded: the check runs at most once per `BUILD_CHECK_MIN_INTERVAL_MS`, is raced
 * against `BUILD_CHECK_TIMEOUT_MS`, and a failed or unreadable check simply shows nothing.
 */
export const BuildUpdateNotice: React.FC = () => {
  const [isStale, setIsStale] = useState(false);

  useEffect(() => {
    let lastCheckedAt = 0;
    let disposed = false;

    const check = async (): Promise<void> => {
      if (disposed || document.visibilityState === 'hidden') return;
      const now = Date.now();
      if (now - lastCheckedAt < BUILD_CHECK_MIN_INTERVAL_MS) return;
      lastCheckedAt = now;

      const outcome = await withTimeout(
        fetch('/api/health', { cache: 'no-store' }).then(async (res) => {
          if (!res.ok) return null;
          return (await res.json().catch(() => null)) as { build?: unknown } | null;
        }),
        BUILD_CHECK_TIMEOUT_MS
      );

      const deployedBuild =
        outcome && typeof outcome.build === 'string' ? outcome.build.trim() : '';
      if (!disposed && deployedBuild && deployedBuild !== BUILD_ID) {
        setIsStale(true);
      }
    };

    void check();

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') void check();
    };
    const handleOnline = () => void check();

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('online', handleOnline);

    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('online', handleOnline);
    };
  }, []);

  const handleReload = useCallback(() => {
    window.location.reload();
  }, []);

  if (!isStale) return null;

  return (
    // `relative z-40`: the explore map view mounts a `fixed inset-0` layer inside the page's
    // `relative z-10` main, so an in-flow (z-auto) banner paints beneath that stacking context.
    // This layer sits above the map and page chrome (z-10..z-30) and below every ModalShell (z-50+).
    <div role="status" className="relative z-40 bg-yellow-100 border-b border-yellow-200">
      <div className="max-w-5xl mx-auto px-4 py-2 flex items-center justify-between gap-3">
        <p className="text-[11px] font-bold text-stone-950 leading-snug">
          A newer {APP_NAME} is available.
        </p>
        <Button variant="default" size="sm" onClick={handleReload}>
          Reload
        </Button>
      </div>
    </div>
  );
};
