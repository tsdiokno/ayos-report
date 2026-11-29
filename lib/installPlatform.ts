// Browser and operating system detection utilities for install instructions.
import { APP_NAME } from './brand';

export type DeviceOS =
  | 'ios'
  | 'ipados'
  | 'android'
  | 'macos'
  | 'windows'
  | 'chromeos'
  | 'linux'
  | 'unknown';

export type BrowserId =
  | 'safari'
  | 'chrome'
  | 'edge'
  | 'firefox'
  | 'samsung'
  | 'opera'
  | 'brave'
  | 'arc'
  | 'vivaldi'
  | 'duckduckgo'
  | 'in-app'
  | 'unknown';

export interface DetectedPlatform {
  os: DeviceOS;
  browser: BrowserId;
}

export interface PlatformDetectionInput {
  userAgent?: string;
  platform?: string;
  maxTouchPoints?: number;
  isBrave?: boolean;
}

export const OS_OPTIONS: ReadonlyArray<{ value: DeviceOS; label: string }> = [
  { value: 'ios', label: 'iPhone (iOS)' },
  { value: 'ipados', label: 'iPad (iPadOS)' },
  { value: 'android', label: 'Android' },
  { value: 'macos', label: 'macOS' },
  { value: 'windows', label: 'Windows' },
  { value: 'chromeos', label: 'ChromeOS' },
  { value: 'linux', label: 'Linux' },
];

export const BROWSER_OPTIONS: ReadonlyArray<{ value: BrowserId; label: string }> = [
  { value: 'safari', label: 'Safari' },
  { value: 'chrome', label: 'Chrome' },
  { value: 'edge', label: 'Microsoft Edge' },
  { value: 'samsung', label: 'Samsung Internet' },
  { value: 'firefox', label: 'Firefox' },
  { value: 'brave', label: 'Brave' },
  { value: 'arc', label: 'Arc' },
  { value: 'opera', label: 'Opera' },
  { value: 'vivaldi', label: 'Vivaldi' },
  { value: 'duckduckgo', label: 'DuckDuckGo' },
  { value: 'in-app', label: 'In-App Browser' },
];

export const OS_LABEL_MAP: Record<DeviceOS, string> = {
  ios: 'iPhone (iOS)',
  ipados: 'iPad (iPadOS)',
  android: 'Android',
  macos: 'macOS',
  windows: 'Windows',
  chromeos: 'ChromeOS',
  linux: 'Linux',
  unknown: 'your device',
};

export const BROWSER_LABEL_MAP: Record<BrowserId, string> = {
  safari: 'Safari',
  chrome: 'Chrome',
  edge: 'Microsoft Edge',
  firefox: 'Firefox',
  samsung: 'Samsung Internet',
  opera: 'Opera',
  brave: 'Brave',
  arc: 'Arc',
  vivaldi: 'Vivaldi',
  duckduckgo: 'DuckDuckGo',
  'in-app': 'In-App Browser',
  unknown: 'your browser',
};

export function detectClientPlatform(input?: PlatformDetectionInput): DetectedPlatform {
  const ua = input?.userAgent ?? (typeof navigator !== 'undefined' ? navigator.userAgent : '');
  const platform = input?.platform ?? (typeof navigator !== 'undefined' ? navigator.platform : '');
  const touchPoints =
    input?.maxTouchPoints ?? (typeof navigator !== 'undefined' ? navigator.maxTouchPoints ?? 0 : 0);

  const os = detectOS(ua, platform, touchPoints);
  const browser = detectBrowser(ua, os, Boolean(input?.isBrave));
  return { os, browser };
}

function detectOS(ua: string, platform: string, touchPoints: number): DeviceOS {
  if (/iPad/i.test(ua) || (/Macintosh/i.test(ua) && touchPoints > 1)) return 'ipados';
  if (/iPhone|iPod/i.test(ua)) return 'ios';
  if (/Android/i.test(ua)) return 'android';
  if (/CrOS/i.test(ua)) return 'chromeos';
  if (/Windows|Win32|Win64/i.test(ua) || /Win/i.test(platform)) return 'windows';
  if (/Macintosh|Mac OS X|MacIntel/i.test(ua) || /Mac/i.test(platform)) return 'macos';
  if (/Linux|X11/i.test(ua) || /Linux/i.test(platform)) return 'linux';
  return 'unknown';
}

function detectBrowser(ua: string, os: DeviceOS, isBraveFlag: boolean): BrowserId {
  if (!ua) return 'unknown';

  const isInAppWebView =
    /FBAN|FBAV|Instagram|Line\/|TikTok|BytedanceWebview|Twitter|MicroMessenger|Messenger|Snapchat/i.test(
      ua
    ) || (os === 'android' && /;\s*wv\)/i.test(ua));
  if (isInAppWebView) return 'in-app';

  if (/SamsungBrowser/i.test(ua)) return 'samsung';
  if (/EdgA|EdgiOS|Edg\/|Edge\//i.test(ua)) return 'edge';
  if (/OPR\/|OPT\/|Opera/i.test(ua)) return 'opera';
  if (/Vivaldi/i.test(ua)) return 'vivaldi';
  if (/DuckDuckGo/i.test(ua)) return 'duckduckgo';
  if (/Arc\//i.test(ua)) return 'arc';
  if (isBraveFlag || /Brave/i.test(ua)) return 'brave';
  if (/Firefox\/|FxiOS\//i.test(ua)) return 'firefox';
  if (/Chrome\/|CriOS\//i.test(ua)) return 'chrome';
  if (/Safari\//i.test(ua)) return 'safari';
  return 'unknown';
}

export interface PlatformInstallCopy {
  bannerSubtitle: string;
  oneTapSubtitle: string;
}

export function getPlatformInstallCopy(os: DeviceOS): PlatformInstallCopy {
  if (os === 'ios' || os === 'ipados' || os === 'android') {
    return {
      bannerSubtitle: 'Add to your home screen for fast, one-tap access.',
      oneTapSubtitle: `Add ${APP_NAME} right to your home screen.`,
    };
  }
  if (os === 'macos') {
    return {
      bannerSubtitle: 'Add to your Dock for fast, one-click access.',
      oneTapSubtitle: `Add ${APP_NAME} right to your Dock.`,
    };
  }
  if (os === 'windows' || os === 'chromeos' || os === 'linux') {
    return {
      bannerSubtitle: 'Add to your desktop for fast, one-click access.',
      oneTapSubtitle: `Add ${APP_NAME} right to your desktop.`,
    };
  }
  return {
    bannerSubtitle: `Install ${APP_NAME} for fast, direct access.`,
    oneTapSubtitle: `Add ${APP_NAME} right to your device.`,
  };
}
