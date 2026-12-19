'use client';

import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { createExternalStore } from '@/lib/externalStore';

/** Plain device-level key, matching the install-banner and geo-notice dismissal pattern. */
const FEED_TIP_DISMISSED_KEY = 'civicreporter_feed_tip_dismissed_v1';

interface FeedTipState {
  isHydrated: boolean;
  isDismissed: boolean;
}

const SERVER_SNAPSHOT: FeedTipState = { isHydrated: false, isDismissed: false };
const feedTipStore = createExternalStore<FeedTipState>(SERVER_SNAPSHOT);
let hydrated = false;

function readDismissedFlag(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(FEED_TIP_DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
}

function writeDismissedFlag(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(FEED_TIP_DISMISSED_KEY, '1');
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

/**
 * Dismissal state for the text-only feed tip under the filters panel. Mirrors
 * `useInstallBanner`: the note renders only after hydration (no SSR flash) and "Got it"
 * persists across sessions so it is never shown again.
 */
export function useFeedTipNote() {
  const state = useSyncExternalStore(
    feedTipStore.subscribe,
    feedTipStore.getSnapshot,
    feedTipStore.getServerSnapshot
  );

  useEffect(() => {
    if (hydrated) return;
    hydrated = true;
    feedTipStore.update((current) => ({
      ...current,
      isHydrated: true,
      isDismissed: readDismissedFlag(),
    }));
  }, []);

  const dismissNote = useCallback(() => {
    writeDismissedFlag();
    feedTipStore.update((current) => ({ ...current, isDismissed: true }));
  }, []);

  return {
    ...state,
    shouldShowNote: state.isHydrated && !state.isDismissed,
    dismissNote,
  };
}
