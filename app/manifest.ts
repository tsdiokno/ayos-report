import type { MetadataRoute } from 'next';
import { APP_NAME } from '@/lib/brand';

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
    background_color: '#E5E1D8',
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
