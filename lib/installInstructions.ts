// Tailor-fitted app installation guide builder keyed by OS and browser.

import {
  BROWSER_LABEL_MAP,
  OS_LABEL_MAP,
  type BrowserId,
  type DeviceOS,
} from './installPlatform';
import { APP_NAME } from './brand';

export type InstallStepIcon =
  | 'share'
  | 'menu'
  | 'install'
  | 'dock'
  | 'external'
  | 'check';

interface InstallStep {
  title: string;
  detail: string;
  icon: InstallStepIcon;
}

interface InstallGuide {
  os: DeviceOS;
  browser: BrowserId;
  osLabel: string;
  browserLabel: string;
  supportsDirectInstall: boolean;
  summary: string;
  note?: string;
  steps: InstallStep[];
}

export function getInstallGuide(os: DeviceOS, browser: BrowserId): InstallGuide {
  const osLabel = OS_LABEL_MAP[os];
  const browserLabel = BROWSER_LABEL_MAP[browser];
  const isAppleMobile = os === 'ios' || os === 'ipados';

  if (browser === 'in-app') {
    const targetBrowser = isAppleMobile ? 'Safari' : 'Chrome';
    return {
      os,
      browser,
      osLabel,
      browserLabel,
      supportsDirectInstall: false,
      summary: `Open ${APP_NAME} in ${targetBrowser} first to install.`,
      steps: [
        {
          title: 'Open the page menu',
          detail: isAppleMobile
            ? 'Tap the Share or ••• menu button at the bottom or top-right corner.'
            : 'Tap the ••• or ⋮ menu button in the top-right corner.',
          icon: 'menu',
        },
        {
          title: `Choose "Open in ${targetBrowser}"`,
          detail: `Select Open in ${targetBrowser} (or Open in External Browser) to leave the in-app viewer.`,
          icon: 'external',
        },
        {
          title: `Add ${APP_NAME} to your Home Screen`,
          detail: isAppleMobile
            ? 'In Safari, tap Share → Add to Home Screen → Add.'
            : 'In Chrome, tap ⋮ → Install app (or Add to Home screen).',
          icon: 'install',
        },
      ],
    };
  }

  if (isAppleMobile) {
    const shareLocation =
      os === 'ipados'
        ? 'in the top-right toolbar next to the address bar'
        : browser === 'safari'
          ? 'at the bottom center of your screen'
          : 'in the address bar or toolbar';

    if (browser === 'firefox' || browser === 'duckduckgo') {
      return {
        os,
        browser,
        osLabel,
        browserLabel,
        supportsDirectInstall: false,
        summary: `Open this page in Safari to add ${APP_NAME} to your Home Screen.`,
        steps: [
          {
            title: 'Open this link in Safari',
            detail: `Copy the URL from ${browserLabel} and paste it into Safari on your ${os === 'ipados' ? 'iPad' : 'iPhone'}.`,
            icon: 'external',
          },
          {
            title: 'Tap the Share button in Safari',
            detail: `Tap the Share icon (square with an upward arrow) ${os === 'ipados' ? 'in the top-right toolbar' : 'at the bottom toolbar'}.`,
            icon: 'share',
          },
          {
            title: 'Tap "Add to Home Screen"',
            detail: 'Scroll down the share sheet, tap Add to Home Screen, then tap Add.',
            icon: 'install',
          },
        ],
      };
    }

    return {
      os,
      browser,
      osLabel,
      browserLabel,
      supportsDirectInstall: true,
      summary: `Add ${APP_NAME} to your Home Screen.`,
      steps: [
        {
          title: 'Tap the Share button',
          detail: `Tap the Share icon (square with an upward arrow) ${shareLocation}.`,
          icon: 'share',
        },
        {
          title: 'Tap "Add to Home Screen"',
          detail: 'Scroll down the share sheet until you see Add to Home Screen, then tap it.',
          icon: 'install',
        },
        {
          title: 'Tap "Add" to confirm',
          detail: `Keep the name "${APP_NAME}" and tap Add in the top-right corner.`,
          icon: 'check',
        },
      ],
    };
  }

  if (os === 'android') {
    if (browser === 'samsung') {
      return {
        os,
        browser,
        osLabel,
        browserLabel,
        supportsDirectInstall: true,
        summary: `Install ${APP_NAME} directly from Samsung Internet onto your home screen.`,
        steps: [
          {
            title: 'Tap the install icon or Menu (≡)',
            detail: 'Tap the download/plus icon in the address bar, or tap ≡ at the bottom-right corner.',
            icon: 'menu',
          },
          {
            title: 'Tap "Add page to" → "Home screen"',
            detail: 'Select Home screen (or Install app if prompted).',
            icon: 'install',
          },
          {
            title: 'Confirm installation',
            detail: `Tap Add or Install to place ${APP_NAME} in your app drawer and home screen.`,
            icon: 'check',
          },
        ],
      };
    }

    if (browser === 'firefox') {
      return {
        os,
        browser,
        osLabel,
        browserLabel,
        supportsDirectInstall: true,
        summary: `Install ${APP_NAME} as a standalone app from Firefox for Android.`,
        steps: [
          {
            title: 'Tap the three-dot menu (⋮)',
            detail: 'Tap ⋮ next to the address bar.',
            icon: 'menu',
          },
          {
            title: 'Tap "Install" or "Add app to Home screen"',
            detail: 'Choose the Install option from the Firefox menu.',
            icon: 'install',
          },
          {
            title: 'Tap "Add" to confirm',
            detail: `${APP_NAME} will launch from your home screen without the browser bar.`,
            icon: 'check',
          },
        ],
      };
    }

    if (browser === 'edge') {
      return {
        os,
        browser,
        osLabel,
        browserLabel,
        supportsDirectInstall: true,
        summary: `Install ${APP_NAME} from Microsoft Edge on Android.`,
        steps: [
          {
            title: 'Tap the bottom Menu (≡)',
            detail: 'Open the three-line menu button in Edge’s bottom bar.',
            icon: 'menu',
          },
          {
            title: 'Tap "Add to phone" or "Install app"',
            detail: 'Select Add to phone from the menu options.',
            icon: 'install',
          },
          {
            title: 'Confirm "Install"',
            detail: `Tap Install to add ${APP_NAME} to your Android home screen and app drawer.`,
            icon: 'check',
          },
        ],
      };
    }

    return {
      os,
      browser,
      osLabel,
      browserLabel,
      supportsDirectInstall: true,
      summary: `Install ${APP_NAME} as an Android app using ${browserLabel}.`,
      steps: [
        {
          title: 'Open the browser menu (⋮)',
          detail: 'Tap the three-dot menu icon in the top-right corner next to the address bar.',
          icon: 'menu',
        },
        {
          title: 'Tap "Install app" or "Add to Home screen"',
          detail: 'Choose Install app when offered for the full standalone app experience.',
          icon: 'install',
        },
        {
          title: 'Tap "Install" to confirm',
          detail: `${APP_NAME} will appear on your home screen and in your app drawer.`,
          icon: 'check',
        },
      ],
    };
  }

  if (browser === 'firefox' || browser === 'duckduckgo') {
    const altBrowsers = os === 'macos' ? 'Safari, Chrome, or Edge' : 'Chrome or Microsoft Edge';
    return {
      os,
      browser,
      osLabel,
      browserLabel,
      supportsDirectInstall: false,
      summary: `Open ${APP_NAME} in ${altBrowsers} to install it as an app.`,
      steps: [
        {
          title: `Open ${APP_NAME} in ${altBrowsers}`,
          detail: 'Copy the current URL and open it in a browser that supports desktop web apps.',
          icon: 'external',
        },
        {
          title: os === 'macos' ? 'Use "Add to Dock" or the Install icon' : 'Click the Install icon in the address bar',
          detail:
            os === 'macos'
              ? 'In Safari click File → Add to Dock; in Chrome/Edge click the Install icon in the address bar.'
              : 'Look for the Install / App available icon on the right side of the address bar.',
          icon: 'install',
        },
        {
          title: 'Or bookmark for quick access',
          detail: `Press ${os === 'macos' ? '⌘ + D' : 'Ctrl + D'} to pin ${APP_NAME} to your bookmarks bar.`,
          icon: 'check',
        },
      ],
    };
  }

  if (browser === 'safari' && os === 'macos') {
    return {
      os,
      browser,
      osLabel,
      browserLabel,
      supportsDirectInstall: true,
      summary: `Add ${APP_NAME} to your Dock.`,
      steps: [
        {
          title: 'Open the File menu or Share button',
          detail: 'Click File in the top macOS menu bar, or click the Share icon in Safari’s toolbar.',
          icon: 'share',
        },
        {
          title: 'Click "Add to Dock..."',
          detail: 'Select Add to Dock... from the dropdown menu.',
          icon: 'dock',
        },
        {
          title: 'Click "Add" to confirm',
          detail: `${APP_NAME} opens in its own window and stays accessible from your Dock and Launchpad.`,
          icon: 'check',
        },
      ],
    };
  }

  if (browser === 'edge') {
    return {
      os,
      browser,
      osLabel,
      browserLabel,
      supportsDirectInstall: true,
      summary: `Install ${APP_NAME} as a desktop app in Microsoft Edge on ${osLabel}.`,
      steps: [
        {
          title: 'Click the App available icon in the address bar',
          detail: 'Look for the install icon on the right end of the address bar, or open ••• → Apps.',
          icon: 'install',
        },
        {
          title: 'Choose "Install this site as an app"',
          detail: 'Click Install when Edge prompts you.',
          icon: 'check',
        },
      ],
    };
  }

  if (browser === 'arc') {
    return {
      os,
      browser,
      osLabel,
      browserLabel,
      supportsDirectInstall: false,
      summary: `Pin ${APP_NAME} in Arc, or open in ${os === 'macos' ? 'Safari' : 'Chrome or Edge'} for a standalone window.`,
      steps: [
        {
          title: `Pin ${APP_NAME} to your Favorites or Space`,
          detail: `Drag the tab into Favorites or press ${os === 'macos' ? '⌘ + D' : 'Ctrl + D'} to keep it pinned.`,
          icon: 'dock',
        },
        {
          title: 'Need a standalone app window?',
          detail: `Open this URL in ${os === 'macos' ? 'Safari (File → Add to Dock)' : 'Chrome or Edge (Install icon in address bar)'}.`,
          icon: 'external',
        },
      ],
    };
  }

  const menuPath =
    browser === 'chrome'
      ? `⋮ → Cast, save, and share → Install ${APP_NAME}...`
      : browser === 'brave'
        ? `≡ → Save and share → Install ${APP_NAME}...`
        : browser === 'vivaldi'
          ? `Vivaldi menu → File → Install ${APP_NAME}...`
          : `the browser menu → Install ${APP_NAME}... (or Create shortcut)`;

  const installTarget =
    os === 'chromeos'
      ? 'Shelf and App Launcher'
      : os === 'macos'
        ? 'Applications folder and Dock'
        : os === 'windows'
          ? 'Start menu and Taskbar'
          : 'app launcher';

  return {
    os,
    browser,
    osLabel,
    browserLabel,
    supportsDirectInstall: true,
    summary: `Install ${APP_NAME} as a standalone app in ${browserLabel} on ${osLabel}.`,
    steps: [
      {
        title: 'Click the Install icon in the address bar',
        detail: `Click the monitor/plus install icon on the right side of the address bar, or open ${menuPath}.`,
        icon: 'install',
      },
      {
        title: 'Click "Install" in the prompt',
        detail: `Confirm installation to add ${APP_NAME} to your ${installTarget}.`,
        icon: 'check',
      },
    ],
  };
}
