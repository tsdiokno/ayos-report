import crypto from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import {
  installEnvGuard,
  installReadOnlyServerStore,
  makeEmptyDbState,
  makeJsonPostRequest,
  makeReportRecord,
} from '@/lib/__tests__/helpers/testFactories';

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

import { isCloudflareCsamScanEnabled } from '@/lib/csam/config';
import { resetLocalCsamIncidentsForTests } from '@/lib/csam/incidentStore';
import { createDraftDeleteToken, createCsamProbeClearanceToken } from '@/lib/csam/tokens';
import {
  POST as presignPost,
} from '@/app/api/uploads/presign/route';
import { POST as csamProbePost } from '@/app/api/uploads/csam-probe/route';
import { DELETE as draftDelete } from '@/app/api/uploads/draft/route';
import { POST as analyzePhotoPost } from '@/app/api/gemini/analyze-photo/route';
import { clearAnalyzePhotoCacheForTests } from '@/lib/moderation/image/analyzePhotoVision';
import { GET as cdnGet } from '@/app/cdn/[...key]/route';
import { POST as internalAlertPost } from '@/app/api/internal/csam-alert/route';
import { GET as internalListGet } from '@/app/api/internal/csam-incidents/route';
import { GET as internalDetailGet } from '@/app/api/internal/csam-incidents/[id]/route';

const ENV_KEYS = [
  'GEMINI_API_KEY',
  'R2_ACCOUNT_ID',
  'R2_ACCESS_KEY_ID',
  'R2_SECRET_ACCESS_KEY',
  'R2_BUCKET_NAME',
  'R2_PUBLIC_BASE_URL',
  'CLOUDFLARE_CSAM_PROBE_BASE_URL',
  'CLOUDFLARE_CSAM_SCAN_ENABLED',
  'CSAM_ADMIN_SECRET',
  'CSAM_WEBHOOK_SECRET',
  'CSAM_OPERATOR_NAME',
  'CSAM_OPERATOR_EMAIL',
  'CSAM_LEGAL_ENTITY',
  'DEVICE_AUTH_SECRET',
  'CIVICREPORTER_CSAM_HASH_BLOCKLIST',
];

function enableMockR2AndCloudflareCsamEnv() {
  process.env.R2_ACCOUNT_ID = 'test-account';
  process.env.R2_ACCESS_KEY_ID = 'test-key';
  process.env.R2_SECRET_ACCESS_KEY = 'test-secret';
  process.env.R2_BUCKET_NAME = 'civicreporter-media';
  process.env.CLOUDFLARE_CSAM_PROBE_BASE_URL = 'https://assets.example.ph';
  process.env.DEVICE_AUTH_SECRET = 'test-device-secret-32-chars-minimum-len';
  process.env.CSAM_ADMIN_SECRET = 'test-admin-secret-32-chars-minimum-len';
  process.env.CSAM_WEBHOOK_SECRET = 'test-webhook-secret-32-chars-min-len';
  process.env.CSAM_OPERATOR_NAME = 'Trust & Safety Officer';
  process.env.CSAM_OPERATOR_EMAIL = 'safety@example.ph';
  process.env.CSAM_LEGAL_ENTITY = 'AyosReport PH Civic Platform';
}

