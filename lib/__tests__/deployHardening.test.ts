import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import {
  installEnvGuard,
  installReadOnlyServerStore,
  makeEmptyDbState,
  makeJsonPostRequest,
} from './helpers/testFactories';

const generateContentMock = vi.hoisted(() => vi.fn());

vi.mock('@google/genai', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@google/genai')>();
  class MockGoogleGenAI {
    models = {
      generateContent: generateContentMock,
    };
  }
  return {
    ...actual,
    GoogleGenAI: MockGoogleGenAI,
  };
});

import { GET as healthGet } from '@/app/api/health/route';
import { GET as reportsGet, POST as reportsPost } from '@/app/api/reports/route';
import { POST as suggestAgencyPost } from '@/app/api/gemini/suggest-agency/route';
import { resolveOrRegisterServerDeviceIdentity } from '@/lib/db/serverStore';
import { getClientIp } from '@/lib/serverSecurity';

describe('deploy pipeline & security hardening invariants', () => {
  const store = installReadOnlyServerStore();

  installEnvGuard([
    'VERCEL',
    'VERCEL_ENV',
    'SUPABASE_URL',
    'NEXT_PUBLIC_SUPABASE_URL',
    'SUPABASE_SERVICE_ROLE_KEY',
    'NEXT_PUBLIC_TURNSTILE_SITE_KEY',
    'TURNSTILE_SECRET_KEY',
    'OFFLOAD_DUMMY_DATA',
    'NEXT_PUBLIC_OFFLOAD_DUMMY_DATA',
    'GEMINI_API_KEY',
  ]);

  beforeEach(() => {
    generateContentMock.mockReset();
    store.setDbState(makeEmptyDbState());
  });

  it('fails closed (503) on Vercel without Supabase and reports ok when configured', async () => {
    process.env.VERCEL = '1';
    process.env.VERCEL_ENV = 'production';
    process.env.OFFLOAD_DUMMY_DATA = 'true';

    const healthFail = await healthGet();
    expect(healthFail.status).toBe(503);
    expect((await healthFail.json()).database).toBe('unconfigured');
    expect((await reportsGet()).status).toBe(503);

    process.env.SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test';
    process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY = 'site-key-test';
    process.env.TURNSTILE_SECRET_KEY = 'secret-key-test';
    process.env.NEXT_PUBLIC_OFFLOAD_DUMMY_DATA = 'true';

    const healthOk = await healthGet();
    const okJson = await healthOk.json();
    expect(okJson.database).toBe('supabase');
    expect(okJson.turnstile).toBe('enabled');
  });

  it('blocks unauthenticated re-claim of existing key-less device IDs without matching cookie in production', async () => {
    process.env.OFFLOAD_DUMMY_DATA = 'true';
    const first = await resolveOrRegisterServerDeviceIdentity({
      deviceId: 'dev-legacy-1234',
      publicKeyJwk: null,
      cryptographicallyVerified: false,
      candidateUsername: 'CitizenOne',
    });
    expect(first.ok).toBe(true);

    const hijackAttempt = await resolveOrRegisterServerDeviceIdentity({
      deviceId: 'dev-legacy-1234',
      publicKeyJwk: null,
      cryptographicallyVerified: false,
      cookieIdentity: null,
      candidateUsername: 'Attacker',
    });
    expect(hijackAttempt.ok).toBe(false);
    if (!hijackAttempt.ok) expect(hijackAttempt.status).toBe(401);

    const legitimateCookie = await resolveOrRegisterServerDeviceIdentity({
      deviceId: 'dev-legacy-1234',
      publicKeyJwk: null,
      cryptographicallyVerified: true,
      cookieIdentity: {
        deviceId: 'dev-legacy-1234',
        username: 'CitizenOne',
        lockedAt: '2026-11-22T00:00:00.000Z',
      },
    });
    expect(legitimateCookie.ok).toBe(true);
  });

  it('rejects SVG XSS payloads with 422 before persistence', async () => {
    const res = await reportsPost(
      makeJsonPostRequest(
        'http://localhost:3000/api/reports',
        {
          title: 'Broken drainage along Taft Ave',
          category: 'flooding_drainage',
          primaryAgency: 'MMDA',
          location: { coordinates: { lat: 14.5995, lng: 120.9842 } },
          imageUrl: 'data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9ImFsZXJ0KDEpIj48L3N2Zz4=',
          clientId: 'dev-svg-test-1',
          registeredUsername: 'QC_Commuter',
        },
        { 'x-forwarded-for': '127.0.0.40' }
      )
    );
    expect(res.status).toBe(422);
    const json = await res.json();
    expect(json.field).toBe('photo');
    expect(json.code).toBe('VALIDATION_ERROR');
  });

  it('preserves agency fallback when Gemini throws and prioritizes trusted edge IP headers', async () => {
    process.env.GEMINI_API_KEY = 'gem-test';
    generateContentMock.mockRejectedValueOnce(new Error('Upstream timeout'));

    const res = await suggestAgencyPost(
      makeJsonPostRequest(
        'http://localhost:3000/api/gemini/suggest-agency',
        {
          category: 'water_leaks',
          description: 'Burst main water pipe flooding street',
          location: 'Scout Borromeo, Quezon City',
        },
        { 'x-forwarded-for': '127.0.0.41' }
      )
    );
    expect(res.status).toBe(200);
    expect((await res.json()).primaryAgency).toBe('MWSS_WATER');

    const edgeReq = new NextRequest('http://localhost:3000/api/reports', {
      headers: {
        'x-forwarded-for': '1.2.3.4, 5.6.7.8',
        'x-real-ip': '203.0.113.9',
        'x-vercel-forwarded-for': '198.51.100.77',
      },
    });
    expect(getClientIp(edgeReq)).toBe('198.51.100.77');
  });
});
