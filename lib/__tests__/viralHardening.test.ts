import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import {
  installEnvGuard,
  installReadOnlyServerStore,
  makeEmptyDbState,
  makeJsonPostRequest,
  makeReportRecord,
} from './helpers/testFactories';
import { extractR2MediaKey, resolvePublicAssetUrl } from '@/lib/assetUrl';
import { sanitizeSafeImageUrl } from '@/lib/security';
import {
  enforceSubmissionQuotaAndIp,
  getSystemStatus,
  invalidateSystemStatusCache,
  recordIpSubmission,
} from '@/lib/systemConfig';
import {
  evaluateSystemThrottleState,
  recordAbuseRejectionSignal,
  resetAbuseRejectionSignals,
  resolveSpikeProtectionConfig,
} from '@/lib/spikeProtection';
import { hashClientIp } from '@/lib/serverSecurity';
import { recordServerFix } from '@/lib/db/serverStoreMutations';
import { POST as presignPost } from '@/app/api/uploads/presign/route';
import { GET as cdnProxyGet } from '@/app/cdn/[...key]/route';
import { GET as cronSyncFeedGet } from '@/app/api/cron/sync-feed/route';
import { GET as cronCompactMediaGet } from '@/app/api/cron/compact-media/route';

const geminiGenerateContentMock = vi.hoisted(() => vi.fn());
let lastGeminiClientConfig: Record<string, unknown> | null = null;

vi.mock('@google/genai', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@google/genai')>();
  class MockGoogleGenAI {
    constructor(opts: Record<string, unknown>) {
      lastGeminiClientConfig = opts;
    }
    models = {
      generateContent: geminiGenerateContentMock,
    };
  }
  return {
    ...actual,
    GoogleGenAI: MockGoogleGenAI,
  };
});

import { POST as suggestAgencyPost } from '@/app/api/gemini/suggest-agency/route';
import { POST as reportsPost } from '@/app/api/reports/route';

