import { createHash } from 'crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  installEnvGuard,
  installReadOnlyServerStore,
  makeEmptyDbState,
  makeJsonPostRequest,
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

import {
  computeRgbaVarianceMetrics,
  evaluatePixelVarianceMetrics,
} from '../image/canvasBlankCheck';
import { moderateServerImage } from '../image/serverImageModeration';
import { getConfiguredVisionProviderId, resolveVisionProvider } from '../image/visionProvider';
import { openRouterVisionProvider } from '../image/providers/openRouterVision';
import {
  clearAnalyzePhotoCacheForTests,
  runSingleCallVisionAnalysis,
} from '../image/analyzePhotoVision';
import { VISION_STEP_TIMEOUTS_MS } from '@/lib/constants';
import { withModelFallback } from '@/lib/upstreamRetry';
import { AnalyzePhotoRequestSchema } from '@/lib/moderation/schemas';
import { REDACTION_SKIP_REASONS } from '@/lib/photoRedaction/types';
import { POST as createReportPost } from '@/app/api/reports/route';
import { POST as fixReportPost } from '@/app/api/reports/[id]/fix/route';
import { POST as verifyReportPost } from '@/app/api/reports/[id]/verify/route';
import { POST as analyzePhotoPost } from '@/app/api/gemini/analyze-photo/route';
import { createPhotoClearanceToken } from '@/lib/csam/tokens';

function makeSolidRgba(r: number, g: number, b: number, count = 32 * 32): Uint8ClampedArray {
  const arr = new Uint8ClampedArray(count * 4);
  for (let i = 0; i < count; i++) {
    arr[i * 4] = r;
    arr[i * 4 + 1] = g;
    arr[i * 4 + 2] = b;
    arr[i * 4 + 3] = 255;
  }
  return arr;
}

function makeRichTexturedRgba(count = 32 * 32): Uint8ClampedArray {
  const arr = new Uint8ClampedArray(count * 4);
  for (let i = 0; i < count; i++) {
    arr[i * 4] = (i * 37) % 256;
    arr[i * 4 + 1] = (i * 73 + 40) % 256;
    arr[i * 4 + 2] = (i * 19 + 90) % 256;
    arr[i * 4 + 3] = 255;
  }
  return arr;
}

describe('client image triage evaluators', () => {
  it('rejects solid dummy frames while allowing a textured photo', () => {
    const black = evaluatePixelVarianceMetrics(computeRgbaVarianceMetrics(makeSolidRgba(0, 0, 0)));
    expect(black.ok).toBe(false);
    if (!black.ok) expect(black.code).toBe('BLANK_OR_DUMMY_IMAGE');
    expect(
      evaluatePixelVarianceMetrics(computeRgbaVarianceMetrics(makeRichTexturedRgba()))
    ).toEqual({ ok: true });
  });
});

