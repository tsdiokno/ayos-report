import type { NextConfig } from 'next';
import { PHASE_DEVELOPMENT_SERVER } from 'next/constants';
import { initOpenNextCloudflareForDev } from '@opennextjs/cloudflare';

function extractOrigin(rawUrl?: string): string | null {
  const value = (rawUrl || '').trim();
  if (!value || value.startsWith('/')) return null;
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}

const extraAssetOrigins = Array.from(
  new Set(
    [
      extractOrigin(process.env.NEXT_PUBLIC_ASSETS_BASE_URL),
      extractOrigin(process.env.NEXT_PUBLIC_PMTILES_URL),
      extractOrigin(process.env.NEXT_PUBLIC_TILE_URL),
      extractOrigin(process.env.NEXT_PUBLIC_REPORTS_FEED_URL),
    ].filter((origin): origin is string => Boolean(origin))
  )
);

const imgSources = [
  "'self'",
  'data:',
  'blob:',
  'https://basemaps.cartocdn.com',
  'https://*.basemaps.cartocdn.com',
  'https://*.tile.openstreetmap.org',
  'https://unpkg.com',
  ...extraAssetOrigins,
].join(' ');

const connectSources = [
  "'self'",
  'https://basemaps.cartocdn.com',
  'https://*.basemaps.cartocdn.com',
  'https://*.tile.openstreetmap.org',
  'https://*.r2.cloudflarestorage.com',
  'https://challenges.cloudflare.com',
  ...extraAssetOrigins,
].join(' ');

const contentSecurityPolicy = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' https://challenges.cloudflare.com",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com data:",
  `img-src ${imgSources}`,
  `connect-src ${connectSources}`,
  "worker-src 'self' blob:",
  "frame-src 'self' https://challenges.cloudflare.com",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');

export default function nextConfig(phase: string): NextConfig {
  const isDevServer = phase === PHASE_DEVELOPMENT_SERVER;

  if (isDevServer) {
    // Exposes Cloudflare bindings to `next dev` (OpenNext local-dev setup).
    initOpenNextCloudflareForDev();
  }

  return {
    ...(isDevServer ? { distDir: '.next-dev' } : {}),
    reactStrictMode: true,
    // One build identity, inlined into the client *and* the server bundle. A live `process.env`
    // read on the Worker would answer `dev` forever, which is the exact blindness that made a
    // deployed fix indistinguishable from the bug (see `lib/buildInfo.ts`).
    env: { NEXT_PUBLIC_BUILD_ID: process.env.NEXT_PUBLIC_BUILD_ID || 'dev' },
    poweredByHeader: false,
    // Next 16 removed lint-during-build (`next lint` and the `eslint` config key are gone), so
    // linting runs only through `pnpm check` / `pnpm check:ci`.
    // Next 16's `next dev` appends its own managed blocks to `AGENTS.md` (agent rules + upgrade
    // reminders). This repo's AGENTS.md is hand-curated and edited only on request, so both
    // writers are off: a dev run must never rewrite the file.
    agentRules: false,
  // `next dev` blocks its own dev resources (`_next/hmr`, lazy chunks) for any host other than
  // `localhost`, and `playwright.config.ts` drives the dev server on `127.0.0.1` — without this
  // the composer's dynamic chunk silently failed to load there and a modal test hung on an
  // empty dialog. Dev-only: the key is ignored by `next build`.
  allowedDevOrigins: ['127.0.0.1'],
  typescript: {
    ignoreBuildErrors: false,
  },
  images: {
    dangerouslyAllowSVG: false,
    remotePatterns: [],
  },
  ...(process.env.NEXT_OUTPUT_STANDALONE === 'true'
    ? { output: 'standalone' as const }
    : {}),
  experimental: {
    agentUpgrade: false,
    webpackMemoryOptimizations: true,
    optimizePackageImports: ['lucide-react', 'motion'],
  },
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          {
            key: 'Content-Security-Policy',
            value: contentSecurityPolicy,
          },
          {
            key: 'X-Content-Type-Options',
            value: 'nosniff',
          },
          {
            key: 'Referrer-Policy',
            value: 'strict-origin-when-cross-origin',
          },
          {
            key: 'Permissions-Policy',
            value: 'camera=(self), geolocation=(self), microphone=()',
          },
          {
            key: 'X-DNS-Prefetch-Control',
            value: 'off',
          },
          {
            key: 'Strict-Transport-Security',
            value: 'max-age=31536000; includeSubDomains',
          },
        ],
      },
    ];
  },
  webpack: (config, { isServer }) => {
    if (isServer) {
      config.resolve.alias = {
        ...(config.resolve.alias || {}),
        'onnxruntime-web$': false,
        // The redaction step imports the explicit wasm-only entry; a `$`-anchored alias on the
        // bare specifier would not match it, and the server must not pull either one in.
        'onnxruntime-web/wasm$': false,
        sharp$: false,
      };
    } else {
      config.resolve.alias = {
        ...(config.resolve.alias || {}),
        sharp$: false,
      };
      config.module.rules.push({
        test: /ort-wasm.*\.wasm$/,
        type: 'asset/resource',
        generator: {
          emit: false,
        },
      });
    }
    // Emscripten glue reaches for `require` inside a Node-only branch that webpack cannot
    // analyse statically, and `libheif-js` ships no ESM build. Harmless here: the decoder
    // is a lazy async chunk and never part of the initial payload.
    config.ignoreWarnings = [
      ...(config.ignoreWarnings ?? []),
      { module: /libheif-wasm[\\/]libheif-bundle\.js/, message: /Critical dependency/ },
    ];
    return config;
  },
  };
}