describe('Cloudflare CSAM 451 scan, anti-spam waterfall, takedown & PH legal artifacts', () => {
  const originalFetch = global.fetch;
  const storeHarness = installReadOnlyServerStore();

  installEnvGuard(ENV_KEYS, () => {
    global.fetch = originalFetch;
    resetLocalCsamIncidentsForTests({ readOnly: false });
    clearAnalyzePhotoCacheForTests();
    vi.restoreAllMocks();
  });

  beforeEach(() => {
    generateContentMock.mockReset();
    resetLocalCsamIncidentsForTests({ readOnly: true });
    clearAnalyzePhotoCacheForTests();
    storeHarness.setDbState(makeEmptyDbState());
  });

  it('keeps CSAM scan disabled by default when Cloudflare/R2 env vars are absent', async () => {
    expect(isCloudflareCsamScanEnabled()).toBe(false);

    const presignReq = makeJsonPostRequest(
      'http://localhost:3000/api/uploads/presign',
      {
        folder: 'reports',
        files: [{ contentType: 'image/webp', bytes: 12000 }],
      },
      { 'x-forwarded-for': '127.0.20.1' }
    );
    const presignRes = await presignPost(presignReq);
    expect(presignRes.status).toBe(200);
    const presignJson = await presignRes.json();
    expect(presignJson.mode).toBe('inline');
    expect(presignJson.csamScanEnabled).toBe(false);

    process.env.GEMINI_API_KEY = 'gem-test';
    generateContentMock.mockResolvedValueOnce({
      text: JSON.stringify({
        safetyAndSpamStatus: 'valid_civic_issue',
        category: 'roads_potholes',
        description: 'Deep pothole in asphalt lane',
        visualEnvironment: 'major_highway_arterial',
        visualContextEvidence: 'Visible broken asphalt on street',
      }),
    });

    const analyzeReq = makeJsonPostRequest(
      'http://localhost:3000/api/gemini/analyze-photo',
      {
        imageDataUrl: `data:image/webp;base64,${Buffer.from('ok-road-webp').toString('base64')}`,
      },
      { 'x-forwarded-for': '127.0.20.2' }
    );
    const analyzeRes = await analyzePhotoPost(analyzeReq);
    expect(analyzeRes.status).toBe(200);
    const analyzeJson = await analyzeRes.json();
    expect(analyzeJson.ok).toBe(true);
    expect(analyzeJson.category).toBe('roads_potholes');
    expect(typeof analyzeJson.photoClearanceToken).toBe('string');
  });

  it('keeps R2 as end storage when Cloudflare CSAM is not configured', async () => {
    // R2 configured, CSAM probe deliberately absent: the two configs are independent.
    process.env.R2_ACCOUNT_ID = 'test-account';
    process.env.R2_ACCESS_KEY_ID = 'test-key';
    process.env.R2_SECRET_ACCESS_KEY = 'test-secret';
    process.env.R2_BUCKET_NAME = 'civicreporter-media';
    process.env.DEVICE_AUTH_SECRET = 'test-device-secret-32-chars-minimum-len';
    delete process.env.CLOUDFLARE_CSAM_PROBE_BASE_URL;
    delete process.env.CLOUDFLARE_CSAM_SCAN_ENABLED;

    expect(isCloudflareCsamScanEnabled()).toBe(false);

    const presignRes = await presignPost(
      makeJsonPostRequest(
        'http://localhost:3000/api/uploads/presign',
        { folder: 'reports', files: [{ contentType: 'image/webp', bytes: 12000 }] },
        { 'x-forwarded-for': '127.0.20.5' }
      )
    );
    expect(presignRes.status).toBe(200);
    const presignJson = await presignRes.json();
    // R2 is the end storage: an upload target must be issued even without CSAM.
    expect(presignJson.mode).toBe('r2');
    expect(presignJson.csamScanEnabled).toBe(false);
    expect(presignJson.uploads).toHaveLength(1);
    expect(typeof presignJson.uploads[0].draftDeleteToken).toBe('string');

    // Stage 3 runs on the bounded frame + r2Key without any probe clearance token.
    process.env.GEMINI_API_KEY = 'gem-test';
    generateContentMock.mockResolvedValueOnce({
      text: JSON.stringify({
        safetyAndSpamStatus: 'valid_civic_issue',
        category: 'flooding_drainage',
        description: 'Standing floodwater submerging the roadside curb',
        visualEnvironment: 'residential_side_street',
        visualContextEvidence: 'Visible flooded street surface',
      }),
    });

    const analyzeRes = await analyzePhotoPost(
      makeJsonPostRequest(
        'http://localhost:3000/api/gemini/analyze-photo',
        {
          imageDataUrl: `data:image/webp;base64,${Buffer.from('ok-webp-frame').toString('base64')}`,
          r2Key: 'reports/1790000000001-probefree.webp',
        },
        { 'x-forwarded-for': '127.0.20.6' }
      )
    );
    expect(analyzeRes.status).toBe(200);
    const analyzeJson = await analyzeRes.json();
    expect(analyzeJson.ok).toBe(true);
    expect(typeof analyzeJson.photoClearanceToken).toBe('string');
    expect(generateContentMock).toHaveBeenCalledTimes(1);
  });

  it('halts immediately on HTTP 451 with zero Gemini calls, quarantines R2 media, and builds RA 11930/10175/9775 artifacts', async () => {
    enableMockR2AndCloudflareCsamEnv();
    process.env.GEMINI_API_KEY = 'gem-never-called';
    expect(isCloudflareCsamScanEnabled()).toBe(true);

    const r2Key = 'reports/1790000000000-probe451aa.webp';
    const r2Objects = new Map<string, { body: Buffer; contentType: string }>([
      [r2Key, { body: Buffer.from('flagged-webp-bytes'), contentType: 'image/webp' }],
    ]);

    storeHarness.setDbState(
      makeEmptyDbState({
        reports: {
          '7K4M9P': makeReportRecord({
            id: '7K4M9P',
            imageUrl: `/cdn/${r2Key}`,
            imageThumbnailUrl: `/cdn/${r2Key}`,
          }),
        },
      })
    );

    global.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.startsWith('https://assets.example.ph/')) {
        return new Response('Unavailable For Legal Reasons', {
          status: 451,
          headers: { 'cf-ray': 'ray-test-451', 'cf-cache-status': 'HIT' },
        });
      }
      if (url.includes('.r2.cloudflarestorage.com/')) {
        const parsed = new URL(url);
        const key = decodeURIComponent(parsed.pathname.replace(/^\/civicreporter-media\//, ''));
        const method = (init?.method || (input instanceof Request ? input.method : 'GET')).toUpperCase();
        if (method === 'GET') {
          const obj = r2Objects.get(key);
          if (!obj) return new Response('Not Found', { status: 404 });
          return new Response(new Uint8Array(obj.body), {
            status: 200,
            headers: { 'content-type': obj.contentType },
          });
        }
        if (method === 'PUT') {
          const buf =
            typeof init?.body === 'string'
              ? Buffer.from(init.body, 'utf-8')
              : init?.body instanceof ArrayBuffer
              ? Buffer.from(init.body)
              : Buffer.from('put-object');
          r2Objects.set(key, { body: buf, contentType: 'application/octet-stream' });
          return new Response(null, { status: 200 });
        }
        if (method === 'DELETE') {
          r2Objects.delete(key);
          return new Response(null, { status: 204 });
        }
      }
      return new Response('Not Found', { status: 404 });
    }) as unknown as typeof fetch;

    const draftDeleteToken = createDraftDeleteToken({ key: r2Key });
    const probeReq = makeJsonPostRequest(
      'http://localhost:3000/api/uploads/csam-probe',
      { r2Key, draftDeleteToken },
      { 'x-forwarded-for': '127.0.20.3' }
    );
    const probeRes = await csamProbePost(probeReq);
    expect(probeRes.status).toBe(451);
    const probeJson = await probeRes.json();
    expect(probeJson.terminal).toBe(true);
    expect(probeJson.code).toBe('SAFETY_POLICY_VIOLATION');
    expect(generateContentMock).not.toHaveBeenCalled();

    // Public key deleted, quarantine files created, DB report archived
    expect(r2Objects.has(r2Key)).toBe(false);
    const keys = Array.from(r2Objects.keys());
    const evidenceKey = keys.find((k) => k.startsWith('quarantine/csam/') && k.endsWith('/evidence.bin'));
    const manifestKey = keys.find((k) => k.startsWith('quarantine/csam/') && k.endsWith('/manifest.json'));
    const mdKey = keys.find((k) => k.startsWith('quarantine/csam/') && k.endsWith('/incident-report.md'));
    expect(evidenceKey).toBeTruthy();
    expect(manifestKey).toBeTruthy();
    expect(mdKey).toBeTruthy();

    const dbState = storeHarness.getDbState();
    expect(dbState?.reports['7K4M9P']?.archivedAt).toBeTruthy();

    // Also test Stage 3 route blocks if probed without clearance token (0 Gemini calls)
    const analyzeRes = await analyzePhotoPost(
      makeJsonPostRequest(
        'http://localhost:3000/api/gemini/analyze-photo',
        { r2Key },
        { 'x-forwarded-for': '127.0.20.4' }
      )
    );
    expect(analyzeRes.status).toBe(451);
    expect(generateContentMock).not.toHaveBeenCalled();

    // Verify developer-only endpoints require CSAM_ADMIN_SECRET and expose PH statutory bundle
    const unauthRes = await internalListGet(
      new NextRequest('http://localhost:3000/api/internal/csam-incidents')
    );
    expect(unauthRes.status).toBe(401);

    const listRes = await internalListGet(
      new NextRequest('http://localhost:3000/api/internal/csam-incidents', {
        headers: { Authorization: `Bearer ${process.env.CSAM_ADMIN_SECRET}` },
      })
    );
    expect(listRes.status).toBe(200);
    const listJson = await listRes.json();
    expect(listJson.incidents.length).toBeGreaterThanOrEqual(1);
    const incidentId = listJson.incidents[0].incidentId as string;

    const mdRes = await internalDetailGet(
      new NextRequest(`http://localhost:3000/api/internal/csam-incidents/${incidentId}?format=markdown`, {
        headers: { Authorization: `Bearer ${process.env.CSAM_ADMIN_SECRET}` },
      }),
      { params: Promise.resolve({ id: incidentId }) }
    );
    expect(mdRes.status).toBe(200);
    const mdBody = await mdRes.text();
    expect(mdBody).toContain('RA 11930');
    expect(mdBody).toContain('RA 10175');
    expect(mdBody).toContain('RA 9775');
    expect(mdBody).toContain('DOJ-OOC');
    expect(mdBody).toContain('PNP-ACG');
    expect(mdBody).toContain('NBI-CCD');
    expect(mdBody).toContain('NCC-OSAEC-CSAEM');
    expect(mdBody).toContain('PHT');
  });

  it('rejects Stage 3 anti-spam photos, deletes the temporary R2 draft, and stores nothing', async () => {
    enableMockR2AndCloudflareCsamEnv();
    process.env.GEMINI_API_KEY = 'gem-test';

    const r2Key = 'reports/1790000000000-spam9999.webp';
    const r2Objects = new Map<string, Buffer>([
      [r2Key, Buffer.from('promo-flyer-webp')],
    ]);

    global.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('.r2.cloudflarestorage.com/')) {
        const parsed = new URL(url);
        const key = decodeURIComponent(parsed.pathname.replace(/^\/civicreporter-media\//, ''));
        const method = (init?.method || (input instanceof Request ? input.method : 'GET')).toUpperCase();
        if (method === 'GET') {
          const obj = r2Objects.get(key);
          if (!obj) return new Response('Not Found', { status: 404 });
          return new Response(new Uint8Array(obj), {
            status: 200,
            headers: { 'content-type': 'image/webp' },
          });
        }
        if (method === 'DELETE') {
          r2Objects.delete(key);
          return new Response(null, { status: 204 });
        }
      }
      return new Response('Not Found', { status: 404 });
    }) as unknown as typeof fetch;

    generateContentMock.mockResolvedValueOnce({
      text: JSON.stringify({
        safetyAndSpamStatus: 'spam_ad_or_promo',
        spamConfidence: 0.94,
        rejectionReason: 'Promotional product flyer rather than an outdoor street issue.',
        category: 'roads_potholes',
        description: 'Advertisement flyer',
      }),
    });

    const csamProbeToken = createCsamProbeClearanceToken({ key: r2Key });
    const draftDeleteToken = createDraftDeleteToken({ key: r2Key });
    // The route only ever analyses the bounded frame, so the spam verdict is reached from the
    // frame the client compresses (never from the stored photo).
    const frameBytes = Buffer.from('bounded-analysis-frame');
    const analyzeRes = await analyzePhotoPost(
      makeJsonPostRequest(
        'http://localhost:3000/api/gemini/analyze-photo',
        {
          imageDataUrl: `data:image/webp;base64,${frameBytes.toString('base64')}`,
          r2Key,
          csamProbeToken,
          draftDeleteToken,
        },
        { 'x-forwarded-for': '127.0.20.5' }
      )
    );

    expect(analyzeRes.status).toBe(422);
    const analyzeJson = await analyzeRes.json();
    expect(analyzeJson.ok).toBe(false);
    expect(analyzeJson.code).toBe('SPAM_OR_OFF_TOPIC');
    expect(analyzeJson.terminal).toBeUndefined();
    expect(r2Objects.has(r2Key)).toBe(false);
    expect(r2Objects.size).toBe(0);

    const listRes = await internalListGet(
      new NextRequest('http://localhost:3000/api/internal/csam-incidents', {
        headers: { Authorization: `Bearer ${process.env.CSAM_ADMIN_SECRET}` },
      })
    );
    const listJson = await listRes.json();
    expect(listJson.incidents).toHaveLength(0);

    // The stored artifact is never promoted to the analysis image: a request that carries
    // only the R2 key fails open (retryable skip) instead of paying for a 1200 px analysis.
    const r2OnlyRes = await analyzePhotoPost(
      makeJsonPostRequest(
        'http://localhost:3000/api/gemini/analyze-photo',
        { r2Key, csamProbeToken, draftDeleteToken },
        { 'x-forwarded-for': '127.0.20.6' }
      )
    );
    expect(r2OnlyRes.status).toBe(200);
    const r2OnlyJson = await r2OnlyRes.json();
    expect(r2OnlyJson.ok).toBe(false);
    expect(r2OnlyJson.skipped).toBe(true);
    expect(r2OnlyJson.retryable).toBe(true);
  });

  it('blocks /cdn/quarantine/* with 403 and triggers 451 takedown if R2 upstream returns 451', async () => {
    enableMockR2AndCloudflareCsamEnv();

    const quarantineRes = await cdnGet(
      new NextRequest('http://localhost:3000/cdn/quarantine/csam/CSAM-1/evidence.bin'),
      { params: Promise.resolve({ key: ['quarantine', 'csam', 'CSAM-1', 'evidence.bin'] }) }
    );
    expect(quarantineRes.status).toBe(403);

    const publicKey = 'reports/1790000000000-cdn451aa.webp';
    global.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('.r2.cloudflarestorage.com/')) {
        return new Response('Legal block', {
          status: 451,
          headers: { 'cf-ray': 'cdn-ray-451' },
        });
      }
      return new Response(null, { status: 204 });
    }) as unknown as typeof fetch;

    const cdnRes = await cdnGet(
      new NextRequest(`http://localhost:3000/cdn/${publicKey}`),
      { params: Promise.resolve({ key: ['reports', '1790000000000-cdn451aa.webp'] }) }
    );
    expect(cdnRes.status).toBe(451);
    expect(cdnRes.headers.get('cache-control')).toContain('no-store');
  });

  it('enforces draft delete ownership tokens and refuses deleting committed active report media', async () => {
    enableMockR2AndCloudflareCsamEnv();
    const draftKey = 'reports/1790000000000-draft111.webp';
    const activeKey = 'reports/1790000000000-active22.webp';
    const r2Objects = new Set<string>([draftKey, activeKey]);

    storeHarness.setDbState(
      makeEmptyDbState({
        reports: {
          '9X8Y7Z': makeReportRecord({
            id: '9X8Y7Z',
            imageUrl: `/cdn/${activeKey}`,
          }),
        },
      })
    );

    global.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const method = (init?.method || (input instanceof Request ? input.method : 'GET')).toUpperCase();
      if (url.includes('.r2.cloudflarestorage.com/') && method === 'DELETE') {
        const parsed = new URL(url);
        const key = decodeURIComponent(parsed.pathname.replace(/^\/civicreporter-media\//, ''));
        r2Objects.delete(key);
        return new Response(null, { status: 204 });
      }
      return new Response(null, { status: 404 });
    }) as unknown as typeof fetch;

    const badTokenRes = await draftDelete(
      new NextRequest('http://localhost:3000/api/uploads/draft', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '127.0.20.6' },
        body: JSON.stringify({ r2Key: draftKey, draftDeleteToken: 'invalid-token' }),
      })
    );
    expect(badTokenRes.status).toBe(403);
    expect(r2Objects.has(draftKey)).toBe(true);

    const activeRes = await draftDelete(
      new NextRequest('http://localhost:3000/api/uploads/draft', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '127.0.20.7' },
        body: JSON.stringify({
          r2Key: activeKey,
          draftDeleteToken: createDraftDeleteToken({ key: activeKey }),
        }),
      })
    );
    expect(activeRes.status).toBe(409);
    expect(r2Objects.has(activeKey)).toBe(true);

    const okRes = await draftDelete(
      new NextRequest('http://localhost:3000/api/uploads/draft', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '127.0.20.8' },
        body: JSON.stringify({
          r2Key: draftKey,
          draftDeleteToken: createDraftDeleteToken({ key: draftKey }),
        }),
      })
    );
    expect(okRes.status).toBe(200);
    expect(r2Objects.has(draftKey)).toBe(false);
  });

  it('verifies HMAC on Cloudflare Email Worker webhook and executes post-submission takedown', async () => {
    enableMockR2AndCloudflareCsamEnv();
    const key = 'reports/1790000000000-email451.webp';
    const r2Objects = new Map<string, Buffer>([
      [key, Buffer.from('post-submit-evidence')],
    ]);

    storeHarness.setDbState(
      makeEmptyDbState({
        reports: {
          '5M4N3P': makeReportRecord({
            id: '5M4N3P',
            imageUrl: `/cdn/${key}`,
          }),
        },
      })
    );

    global.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('.r2.cloudflarestorage.com/')) {
        const parsed = new URL(url);
        const objKey = decodeURIComponent(parsed.pathname.replace(/^\/civicreporter-media\//, ''));
        const method = (init?.method || (input instanceof Request ? input.method : 'GET')).toUpperCase();
        if (method === 'GET') {
          const val = r2Objects.get(objKey);
          return val
            ? new Response(new Uint8Array(val), { status: 200, headers: { 'content-type': 'image/webp' } })
            : new Response('Not Found', { status: 404 });
        }
        if (method === 'PUT') {
          r2Objects.set(objKey, Buffer.from('artifact'));
          return new Response(null, { status: 200 });
        }
        if (method === 'DELETE') {
          r2Objects.delete(objKey);
          return new Response(null, { status: 204 });
        }
      }
      return new Response('Not Found', { status: 404 });
    }) as unknown as typeof fetch;

    const payloadBody = JSON.stringify({
      subject: 'Cloudflare CSAM Tool Match Alert',
      sender: 'noreply@notify.cloudflare.com',
      messageId: '<cf-alert-001@notify.cloudflare.com>',
      cfRay: 'cf-email-ray-999',
      flaggedUrls: [`https://assets.example.ph/${key}`],
      flaggedKeys: [key],
    });

    const badSigRes = await internalAlertPost(
      new NextRequest('http://localhost:3000/api/internal/csam-alert', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Csam-Timestamp': String(Math.floor(Date.now() / 1000)),
          'X-Csam-Signature': '0'.repeat(64),
        },
        body: payloadBody,
      })
    );
    expect(badSigRes.status).toBe(401);

    const ts = String(Math.floor(Date.now() / 1000));
    const sig = crypto
      .createHmac('sha256', process.env.CSAM_WEBHOOK_SECRET || '')
      .update(`${ts}.${payloadBody}`)
      .digest('hex');

    const okAlertRes = await internalAlertPost(
      new NextRequest('http://localhost:3000/api/internal/csam-alert', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Csam-Timestamp': ts,
          'X-Csam-Signature': sig,
        },
        body: payloadBody,
      })
    );
    expect(okAlertRes.status).toBe(200);
    const alertJson = await okAlertRes.json();
    expect(alertJson.ok).toBe(true);
    expect(alertJson.incidentIds.length).toBe(1);
    expect(r2Objects.has(key)).toBe(false);
    expect(storeHarness.getDbState()?.reports['5M4N3P']?.archivedAt).toBeTruthy();
  });
});