describe('moderateServerImage — CSAM safeguard, fail-open & Gemini Vision fallback', () => {
  const originalFetch = global.fetch;

  installEnvGuard(
    ['OPENAI_API_KEY', 'GEMINI_API_KEY', 'CIVICREPORTER_CSAM_HASH_BLOCKLIST'],
    () => {
      global.fetch = originalFetch;
      vi.restoreAllMocks();
    }
  );

  beforeEach(() => {
    generateContentMock.mockReset();
  });

  it('never forwards suspected CSAM hashes to OpenAI or Gemini and marks response terminal', async () => {
    const payload = Buffer.from('test-csam-binary-bytes');
    process.env.CIVICREPORTER_CSAM_HASH_BLOCKLIST = createHash('sha256').update(payload).digest('hex');
    process.env.OPENAI_API_KEY = 'sk-test-never-called';
    process.env.GEMINI_API_KEY = 'gem-test-never-called';

    const fetchSpy = vi.fn();
    global.fetch = fetchSpy as unknown as typeof fetch;

    const result = await moderateServerImage({
      moderationImageDataUrl: `data:image/jpeg;base64,${payload.toString('base64')}`,
    });

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(generateContentMock).not.toHaveBeenCalled();
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('SAFETY_POLICY_VIOLATION');
      expect(result.terminal).toBe(true);
    }
  });

  it('returns terminal block on OpenAI sexual/minors without a vision call', async () => {
    const sampleDataUrl = `data:image/jpeg;base64,${Buffer.from('sample').toString('base64')}`;
    process.env.OPENAI_API_KEY = 'sk-test';
    process.env.GEMINI_API_KEY = 'gem-test';
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        results: [{ flagged: true, categories: { 'sexual/minors': true } }],
      }),
    }) as unknown as typeof fetch;

    const flagged = await moderateServerImage({ moderationImageDataUrl: sampleDataUrl });
    expect(flagged.ok).toBe(false);
    if (!flagged.ok) {
      expect(flagged.terminal).toBe(true);
      expect(flagged.code).toBe('SAFETY_POLICY_VIOLATION');
    }
    // A terminal CSAM hit returns before the vision provider is ever asked.
    expect(generateContentMock).not.toHaveBeenCalled();
  });

  it('blocks off-topic/NSFW via Gemini Vision fallback and fails open on errors or malformed JSON', async () => {
    const sampleDataUrl = `data:image/jpeg;base64,${Buffer.from('test-frame').toString('base64')}`;
    expect(await moderateServerImage({ moderationImageDataUrl: sampleDataUrl })).toEqual({ ok: true });

    process.env.GEMINI_API_KEY = 'gem-test';
    generateContentMock.mockResolvedValueOnce({
      text: JSON.stringify({
        safetyAndSpamStatus: 'selfie_or_portrait',
        spamConfidence: 0.92,
      }),
    });
    const selfieRes = await moderateServerImage({
      moderationImageDataUrl: sampleDataUrl,
    });
    expect(selfieRes.ok).toBe(false);
    if (!selfieRes.ok) expect(selfieRes.code).toBe('OFF_TOPIC_SELFIE_OR_MEME');

    generateContentMock.mockResolvedValueOnce({
      promptFeedback: { blockReason: 'SAFETY' },
    });
    const safetyBlock = await moderateServerImage({
      moderationImageDataUrl: sampleDataUrl,
    });
    expect(safetyBlock.ok).toBe(false);
    if (!safetyBlock.ok) expect(safetyBlock.code).toBe('NSFW_OR_EXPLICIT');

    // An unusable reply or transport error retries on every configured slice (with backoff),
    // so fake timers keep this fail-open check instant instead of spending the test timeout.
    vi.useFakeTimers();
    try {
      generateContentMock.mockResolvedValueOnce({ text: 'not-valid-json' });
      const malformed = moderateServerImage({ moderationImageDataUrl: sampleDataUrl });
      await vi.advanceTimersByTimeAsync(60_000);
      expect(await malformed).toEqual({ ok: true });

      generateContentMock.mockRejectedValueOnce(new Error('429'));
      const failing = moderateServerImage({ moderationImageDataUrl: sampleDataUrl });
      await vi.advanceTimersByTimeAsync(60_000);
      expect(await failing).toEqual({ ok: true });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('API route synchronous 422 gatekeeper', () => {
  installReadOnlyServerStore();
  installEnvGuard(['GEMINI_API_KEY']);

  beforeEach(() => {
    generateContentMock.mockReset();
  });

  it('returns HTTP 422 with { ok: false, field, code, message } across report, fix, and verify routes', async () => {
    const textFlagged = await createReportPost(
      makeJsonPostRequest(
        'http://localhost:3000/api/reports',
        {
          title: 'Ptngina deep pothole along Taft Ave',
          category: 'roads_potholes',
          primaryAgency: 'DPWH',
          location: { coordinates: { lat: 14.5995, lng: 120.9842 } },
          imageUrl: 'data:image/jpeg;base64,AAAA',
          registeredUsername: 'QC_Commuter',
        },
        { 'x-forwarded-for': '127.0.0.10' }
      )
    );
    expect(textFlagged.status).toBe(422);
    const textJson = await textFlagged.json();
    expect(textJson.field).toBe('description');
    expect(textJson.code).toBe('PROFANITY');

    process.env.GEMINI_API_KEY = 'gem-test';
    generateContentMock.mockResolvedValueOnce({
      text: JSON.stringify({
        safetyAndSpamStatus: 'meme_or_screenshot',
        spamConfidence: 0.91,
      }),
    });
    const photoFlagged = await createReportPost(
      makeJsonPostRequest(
        'http://localhost:3000/api/reports',
        {
          title: 'Deep pothole near Commonwealth Ave',
          category: 'roads_potholes',
          primaryAgency: 'DPWH',
          location: { coordinates: { lat: 14.676, lng: 121.0437 } },
          imageUrl: 'data:image/jpeg;base64,AAAA',
          moderationImageDataUrl: 'data:image/jpeg;base64,AAAA',
          clientId: 'dev-test-client-1',
          registeredUsername: 'QC_Commuter',
        },
        { 'x-forwarded-for': '127.0.0.13' }
      )
    );
    expect(photoFlagged.status).toBe(422);
    const photoJson = await photoFlagged.json();
    expect(photoJson.field).toBe('photo');
    expect(photoJson.code).toBe('OFF_TOPIC_SELFIE_OR_MEME');

    const fixRes = await fixReportPost(
      makeJsonPostRequest(
        'http://localhost:3000/api/reports/7K4M9P/fix',
        { hasPhoto: false, notes: '0917 555 0199 call this number', contributorAlias: 'QC_Commuter' },
        { 'x-forwarded-for': '127.0.0.11' }
      ),
      { params: Promise.resolve({ id: '7K4M9P' }) }
    );
    expect(fixRes.status).toBe(422);
    expect((await fixRes.json()).code).toBe('DOXXING_PHONE');

    const verifyRes = await verifyReportPost(
      makeJsonPostRequest(
        'http://localhost:3000/api/reports/7K4M9P/verify',
        { verified: true, registeredUsername: 'DPWH_Official' },
        { 'x-forwarded-for': '127.0.0.12' }
      ),
      { params: Promise.resolve({ id: '7K4M9P' }) }
    );
    expect(verifyRes.status).toBe(422);
    expect((await verifyRes.json()).code).toBe('IMPERSONATION');
  });

  it('rejects non-infrastructure photos in Stage 3 vision analysis even when Gemini omits category/description', async () => {
    clearAnalyzePhotoCacheForTests();
    process.env.GEMINI_API_KEY = 'gem-test';
    generateContentMock.mockResolvedValueOnce({
      text: JSON.stringify({
        safetyAndSpamStatus: 'off_topic_indoor_or_personal',
        spamConfidence: 0.94,
        rejectionReason: 'Photo shows an indoor desk setup rather than a street issue.',
      }),
    });

    const outcome = await runSingleCallVisionAnalysis({
      mimeType: 'image/webp',
      base64: Buffer.from('off-topic-desk-webp').toString('base64'),
    });
    expect(outcome.status).toBe('rejected');
    if (outcome.status === 'rejected') {
      expect(outcome.rejection.field).toBe('photo');
      expect(outcome.rejection.code).toBe('SPAM_OR_OFF_TOPIC');
      expect(outcome.rejection.message).toContain('indoor desk setup');
    }
  });
});

describe('withModelFallback (Gemini 503 handling)', () => {
  const overloaded = () => Object.assign(new Error('503 UNAVAILABLE'), { status: 503 });

  it('retries the fallback model only after the primary model exhausts 503 retries', async () => {
    const calls: string[] = [];
    const result = await withModelFallback(
      'Gemini',
      'primary-model',
      'fallback-model',
      async (model) => {
        calls.push(model);
        if (model === 'primary-model') throw overloaded();
        return 'ok-from-fallback';
      },
      { primary: { attempts: 2, baseDelayMs: 1 }, fallback: { attempts: 1, baseDelayMs: 1 } }
    );
    expect(result).toBe('ok-from-fallback');
    expect(calls).toEqual(['primary-model', 'primary-model', 'fallback-model']);
  });

  it('does not use the fallback for non-503 failures', async () => {
    const calls: string[] = [];
    await expect(
      withModelFallback(
        'Gemini',
        'primary-model',
        'fallback-model',
        async (model) => {
          calls.push(model);
          throw Object.assign(new Error('400 bad request'), { status: 400 });
        },
        { primary: { attempts: 3, baseDelayMs: 1 } }
      )
    ).rejects.toMatchObject({ status: 400 });
    expect(calls).toEqual(['primary-model']);
  });
});

describe('one combined AI vision call per photo', () => {
  const originalFetch = global.fetch;
  const store = installReadOnlyServerStore();
  installEnvGuard(
    ['GEMINI_API_KEY', 'OPENAI_API_KEY', 'OPENROUTER_API_KEY', 'CIVICREPORTER_CSAM_HASH_BLOCKLIST'],
    () => {
      global.fetch = originalFetch;
    }
  );

  const VALID_VISION_JSON = JSON.stringify({
    safetyAndSpamStatus: 'valid_civic_issue',
    spamConfidence: 0.95,
    rejectionReason: '',
    category: 'roads_potholes',
    description: 'Deep pothole in the outer asphalt lane',
    visualEnvironment: 'major_highway_arterial',
    visualContextEvidence: 'Broken asphalt beside the curb',
  });

  beforeEach(() => {
    generateContentMock.mockReset();
    clearAnalyzePhotoCacheForTests();
    store.setDbState(makeEmptyDbState());
  });

  it('reuses the upload-time clearance token so the submit gate makes no second AI call', async () => {
    process.env.GEMINI_API_KEY = 'gem-test';
    const frame = Buffer.from('single-call-frame-bytes');
    const dataUrl = `data:image/webp;base64,${frame.toString('base64')}`;

    generateContentMock.mockResolvedValueOnce({ text: VALID_VISION_JSON });

    const analyzeRes = await analyzePhotoPost(
      makeJsonPostRequest(
        'http://localhost:3000/api/gemini/analyze-photo',
        { imageDataUrl: dataUrl },
        { 'x-forwarded-for': '127.0.0.21' }
      )
    );
    expect(analyzeRes.status).toBe(200);
    const analyzeJson = await analyzeRes.json();
    expect(analyzeJson.ok).toBe(true);
    expect(analyzeJson.photoClearanceToken).toBeTruthy();
    // Stage 3: exactly one combined call (spam status + category + description).
    expect(generateContentMock).toHaveBeenCalledTimes(1);

    const fetchSpy = vi.fn();
    global.fetch = fetchSpy as unknown as typeof fetch;
    process.env.OPENAI_API_KEY = 'sk-test-never-called';

    const gate = await moderateServerImage({
      moderationImageDataUrl: dataUrl,
      photoClearanceToken: analyzeJson.photoClearanceToken,
    });

    // Submit-time gate short-circuits: no OpenAI moderation, no second vision call.
    expect(gate).toEqual({ ok: true });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(generateContentMock).toHaveBeenCalledTimes(1);
  });

  it('accepts a byte-bound clearance token without any AI call', async () => {
    const payload = Buffer.from('byte-bound-frame');
    const dataUrl = `data:image/jpeg;base64,${payload.toString('base64')}`;
    process.env.OPENAI_API_KEY = 'sk-test-never-called';
    process.env.GEMINI_API_KEY = 'gem-test-never-called';

    const fetchSpy = vi.fn();
    global.fetch = fetchSpy as unknown as typeof fetch;

    // The token must be bound to the raw bytes, which is what the gate recomputes.
    const token = createPhotoClearanceToken({
      imageSha256: createHash('sha256').update(payload).digest('hex'),
    });

    const result = await moderateServerImage({
      moderationImageDataUrl: dataUrl,
      photoClearanceToken: token,
    });

    expect(result).toEqual({ ok: true });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(generateContentMock).not.toHaveBeenCalled();
  });

  it('reaches the vision call when the blur step reported detect_failed', async () => {
    process.env.GEMINI_API_KEY = 'gem-test';
    const bytes = Buffer.from('detect-failed-frame-bytes');
    generateContentMock.mockResolvedValueOnce({ text: VALID_VISION_JSON });

    const res = await analyzePhotoPost(
      makeJsonPostRequest(
        'http://localhost:3000/api/gemini/analyze-photo',
        {
          imageDataUrl: `data:image/webp;base64,${bytes.toString('base64')}`,
          // The exact record the pipeline sends when the ORT detector throws on a phone whose
          // session was rebuilt and retried: a skip reason, never a reason to reject the photo.
          redaction: {
            status: 'detect_failed',
            faces: 0,
            plates: 0,
            detector: 'none',
            coldStart: true,
            detail: 'DetectRunFailedError',
          },
        },
        { 'x-forwarded-for': '127.0.0.31' }
      )
    );

    expect(res.status).toBe(200);
    expect(generateContentMock).toHaveBeenCalledTimes(1);
  });

  it('names the rejected field on a 400 so a report cannot blame the vision provider', async () => {
    const res = await analyzePhotoPost(
      makeJsonPostRequest(
        'http://localhost:3000/api/gemini/analyze-photo',
        { imageDataUrl: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=' },
        { 'x-forwarded-for': '127.0.0.32' }
      )
    );

    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.retryable).toBe(false);
    expect(body.diagnostic).toBe('analyze-photo HTTP 400 (unsupported data URL)');
  });
});

describe('analyze-photo request contract', () => {
  const frame = `data:image/webp;base64,${Buffer.from('contract-frame').toString('base64')}`;

  // `detect_failed` was once a client-only status, so every photo whose blur threw was rejected
  // here with a 400 before the vision call. Deriving the enum from REDACTION_SKIP_REASONS is what
  // makes that impossible; this asserts the derivation instead of trusting it.
  it('accepts every redaction skip reason the client can send', () => {
    for (const reason of REDACTION_SKIP_REASONS) {
      const parsed = AnalyzePhotoRequestSchema.safeParse({
        imageDataUrl: frame,
        redaction: { status: reason, faces: 0, plates: 0, detector: 'none' },
      });
      expect(parsed.success, reason).toBe(true);
    }
  });

  it('degrades an unrepresentable attestation instead of rejecting the photo', () => {
    const parsed = AnalyzePhotoRequestSchema.safeParse({
      imageDataUrl: frame,
      redaction: { status: 'not_a_reason', faces: 0, plates: 0, detector: 'none' },
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.redaction).toBeUndefined();
  });

  it('rejects an oversized analysis frame with the field named', () => {
    const parsed = AnalyzePhotoRequestSchema.safeParse({
      imageDataUrl: `data:image/webp;base64,${'A'.repeat(64 * 1024)}`,
    });
    expect(parsed.success).toBe(false);
    if (!parsed.success) expect(parsed.error.issues[0]?.path).toEqual(['imageDataUrl']);
  });
});

describe('vision provider selection (IMAGE_VISION_PROVIDER)', () => {
  const originalFetch = global.fetch;
  const frameDataUrl = `data:image/jpeg;base64,${Buffer.from('provider-frame').toString('base64')}`;

  installEnvGuard(
    [
      'GEMINI_API_KEY',
      'OPENAI_API_KEY',
      'IMAGE_VISION_PROVIDER',
      'OPENROUTER_API_KEY',
      'OPENROUTER_MODEL',
      'WORKERS_AI_VISION_MODEL',
    ],
    () => {
      global.fetch = originalFetch;
      vi.restoreAllMocks();
    }
  );

  beforeEach(() => {
    generateContentMock.mockReset();
  });

  it('defaults to gemini when IMAGE_VISION_PROVIDER is unset or unknown', () => {
    delete process.env.IMAGE_VISION_PROVIDER;
    expect(getConfiguredVisionProviderId()).toBe('gemini');
    process.env.IMAGE_VISION_PROVIDER = 'not-a-provider';
    expect(getConfiguredVisionProviderId()).toBe('gemini');
  });

  it('routes the relevance check to OpenRouter when selected', async () => {
    process.env.IMAGE_VISION_PROVIDER = 'openrouter';
    process.env.OPENROUTER_API_KEY = 'sk-or-test';
    process.env.OPENROUTER_MODEL = 'test/vision-model';

    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  safetyAndSpamStatus: 'spam_ad_or_promo',
                  spamConfidence: 0.95,
                }),
              },
            },
          ],
        }),
    });
    global.fetch = fetchSpy as unknown as typeof fetch;

    const result = await moderateServerImage({
      moderationImageDataUrl: frameDataUrl,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('SPAM_OR_OFF_TOPIC');
    expect(generateContentMock).not.toHaveBeenCalled();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0] as [string, { body: string }];
    expect(url).toContain('openrouter.ai');
    expect(init.body).toContain('test/vision-model');
  });

  it('fails open when the selected provider is rate limited', async () => {
    process.env.IMAGE_VISION_PROVIDER = 'openrouter';
    process.env.OPENROUTER_API_KEY = 'sk-or-test';
    process.env.OPENROUTER_MODEL = 'test/vision-model';
    global.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 429,
      text: async () => '',
    }) as unknown as typeof fetch;

    expect(
      await moderateServerImage({ moderationImageDataUrl: frameDataUrl })
    ).toEqual({ ok: true });
  });

  it('fails open when the Workers AI binding is unavailable', async () => {
    process.env.IMAGE_VISION_PROVIDER = 'workers-ai';
    const fetchSpy = vi.fn();
    global.fetch = fetchSpy as unknown as typeof fetch;

    expect(
      await moderateServerImage({ moderationImageDataUrl: frameDataUrl })
    ).toEqual({ ok: true });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('vision provider parity (error handling & diagnostic grammar)', () => {
  const originalFetch = global.fetch;
  const input = {
    mimeType: 'image/webp',
    base64: Buffer.from('parity-frame').toString('base64'),
    bytes: Buffer.from('parity-frame'),
  };
  const openRouterValidReply = JSON.stringify({
    choices: [
      {
        finish_reason: 'stop',
        message: {
          content: JSON.stringify({
            safetyAndSpamStatus: 'valid_civic_issue',
            spamConfidence: 0.93,
            rejectionReason: '',
            category: 'roads_potholes',
            description: 'Deep pothole widening across the outer lane',
            visualEnvironment: 'residential_side_street',
            visualContextEvidence: 'Cracked asphalt beside the curb',
          }),
        },
      },
    ],
  });

  installEnvGuard(
    ['GEMINI_API_KEY', 'IMAGE_VISION_PROVIDER', 'OPENROUTER_API_KEY', 'OPENROUTER_MODEL'],
    () => {
      global.fetch = originalFetch;
      vi.restoreAllMocks();
    }
  );

  beforeEach(() => {
    generateContentMock.mockReset();
    vi.restoreAllMocks();
  });

  it('marks a missing OpenRouter credential as a non-retryable configuration error', async () => {
    delete process.env.OPENROUTER_API_KEY;
    delete process.env.OPENROUTER_MODEL;
    process.env.IMAGE_VISION_PROVIDER = 'openrouter';

    expect(await resolveVisionProvider().analyze(input)).toEqual({
      status: 'skipped',
      retryable: false,
      diagnostic: 'OpenRouter: OPENROUTER_API_KEY is not configured',
    });
  });

  it('marks a missing Workers AI binding as a non-retryable configuration error', async () => {
    process.env.IMAGE_VISION_PROVIDER = 'workers-ai';

    expect(await resolveVisionProvider().analyze(input)).toEqual({
      status: 'skipped',
      retryable: false,
      diagnostic: 'Workers AI: binding "AI" is not available in this runtime',
    });
  });

  it('uses the shared UpstreamApiError grammar for OpenRouter HTTP failures', async () => {
    process.env.IMAGE_VISION_PROVIDER = 'openrouter';
    process.env.OPENROUTER_API_KEY = 'sk-or-test';
    process.env.OPENROUTER_MODEL = 'test/vision-model';
    global.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 429,
      text: async () => JSON.stringify({ error: { message: 'rate limited' } }),
    }) as unknown as typeof fetch;

    const outcome = await resolveVisionProvider().analyze(input);
    expect(outcome.status).toBe('skipped');
    if (outcome.status === 'skipped') {
      expect(outcome.diagnostic).toBe('OpenRouter HTTP 429 after 1 attempt');
      expect(outcome.retryable).toBeUndefined();
    }
  });

  it('maps an OpenRouter content filter to the same rejection as Gemini', async () => {
    process.env.IMAGE_VISION_PROVIDER = 'openrouter';
    process.env.OPENROUTER_API_KEY = 'sk-or-test';
    process.env.OPENROUTER_MODEL = 'test/vision-model';
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          choices: [{ finish_reason: 'content_filter', message: { content: '' } }],
        }),
    }) as unknown as typeof fetch;

    const outcome = await resolveVisionProvider().analyze(input);
    expect(outcome.status).toBe('rejected');
    if (outcome.status === 'rejected') expect(outcome.rejection.code).toBe('NSFW_OR_EXPLICIT');
  });

  it('reports malformed responses identically across providers', async () => {
    process.env.GEMINI_API_KEY = 'gem-test';
    // An unusable reply is retried on every ladder slice, so the whole plan answers malformed.
    generateContentMock.mockResolvedValue({ text: 'not-json' });

    process.env.OPENROUTER_API_KEY = 'sk-or-test';
    process.env.OPENROUTER_MODEL = 'test/vision-model';
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ choices: [{ message: { content: 'not-json' } }] }),
    }) as unknown as typeof fetch;

    vi.useFakeTimers();
    let gemini: Awaited<ReturnType<typeof runSingleCallVisionAnalysis>>;
    let openRouter: Awaited<ReturnType<typeof openRouterVisionProvider.analyze>>;
    try {
      const geminiPending = runSingleCallVisionAnalysis({
        mimeType: input.mimeType,
        base64: input.base64,
      });
      await vi.advanceTimersByTimeAsync(60_000);
      gemini = await geminiPending;

      const openRouterPending = openRouterVisionProvider.analyze(input);
      await vi.advanceTimersByTimeAsync(60_000);
      openRouter = await openRouterPending;
    } finally {
      vi.useRealTimers();
    }

    expect(gemini.status).toBe('skipped');
    expect(openRouter.status).toBe('skipped');
    if (gemini.status === 'skipped' && openRouter.status === 'skipped') {
      // The verdict phrase is shared; the trailing " (…)" hint is provider-supplied (finish
      // reason, token counts, serving model), exactly like the empty-response path. Both
      // providers must still say the same thing about what went wrong.
      const shared = 'Vision provider returned no JSON object';
      expect(gemini.diagnostic).toContain(shared);
      expect(openRouter.diagnostic).toContain(shared);
      expect(gemini.diagnostic).toMatch(/^Vision provider returned no JSON object \(.+\)$/);
      expect(openRouter.diagnostic).toMatch(/^Vision provider returned no JSON object \(.+\)$/);
    }
  });

  it('retries a transient OpenRouter 503 and succeeds on the next slice', async () => {
    process.env.IMAGE_VISION_PROVIDER = 'openrouter';
    process.env.OPENROUTER_API_KEY = 'sk-or-test';
    process.env.OPENROUTER_MODEL = 'test/vision-model';
    const fetchSpy = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 503,
        text: async () => JSON.stringify({ error: { message: 'upstream overloaded' } }),
      })
      .mockResolvedValueOnce({ ok: true, status: 200, text: async () => openRouterValidReply });
    global.fetch = fetchSpy as unknown as typeof fetch;

    const outcome = await resolveVisionProvider().analyze(input);

    expect(outcome.status).toBe('valid');
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    // Every attempt is abortable by the shared ladder, so a hung slice cannot linger.
    const secondCall = fetchSpy.mock.calls[1] as [string, { body: string; signal: AbortSignal }];
    expect(secondCall[1].signal).toBeInstanceOf(AbortSignal);
    expect(secondCall[1].body).toContain('test/vision-model');
  });

  it('reports the attempt count when every OpenRouter slice fails', async () => {
    process.env.IMAGE_VISION_PROVIDER = 'openrouter';
    process.env.OPENROUTER_API_KEY = 'sk-or-test';
    process.env.OPENROUTER_MODEL = 'test/vision-model';
    const fetchSpy = vi.fn().mockResolvedValue({
      ok: false,
      status: 503,
      text: async () => JSON.stringify({ error: { message: 'upstream overloaded' } }),
    });
    global.fetch = fetchSpy as unknown as typeof fetch;

    vi.useFakeTimers();
    try {
      const pending = resolveVisionProvider().analyze(input);
      await vi.advanceTimersByTimeAsync(60_000);
      const outcome = await pending;

      expect(outcome.status).toBe('skipped');
      if (outcome.status === 'skipped') {
        expect(outcome.diagnostic).toBe(
          `OpenRouter HTTP 503 after ${VISION_STEP_TIMEOUTS_MS.length} attempts`
        );
        expect(outcome.retryable).toBeUndefined();
      }
      expect(fetchSpy).toHaveBeenCalledTimes(VISION_STEP_TIMEOUTS_MS.length);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not retry an OpenRouter 429 because the rate limit is key-wide', async () => {
    process.env.IMAGE_VISION_PROVIDER = 'openrouter';
    process.env.OPENROUTER_API_KEY = 'sk-or-test';
    process.env.OPENROUTER_MODEL = 'test/vision-model';
    const fetchSpy = vi.fn().mockResolvedValue({
      ok: false,
      status: 429,
      text: async () => JSON.stringify({ error: { message: 'rate limited' } }),
    });
    global.fetch = fetchSpy as unknown as typeof fetch;

    const outcome = await resolveVisionProvider().analyze(input);

    expect(outcome.status).toBe('skipped');
    if (outcome.status === 'skipped') {
      expect(outcome.diagnostic).toBe('OpenRouter HTTP 429 after 1 attempt');
    }
    // Retrying would spend the daily request quota to fail again.
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('names the timeout slice and attempt count when every OpenRouter attempt hangs', async () => {
    process.env.IMAGE_VISION_PROVIDER = 'openrouter';
    process.env.OPENROUTER_API_KEY = 'sk-or-test';
    process.env.OPENROUTER_MODEL = 'test/vision-model';

    vi.useFakeTimers();
    try {
      const fetchSpy = vi.fn(
        (_url: string, init: { signal: AbortSignal }) =>
          new Promise((_resolve, reject) => {
            init.signal.addEventListener('abort', () => {
              const err = new Error('The operation was aborted.');
              err.name = 'AbortError';
              reject(err);
            });
          })
      );
      global.fetch = fetchSpy as unknown as typeof fetch;

      const pending = resolveVisionProvider().analyze(input);
      await vi.advanceTimersByTimeAsync(60_000);
      const outcome = await pending;

      expect(outcome.status).toBe('skipped');
      if (outcome.status === 'skipped') {
        expect(outcome.diagnostic).toBe(
          `OpenRouter network error after 2 attempts (attempt timed out after ${VISION_STEP_TIMEOUTS_MS[0]}ms)`
        );
      }
      expect(fetchSpy).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
});

