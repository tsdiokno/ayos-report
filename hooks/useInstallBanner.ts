'use client';

import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { createExternalStore } from '@/lib/externalStore';
import {
  detectClientPlatform,
  type DetectedPlatform,
} from '@/lib/installPlatform';

export const INSTALL_BANNER_SUPPRESSED_KEY = 'civicreporter_install_banner_suppressed';
export const LEGACY_INSTALL_BANNER_SUPPRESSED_KEY = 'ayusin_install_banner_suppressed';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

interface NavigatorWithInstallProps extends Navigator {
  standalone?: boolean;
  brave?: { isBrave?: () => Promise<boolean> };
}

export interface InstallBannerState {
  isHydrated: boolean;
  isStandalone: boolean;
  isSessionDismissed: boolean;
  isPermanentlySuppressed: boolean;
  isModalOpen: boolean;
  detectedPlatform: DetectedPlatform;
  canTriggerNativePrompt: boolean;
}

const SERVER_SNAPSHOT: InstallBannerState = {
  isHydrated: false,
  isStandalone: false,
  isSessionDismissed: false,
  isPermanentlySuppressed: false,
  isModalOpen: false,
  detectedPlatform: { os: 'unknown', browser: 'unknown' },
  canTriggerNativePrompt: false,
};

const installBannerStore = createExternalStore<InstallBannerState>(SERVER_SNAPSHOT);
let deferredPrompt: BeforeInstallPromptEvent | null = null;
let listenersInitialized = false;

function readSuppressedFlag(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (window.localStorage.getItem(INSTALL_BANNER_SUPPRESSED_KEY) === '1') {
      return true;
    }
    if (window.localStorage.getItem(LEGACY_INSTALL_BANNER_SUPPRESSED_KEY) === '1') {
      window.localStorage.setItem(INSTALL_BANNER_SUPPRESSED_KEY, '1');
      window.localStorage.removeItem(LEGACY_INSTALL_BANNER_SUPPRESSED_KEY);
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function writeSuppressedFlag(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(INSTALL_BANNER_SUPPRESSED_KEY, '1');
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

function checkStandaloneMode(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = window.navigator as NavigatorWithInstallProps;
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    nav.standalone === true
  );
}

function initializeInstallListeners(): void {
  if (typeof window === 'undefined' || listenersInitialized) return;
  listenersInitialized = true;

  installBannerStore.update((current) => ({
    ...current,
    isHydrated: true,
    isStandalone: checkStandaloneMode(),
    isPermanentlySuppressed: readSuppressedFlag(),
    detectedPlatform: detectClientPlatform(),
  }));

  const nav = window.navigator as NavigatorWithInstallProps;
  if (nav.brave?.isBrave) {
    void nav.brave
      .isBrave()
      .then((isBrave) => {
        if (isBrave) {
          installBannerStore.update((current) => ({
            ...current,
            detectedPlatform: detectClientPlatform({ isBrave: true }),
          }));
        }
      })
      .catch(() => undefined);
  }

  window.addEventListener('beforeinstallprompt', (e: Event) => {
    e.preventDefault();
    deferredPrompt = e as BeforeInstallPromptEvent;
    installBannerStore.update((current) => ({ ...current, canTriggerNativePrompt: true }));
  });

  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    installBannerStore.update((current) => ({
      ...current,
      isStandalone: true,
      isModalOpen: false,
      canTriggerNativePrompt: false,
    }));
  });
}

export function useInstallBanner() {
  const state = useSyncExternalStore(
    installBannerStore.subscribe,
    installBannerStore.getSnapshot,
    installBannerStore.getServerSnapshot
  );

  useEffect(() => {
    initializeInstallListeners();
  }, []);

  const dismissForSession = useCallback(() => {
    installBannerStore.update((current) => ({ ...current, isSessionDismissed: true }));
  }, []);

  const suppressPermanently = useCallback(() => {
    writeSuppressedFlag();
    installBannerStore.update((current) => ({
      ...current,
      isPermanentlySuppressed: true,
      isSessionDismissed: true,
      isModalOpen: false,
    }));
  }, []);

  const openModal = useCallback(() => {
    installBannerStore.update((current) => ({ ...current, isModalOpen: true }));
  }, []);

  const closeModal = useCallback(() => {
    installBannerStore.update((current) => ({ ...current, isModalOpen: false }));
  }, []);

  const triggerNativeInstall = useCallback(async (): Promise<
    'accepted' | 'dismissed' | 'unavailable'
  > => {
    if (!deferredPrompt) return 'unavailable';
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      deferredPrompt = null;
      installBannerStore.update((current) => ({
        ...current,
        isStandalone: true,
        isModalOpen: false,
        canTriggerNativePrompt: false,
      }));
    }
    return outcome;
  }, []);

  const shouldShowBanner =
    state.isHydrated &&
    !state.isStandalone &&
    !state.isSessionDismissed &&
    !state.isPermanentlySuppressed;

  // After "Don't show again" the banner stays suppressed for good, but the header icon
  // is gated only by session-only install detection: it stays (or reappears) whenever
  // this session does not detect an installed PWA.
  const shouldShowInstallIcon =
    state.isHydrated &&
    !state.isStandalone &&
    state.isPermanentlySuppressed;

  return {
    ...state,
    shouldShowBanner,
    shouldShowInstallIcon,
    openModal,
    closeModal,
    dismissForSession,
    suppressPermanently,
    triggerNativeInstall,
  };
}
