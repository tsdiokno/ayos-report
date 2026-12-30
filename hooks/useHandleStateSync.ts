'use client';

import { useEffect } from 'react';
import { getSignedDeviceHeaders, getDeviceIdentitySnapshot, subscribeDeviceIdentity } from '@/lib/deviceAuth';
import { getVerifySessionHeaders } from '@/lib/verifySession';
import {
  buildHandleStateSnapshot,
  coerceHandleStateSnapshot,
  isHandleStateSnapshotEmpty,
  mergeHandleStateSnapshot,
  type HandleStateSnapshot,
} from '@/lib/handleState';
import {
  getClientInteractionState,
  saveClientInteractionState,
  subscribeStorage,
} from '@/lib/storage/localCache';
import {
  applyFilterPresetSnapshot,
  getFilterPresetsSnapshot,
  subscribeFilterPresets,
} from '@/lib/filterPresets';

const PUSH_DEBOUNCE_MS = 2_000;
const HANDLE_STATE_PATH = '/api/device/handle-state';

function currentSnapshot(): HandleStateSnapshot {
  return buildHandleStateSnapshot({
    client: getClientInteractionState(),
    filterPresets: getFilterPresetsSnapshot(),
  });
}

/**
 * Mirrors the handle-scoped session state (filter presets, activity, bookmarks and
 * interaction ids) to the server so a restored handle can carry it to another device.
 *
 * Pull is additive (a restore never deletes local data), push replaces the server copy
 * (so a local delete sticks). Both are no-ops until the device has a handle.
 */
export function useHandleStateSync(): void {
  useEffect(() => {
    if (typeof window === 'undefined') return;

    let disposed = false;
    let pushTimer: number | null = null;
    let lastPushed = '';
    let isPulling = false;
    // Tracks which account was last pulled: restoring onto this device changes the account id,
    // so the restored account's state must be pulled even though this effect already pulled once.
    let lastPulledAccountId: string | null = null;

    const hasHandle = () => Boolean(getDeviceIdentitySnapshot().accountId);

    const pullCurrentAccount = async () => {
      const accountId = getDeviceIdentitySnapshot().accountId;
      if (disposed || !accountId || accountId === lastPulledAccountId) return;
      lastPulledAccountId = accountId;
      await pull();
    };

    const push = async () => {
      pushTimer = null;
      if (disposed || !hasHandle() || isPulling) return;
      const snapshot = currentSnapshot();
      const signature = JSON.stringify(snapshot);
      if (signature === lastPushed) return;
      try {
        const signed = await getSignedDeviceHeaders('POST', HANDLE_STATE_PATH);
        const res = await fetch(HANDLE_STATE_PATH, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...signed,
            ...getVerifySessionHeaders(),
          },
          credentials: 'same-origin',
          cache: 'no-store',
          body: signature,
        });
        if (res.ok) lastPushed = signature;
      } catch {
        // Offline: the local bucket stays authoritative and the next change retries.
      }
    };

    const schedulePush = () => {
      if (pushTimer !== null) window.clearTimeout(pushTimer);
      pushTimer = window.setTimeout(() => void push(), PUSH_DEBOUNCE_MS);
    };

    const pull = async () => {
      if (!hasHandle()) return;
      try {
        const signed = await getSignedDeviceHeaders('GET', HANDLE_STATE_PATH);
        const res = await fetch(HANDLE_STATE_PATH, {
          method: 'GET',
          headers: { ...signed, ...getVerifySessionHeaders() },
          credentials: 'same-origin',
          cache: 'no-store',
        });
        if (!res.ok) return;
        const data = (await res.json().catch(() => null)) as { state?: unknown } | null;
        if (!data?.state) return;
        const remote = coerceHandleStateSnapshot(data.state);
        if (isHandleStateSnapshotEmpty(remote)) return;

        isPulling = true;
        const merged = mergeHandleStateSnapshot(currentSnapshot(), remote);
        const client = getClientInteractionState();
        saveClientInteractionState({
          ...client,
          verifiedReportIds: merged.verifiedReportIds,
          fixedVoteReportIds: merged.fixedVoteReportIds,
          savedReportIds: merged.savedReportIds,
          authoredReportIds: merged.authoredReportIds,
          authoredProofIds: merged.authoredProofIds,
          activityEvents: merged.activityEvents as typeof client.activityEvents,
        });
        applyFilterPresetSnapshot(merged.filterPresets);
      } catch {
        // A failed pull is non-fatal: the device keeps its namespaced local bucket.
      } finally {
        isPulling = false;
      }
    };

    if (hasHandle()) {
      void pullCurrentAccount();
    }

    // A handle only exists after `initDeviceAuth()` resolves, which can happen after this
    // effect mounts. Pull as soon as the identity appears — and again when a restore changes
    // the account id — so restored state lands immediately.
    const unsubscribeDevice = subscribeDeviceIdentity(() => {
      if (disposed || !hasHandle()) return;
      if (lastPulledAccountId !== getDeviceIdentitySnapshot().accountId) {
        lastPulledAccountId = null;
        void pullCurrentAccount();
      }
    });

    const unsubscribeStorage = subscribeStorage(schedulePush);
    const unsubscribePresets = subscribeFilterPresets(schedulePush);

    return () => {
      disposed = true;
      if (pushTimer !== null) window.clearTimeout(pushTimer);
      unsubscribeDevice();
      unsubscribeStorage();
      unsubscribePresets();
    };
  }, []);
}