describe('viral spike hardening, CDN proxy, circuit breakers, and compaction', () => {
  const store = installReadOnlyServerStore();

  installEnvGuard(
    [
      'NEXT_PUBLIC_ASSETS_BASE_URL',
      'MAX_DAILY_REPORTS',
      'MAX_STORAGE_BYTES',
      'MAX_REPORTS_PER_IP_24H',
      'FORCE_READ_ONLY',
      'SPIKE_BURST_WRITES_THRESHOLD',
      'SPIKE_DISTINCT_IP_THRESHOLD',
      'SPIKE_REJECTION_THRESHOLD',
      'CRON_SECRET',
      'GEMINI_API_KEY',
    ],
    () => {
      invalidateSystemStatusCache();
      resetAbuseRejectionSignals();
    }
  );

  beforeEach(() => {
    invalidateSystemStatusCache();
    resetAbuseRejectionSignals();
    geminiGenerateContentMock.mockReset();
    lastGeminiClientConfig = null;
    store.setDbState(makeEmptyDbState());
  });

  it('sanitizes /cdn asset keys while blocking path traversal and SVG payloads', () => {
    expect(extractR2MediaKey('/cdn/reports/1793-abc.webp')).toBe('reports/1793-abc.webp');
    expect(extractR2MediaKey('/cdn/../secret.webp')).toBeNull();
    expect(sanitizeSafeImageUrl('/cdn/reports/2026-abc123.webp')).toBe(
      '/cdn/reports/2026-abc123.webp'
    );
    expect(sanitizeSafeImageUrl('/cdn/../etc/passwd', '')).toBe('');
    expect(sanitizeSafeImageUrl('/cdn/reports/xss.svg', '')).toBe('');

    process.env.NEXT_PUBLIC_ASSETS_BASE_URL = 'https://assets.yourdomain.ph/';
    expect(resolvePublicAssetUrl('/cdn/reports/sample123.webp')).toBe(
      'https://assets.yourdomain.ph/reports/sample123.webp'
    );
  });

  it('enforces two-stage spike protection, storage ceiling, and 24h IP cap', async () => {
    process.env.MAX_DAILY_REPORTS = '1';
    process.env.MAX_STORAGE_BYTES = '1000000';
    process.env.MAX_REPORTS_PER_IP_24H = '3';
    process.env.SPIKE_REJECTION_THRESHOLD = '5';

    const todayReport = makeReportRecord({
      id: '9Q8W7E',
      isDemo: false,
      createdAt: new Date().toISOString(),
      imageBytes: 1000,
    });
    store.setDbState(makeEmptyDbState({ reports: { [todayReport.id]: todayReport } }));

    // Calm daily cap -> Stage 1 elevated (still open)
    const calmStatus = await getSystemStatus({ bypassCache: true });
    expect(calmStatus.canSubmit).toBe(true);
    expect(calmStatus.throttleStage).toBe('elevated');

    // Combined with abuse threshold -> Stage 2 app-wide Read-Only
    for (let i = 0; i < 5; i++) recordAbuseRejectionSignal();
    invalidateSystemStatusCache();
    const combinedBlocked = await enforceSubmissionQuotaAndIp({ ip: '203.0.113.10' });
    expect(combinedBlocked.ok).toBe(false);
    if (!combinedBlocked.ok) {
      expect(combinedBlocked.status).toBe(429);
      expect(combinedBlocked.body.readOnly).toBe(true);
    }

    // Pure velocity + daily pressure evaluator check
    const spikeConfig = resolveSpikeProtectionConfig({
      burstWritesThreshold: 10,
      distinctIpThreshold: 5,
      softDailyRatio: 0.75,
      softStorageRatio: 0.85,
      rejectionWindowThreshold: 8,
    });
    const velocityPlusDaily = evaluateSystemThrottleState({
      limits: { maxDailyReports: 200, maxStorageBytes: 1_000_000, maxReportsPerIp24h: 4, forceReadOnly: false },
      spikeConfig,
      dailyReportsCount: 150,
      storageBytesUsed: 100_000,
      recentBurstCount: 12,
      recentDistinctIps: 7,
      recentRejectionCount: 0,
    });
    expect(velocityPlusDaily.readOnly).toBe(true);
    expect(velocityPlusDaily.code).toBe('SPIKE_THROTTLE_ACTIVE');

    // IP 24h cap
    resetAbuseRejectionSignals();
    process.env.MAX_DAILY_REPORTS = '250';
    process.env.MAX_REPORTS_PER_IP_24H = '1';
    invalidateSystemStatusCache();
    await recordIpSubmission(await hashClientIp('203.0.113.11'));
    const ipBlocked = await enforceSubmissionQuotaAndIp({ ip: '203.0.113.11' });
    expect(ipBlocked.ok).toBe(false);
  });

  it('blocks write and presign routes with 429 when FORCE_READ_ONLY is active', async () => {
    process.env.FORCE_READ_ONLY = 'true';
    invalidateSystemStatusCache();

    const reportRes = await reportsPost(
      makeJsonPostRequest(
        'http://localhost:3000/api/reports',
        {
          title: 'Flooded intersection blocking traffic',
          description: 'Flooded intersection blocking traffic along Shaw Blvd',
          category: 'flooding_drainage',
          primaryAgency: 'MMDA',
          location: { coordinates: { lat: 14.5995, lng: 120.9842 } },
          imageUrl: 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=',
          clientId: 'dev-ro-test-1',
          registeredUsername: 'PasigRider',
        },
        { 'x-forwarded-for': '203.0.113.21' }
      )
    );
    expect(reportRes.status).toBe(429);

    const presignRes = await presignPost(
      makeJsonPostRequest(
        'http://localhost:3000/api/uploads/presign',
        { folder: 'reports', files: [{ contentType: 'image/webp', bytes: 42_000 }] },
        { 'x-forwarded-for': '203.0.113.32' }
      )
    );
    expect(presignRes.status).toBe(429);
  });

  it('enforces /cdn key validation and CRON_SECRET bearer auth on cron routes', async () => {
    const sample = makeReportRecord({ id: '7X9C2V' });
    store.setDbState(makeEmptyDbState({ reports: { [sample.id]: sample } }));

    const validCdn = await cdnProxyGet(new NextRequest('http://localhost:3000/cdn/reports.json'), {
      params: Promise.resolve({ key: ['reports.json'] }),
    });
    expect(validCdn.status).toBe(200);
    expect((await validCdn.json()).reports[0]?.id).toBe('7X9C2V');

    const badCdn = await cdnProxyGet(new NextRequest('http://localhost:3000/cdn/../secret.txt'), {
      params: Promise.resolve({ key: ['..', 'secret.txt'] }),
    });
    expect(badCdn.status).toBe(400);

    process.env.CRON_SECRET = 'top-secret-cron-token';
    expect((await cronSyncFeedGet(new NextRequest('http://localhost:3000/api/cron/sync-feed'))).status).toBe(401);
    expect(
      (
        await cronSyncFeedGet(
          new NextRequest('http://localhost:3000/api/cron/sync-feed', {
            headers: { authorization: 'Bearer top-secret-cron-token' },
          })
        )
      ).status
    ).toBe(200);
    expect((await cronCompactMediaGet(new NextRequest('http://localhost:3000/api/cron/compact-media'))).status).toBe(401);
  });

  it('stamps resolvedAt on fix quorum and short-circuits Gemini during spike throttling', async () => {
    const report = makeReportRecord({
      id: '4R8M2K',
      verificationsCount: 1,
      fixPhotosCount: 1,
      status: 'reported',
    });
    store.setDbState(makeEmptyDbState({ reports: { [report.id]: report } }));

    const evidence = {
      fixLocation: { coordinates: { lat: 14.6091, lng: 120.9903 }, source: 'exif' as const },
      photoMeta: {
        exifGps: { lat: 14.6091, lng: 120.9903 },
        capturedAt: new Date().toISOString(),
      },
    };
    await recordServerFix({
      reportId: report.id,
      clientId: 'dev-fix-quorum-0',
      hasPhoto: true,
      photoDataUrl: '/cdn/fixes/proof-quorum-1.webp',
      imageBytes: 32_000,
      contributorAlias: 'MakatiCommuter',
      proofId: 'proof-quorum-1',
      ...evidence,
    });
    const fixResult = await recordServerFix({
      reportId: report.id,
      clientId: 'dev-fix-quorum-1',
      hasPhoto: true,
      photoDataUrl: '/cdn/fixes/proof-quorum-2.webp',
      imageBytes: 32_000,
      contributorAlias: 'MakatiCommuter',
      proofId: 'proof-quorum-2',
      ...evidence,
    });
    expect(fixResult?.report.status).toBe('resolved');
    expect(typeof fixResult?.report.resolvedAt).toBe('string');

    process.env.GEMINI_API_KEY = 'gem-key-test';
    geminiGenerateContentMock.mockResolvedValueOnce({
      text: JSON.stringify({
        primaryAgency: 'DPWH',
        rationale: 'National highway jurisdiction.',
        secondaryAgencies: ['MMDA'],
        severity: 'high',
        actionTip: 'Report to DPWH hotline 165-02.',
      }),
    });
    const normalRes = await suggestAgencyPost(
      makeJsonPostRequest(
        'http://localhost:3000/api/gemini/suggest-agency',
        { category: 'roads_potholes', description: 'Large pothole along EDSA', location: 'EDSA, QC' },
        { 'x-forwarded-for': '203.0.113.55' }
      )
    );
    expect(normalRes.status).toBe(200);
    const httpOpts = (lastGeminiClientConfig?.httpOptions || {}) as { timeout?: number };
    expect(httpOpts.timeout).toBeGreaterThanOrEqual(10_000);

    geminiGenerateContentMock.mockClear();
    process.env.SPIKE_REJECTION_THRESHOLD = '2';
    recordAbuseRejectionSignal();
    recordAbuseRejectionSignal();
    invalidateSystemStatusCache();

    const throttledRes = await suggestAgencyPost(
      makeJsonPostRequest(
        'http://localhost:3000/api/gemini/suggest-agency',
        { category: 'roads_potholes', description: 'Large pothole along EDSA', location: 'EDSA, QC' },
        { 'x-forwarded-for': '203.0.113.56' }
      )
    );
    expect(throttledRes.status).toBe(200);
    expect(geminiGenerateContentMock).not.toHaveBeenCalled();
  });
});
