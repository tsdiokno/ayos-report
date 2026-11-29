'use client';

import { useSyncExternalStore } from 'react';
import {
  DeviceIdentitySnapshot,
  getDeviceIdentityServerSnapshot,
  getDeviceIdentitySnapshot,
  subscribeDeviceIdentity,
} from './deviceAuth';

export function useDeviceIdentity(): DeviceIdentitySnapshot {
  return useSyncExternalStore(
    subscribeDeviceIdentity,
    getDeviceIdentitySnapshot,
    getDeviceIdentityServerSnapshot
  );
}
