// Built with agentic coding by @tsdiokno

import type { Metadata, Viewport } from 'next';
import { Inter } from 'next/font/google';
import './globals.css'; // Global styles
import { BuildUpdateNotice } from '@/components/BuildUpdateNotice';
import { GeoFenceModal } from '@/components/GeoFenceModal';
import { RedactionWarmup } from '@/components/RedactionWarmup';

import { APP_NAME, APP_TAGLINE } from '@/lib/brand';

const inter = Inter({
  subsets: ['latin'],
  display: 'swap',
  variable: '--font-inter',
});

export const viewport: Viewport = {
  themeColor: '#F0EDE5',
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
        <BuildUpdateNotice />
        {children}
        <GeoFenceModal />
        <RedactionWarmup />
      </body>
    </html>
  );
}
