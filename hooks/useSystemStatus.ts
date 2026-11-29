'use client';

import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { DEFAULT_SYSTEM_LIMITS } from '@/lib/constants';
import { createExternalStore } from '@/lib/externalStore';
import type { SystemStatusResponse } from '@/lib/types';

const DEFAULT_STATUS: SystemStatusResponse = {
  canSubmit: true,
  readOnly: false,
  limits: { ...DEFAULT_SYSTEM_LIMITS },
};

const systemStatusStore = createExternalStore<SystemStatusResponse>(DEFAULT_STATUS);
let inflightRefresh: Promise<SystemStatusResponse> | null = null;

export function markSystemQuotaReached(reason?: string): void {
  systemStatusStore.update((current) => ({
    ...current,
    canSubmit: false,
    readOnly: true,
    throttleStage: 'read_only',
    reason:
      reason ||
      current.reason ||
      'Submissions are currently paused while traffic cools down. Public map browsing remains online.',
  }));
}

export async function refreshSystemStatus(): Promise<SystemStatusResponse> {
  if (typeof window === 'undefined') return systemStatusStore.getSnapshot();
  if (inflightRefresh) return inflightRefresh;

  inflightRefresh = fetch('/api/system-status', { cache: 'default' })
    .then(async (res) => {
      if (!res.ok) return systemStatusStore.getSnapshot();
      const data = (await res.json()) as Partial<SystemStatusResponse>;
      if (typeof data.canSubmit === 'boolean') {
        systemStatusStore.update((current) => ({
          canSubmit: data.canSubmit as boolean,
          readOnly: Boolean(data.readOnly ?? !data.canSubmit),
          throttleStage: data.throttleStage ?? (data.canSubmit ? 'normal' : 'read_only'),
          reason: data.reason,
          code: data.code,
          dailyReportsCount: data.dailyReportsCount,
          storageBytesUsed: data.storageBytesUsed,
          spikeSignals: data.spikeSignals,
          limits: data.limits || current.limits,
        }));
      }
      return systemStatusStore.getSnapshot();
    })
    .catch(() => systemStatusStore.getSnapshot())
    .finally(() => {
      inflightRefresh = null;
    });

  return inflightRefresh;
}

/**
 * Shared client hook polling `/api/system-status` on mount & window focus
 * so scaling limit increases propagate to active users within ~15 seconds.
 */
export function useSystemStatus() {
  const status = useSyncExternalStore(
    systemStatusStore.subscribe,
    systemStatusStore.getSnapshot,
    systemStatusStore.getServerSnapshot
  );

  useEffect(() => {
    void refreshSystemStatus();
    const handleFocus = () => {
      void refreshSystemStatus();
    };
    window.addEventListener('focus', handleFocus);
    return () => {
      window.removeEventListener('focus', handleFocus);
    };
  }, []);

  const refresh = useCallback(() => refreshSystemStatus(), []);

  return {
    ...status,
    refreshSystemStatus: refresh,
  };
}
