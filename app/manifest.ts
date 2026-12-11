import type { MetadataRoute } from 'next';
import { APP_NAME, APP_SURFACE_HEX } from '@/lib/brand';

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: `${APP_NAME} · Philippine Urban Watchdog`,
    short_name: APP_NAME,
    description:
      'Crowdsourced public infrastructure watchdog for the Philippines with anonymous reporting, community verification, and agency accountability.',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    // Same cream as the app body and the iOS launch images, so Android's generated splash hands
    // off to the first app frame without a colour jump (`lib/brand.ts#APP_SURFACE_HEX`).
    background_color: APP_SURFACE_HEX,
    theme_color: '#F0EDE5',
    icons: [
      {
        src: '/pwa-192x192.png',
        sizes: '192x192',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/pwa-512x512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/pwa-maskable-512x512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
    ],
  };
}
