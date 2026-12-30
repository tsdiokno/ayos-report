// Built with agentic coding by @tsdiokno

import type { Metadata, Viewport } from 'next';
import { Inter } from 'next/font/google';
import './globals.css'; // Global styles
import { AppSplash } from '@/components/AppSplash';
import { BuildUpdateNotice } from '@/components/BuildUpdateNotice';
import { GeoFenceModal } from '@/components/GeoFenceModal';
import { RecoveryPhraseBackupHost } from '@/components/RecoveryPhraseBackupHost';
import { RedactionWarmup } from '@/components/RedactionWarmup';

import { APPLE_SPLASH_IMAGES } from '@/lib/appleSplashImages';
import { APP_NAME, APP_TAGLINE } from '@/lib/brand';

const inter = Inter({
  subsets: ['latin'],
  display: 'swap',
  variable: '--font-inter',
});

export const viewport: Viewport = {
  themeColor: '#F0EDE5',
  // The app has one appearance: the warm-stone palette. Without this, iOS renders the launch
  // screen of an installed app in the *device's* dark appearance — a black frame before the first
  // pixel of app, which is what a cold start looked like. The generated launch images in
  // `public/splash/` cover every device class; this covers the ones they do not.
  colorScheme: 'light',
  width: 'device-width',
  initialScale: 1,
  // Locked-viewport interface: the app owns its own scale, so iOS must never
  // auto-zoom a focused field and pinch-zoom stays off. This is what lets form
  // controls keep their 12px typography on touch instead of being forced to
  // 16px (the size iOS treats as the auto-zoom threshold).
  maximumScale: 1,
  userScalable: false,
};

export const metadata: Metadata = {
  title: `${APP_NAME} · ${APP_TAGLINE}`,
  description: `${APP_NAME} - Crowdsourced public infrastructure watchdog for the Philippines. Anonymous reporting, community verification upvotes, and government agency accountability scoreboard.`,
  appleWebApp: {
    capable: true,
    statusBarStyle: 'default',
    title: APP_NAME,
    // Branded iOS launch screen, generated from `public/icon.svg` (`pnpm splash:build`).
    startupImage: APPLE_SPLASH_IMAGES,
  },
  icons: {
    icon: '/icon.svg',
    apple: '/apple-touch-icon.png',
  },
  openGraph: {
    title: `${APP_NAME} · ${APP_TAGLINE}`,
    description: `${APP_NAME} - Crowdsourced public infrastructure watchdog for the Philippines.`,
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: `${APP_NAME} · ${APP_TAGLINE}`,
    description: `${APP_NAME} - Crowdsourced public infrastructure watchdog for the Philippines.`,
  },
};

export default function RootLayout({children}: {children: React.ReactNode}) {
  return (
    <html lang="en" className={inter.variable}>
      <body className={`${inter.className} bg-stone-100 text-stone-950 min-h-screen antialiased`} suppressHydrationWarning>
        {/* First child on purpose: it must be the first thing painted (see components/AppSplash.tsx). */}
        <AppSplash />
        <BuildUpdateNotice />
        {children}
        <GeoFenceModal />
        <RecoveryPhraseBackupHost />
        <RedactionWarmup />
      </body>
    </html>
  );
}
