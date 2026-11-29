// Built with agentic coding by @tsdiokno

import type { Metadata, Viewport } from 'next';
import { Inter } from 'next/font/google';
import './globals.css'; // Global styles
import { GeoFenceModal } from '@/components/GeoFenceModal';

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
        {children}
        <GeoFenceModal />
      </body>
    </html>
  );
}
