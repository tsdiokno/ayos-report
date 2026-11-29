'use client';

import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { DEFAULT_SYSTEM_LIMITS } from '@/lib/constants';
import type { SystemStatusResponse } from '@/lib/types';

const DEFAULT_STATUS: SystemStatusResponse = {
  canSubmit: true,
  readOnly: false,
  limits: { ...DEFAULT_SYSTEM_LIMITS },
};

let currentStatus: SystemStatusResponse = DEFAULT_STATUS;
let inflightRefresh: Promise<SystemStatusResponse> | null = null;
const listeners = new Set<() => void>();

function emitChange(): void {
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): SystemStatusResponse {
  return currentStatus;
}

function getServerSnapshot(): SystemStatusResponse {
  return DEFAULT_STATUS;
}

export function markSystemQuotaReached(reason?: string): void {
  currentStatus = {
    ...currentStatus,
    canSubmit: false,
    readOnly: true,
    throttleStage: 'read_only',
    reason:
      reason ||
      currentStatus.reason ||
      'Submissions are currently paused while traffic cools down. Public map browsing remains online.',
  };
  emitChange();
}

export async function refreshSystemStatus(): Promise<SystemStatusResponse> {
  if (typeof window === 'undefined') return currentStatus;
  if (inflightRefresh) return inflightRefresh;

  inflightRefresh = fetch('/api/system-status', { cache: 'default' })
    .then(async (res) => {
      if (!res.ok) return currentStatus;
      const data = (await res.json()) as Partial<SystemStatusResponse>;
      if (typeof data.canSubmit === 'boolean') {
        currentStatus = {
          canSubmit: data.canSubmit,
          readOnly: Boolean(data.readOnly ?? !data.canSubmit),
          throttleStage: data.throttleStage ?? (data.canSubmit ? 'normal' : 'read_only'),
          reason: data.reason,
          code: data.code,
          dailyReportsCount: data.dailyReportsCount,
          storageBytesUsed: data.storageBytesUsed,
          spikeSignals: data.spikeSignals,
          limits: data.limits || currentStatus.limits,
        };
        emitChange();
      }
      return currentStatus;
    })
    .catch(() => currentStatus)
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
  const status = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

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
