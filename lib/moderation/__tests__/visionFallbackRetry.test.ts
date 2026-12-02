import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const generateContentMock = vi.hoisted(() => vi.fn());

vi.mock('@google/genai', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@google/genai')>();
  class MockGoogleGenAI {
    models = { generateContent: generateContentMock };
  }
  return { ...actual, GoogleGenAI: MockGoogleGenAI };
});

import {
  GEMINI_VISION_FALLBACK_MODEL,
  GEMINI_VISION_MODEL,
  OPENROUTER_VISION_MODEL,
} from '@/lib/constants';
import { UpstreamApiError, withUpstreamDeadline } from '@/lib/upstreamRetry';
import {
  clearAnalyzePhotoCacheForTests,
  runSingleCallVisionAnalysis,
} from '../image/analyzePhotoVision';
import { resetOpenRouterVisionStateForTests } from '../image/openRouterVision';

const VALID_VISION_JSON = JSON.stringify({
  safetyAndSpamStatus: 'valid_civic_issue',
  spamConfidence: 0.95,
  rejectionReason: '',
  category: 'roads_potholes',
  description: 'Deep pothole in the outer asphalt lane',
  visualEnvironment: 'major_highway_arterial',
  visualContextEvidence: 'Broken asphalt beside the curb',
});

function statusError(status: number) {
  return Object.assign(new Error(`HTTP ${status}`), { status });
}

describe('withUpstreamDeadline', () => {
  it('retries a 504 across steps and reports where it succeeded', async () => {
    const calls: string[] = [];
    const outcome = await withUpstreamDeadline(
      'Gemini',
      [
        {
          label: 'primary',
          timeoutMs: 200,
          run: async () => {
            calls.push('primary');
            throw statusError(504);
          },
        },
        {
          label: 'fallback',
          timeoutMs: 200,
          run: async () => {
            calls.push('fallback');
            return 'ok';
          },
        },
      ],
      { totalBudgetMs: 5_000, backoffMs: 1, jitter: false }
    );

    expect(outcome).toMatchObject({ result: 'ok', attempts: 2, label: 'fallback' });
    expect(calls).toEqual(['primary', 'fallback']);
  });

  it('aborts an attempt that outlives its slice and advances to the next step', async () => {
    let sawAbort = false;
    const outcome = await withUpstreamDeadline(
      'Gemini',
      [
        {
          label: 'slow',
          timeoutMs: 30,
          run: (signal) =>
            new Promise<string>((_resolve, reject) => {
              signal.addEventListener('abort', () => {
                sawAbort = true;
                reject(new Error('aborted by attempt deadline'));
              });
            }),
        },
        { label: 'fast', timeoutMs: 200, run: async () => 'recovered' },
      ],
      { totalBudgetMs: 2_000, backoffMs: 1, jitter: false, minAttemptMs: 50 }
    );

    expect(outcome.result).toBe('recovered');
    expect(sawAbort).toBe(true);
  });

  it('treats an attempt that ignores its abort signal as a timeout', async () => {
    const outcome = await withUpstreamDeadline(
      'Gemini',
      [
        { label: 'hung', timeoutMs: 25, run: () => new Promise<string>(() => {}) },
        { label: 'fast', timeoutMs: 200, run: async () => 'recovered' },
      ],
      { totalBudgetMs: 2_000, backoffMs: 1, jitter: false, minAttemptMs: 50 }
    );

    expect(outcome.result).toBe('recovered');
    expect(outcome.attempts).toBe(2);
  });

  it('stops immediately when the caller already aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    const run = vi.fn(async () => 'never');

    await expect(
      withUpstreamDeadline('Gemini', [{ label: 'primary', timeoutMs: 200, run }], {
        totalBudgetMs: 2_000,
        callerSignal: controller.signal,
      })
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(run).not.toHaveBeenCalled();
  });

  it('does not retry a non-retryable 400', async () => {
    const run = vi.fn(async () => {
      throw statusError(400);
    });

    await expect(
      withUpstreamDeadline('Gemini', [{ label: 'primary', timeoutMs: 200, run }], {
        totalBudgetMs: 5_000,
        backoffMs: 1,
        jitter: false,
      })
    ).rejects.toBeInstanceOf(UpstreamApiError);
    expect(run).toHaveBeenCalledTimes(1);
  });
});

describe('vision ladder in runSingleCallVisionAnalysis', () => {
  beforeEach(() => {
    generateContentMock.mockReset();
    process.env.GEMINI_API_KEY = 'gem-test';
    clearAnalyzePhotoCacheForTests();
  });

  afterEach(() => {
    delete process.env.GEMINI_API_KEY;
  });

  it('recovers when the first attempt is overloaded (503)', async () => {
    generateContentMock.mockRejectedValueOnce(statusError(503));
    generateContentMock.mockResolvedValueOnce({ text: VALID_VISION_JSON });

    const outcome = await runSingleCallVisionAnalysis({
      mimeType: 'image/webp',
      base64: Buffer.from('frame-a').toString('base64'),
    });

    expect(outcome.status).toBe('valid');
    expect(generateContentMock).toHaveBeenCalledTimes(2);

    // Every attempt uses the vision model pair, is abortable, and tells the SDK to make
    // exactly one HTTP call (no hidden SDK retry loop underneath our own budget).
    const firstCall = generateContentMock.mock.calls[0][0];
    expect(firstCall.model).toBe(GEMINI_VISION_MODEL);
    expect(firstCall.config.abortSignal).toBeInstanceOf(AbortSignal);
    expect(firstCall.config.httpOptions.retryOptions).toEqual({ attempts: 1 });
  });

  it('falls back to the configured light vision fallback model after 504s', async () => {
    generateContentMock.mockRejectedValueOnce(statusError(504));
    generateContentMock.mockRejectedValueOnce(statusError(504));
    generateContentMock.mockResolvedValueOnce({ text: VALID_VISION_JSON });

    const outcome = await runSingleCallVisionAnalysis({
      mimeType: 'image/webp',
      base64: Buffer.from('frame-b').toString('base64'),
    });

    expect(outcome.status).toBe('valid');
    expect(generateContentMock).toHaveBeenCalledTimes(3);
    expect(generateContentMock.mock.calls[2][0].model).toBe(GEMINI_VISION_FALLBACK_MODEL);
  });

  it('reports the attempt count in the diagnostic when every attempt fails', async () => {
    generateContentMock.mockRejectedValue(statusError(503));

    const outcome = await runSingleCallVisionAnalysis({
      mimeType: 'image/webp',
      base64: Buffer.from('frame-c').toString('base64'),
    });

    expect(outcome.status).toBe('skipped');
    if (outcome.status === 'skipped') {
      expect(outcome.diagnostic).toContain('after 3 attempts');
      expect(outcome.diagnostic).toContain('503');
    }
    expect(generateContentMock).toHaveBeenCalledTimes(3);
  });
});

describe('OpenRouter free-model fallback for the combined photo analysis', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    generateContentMock.mockReset();
    process.env.GEMINI_API_KEY = 'gem-test';
    clearAnalyzePhotoCacheForTests();
    resetOpenRouterVisionStateForTests();
  });

  afterEach(() => {
    delete process.env.GEMINI_API_KEY;
    delete process.env.OPENROUTER_API_KEY;
    global.fetch = originalFetch;
  });

  const openRouterSuccess = () =>
    vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          choices: [{ finish_reason: 'stop', message: { content: VALID_VISION_JSON } }],
        }),
    });

  it('stays out of the ladder when OPENROUTER_API_KEY is unset', async () => {
    const fetchSpy = vi.fn();
    global.fetch = fetchSpy as unknown as typeof fetch;
    generateContentMock.mockRejectedValue(statusError(503));

    const outcome = await runSingleCallVisionAnalysis({
      mimeType: 'image/webp',
      base64: Buffer.from('frame-openrouter-off').toString('base64'),
    });

    expect(outcome.status).toBe('skipped');
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(generateContentMock).toHaveBeenCalledTimes(3);
  });

  it('answers the same combined prompt once every Gemini attempt has failed', async () => {
    process.env.OPENROUTER_API_KEY = 'or-test';
    const fetchSpy = openRouterSuccess();
    global.fetch = fetchSpy as unknown as typeof fetch;
    generateContentMock.mockRejectedValue(statusError(503));

    const outcome = await runSingleCallVisionAnalysis({
      mimeType: 'image/webp',
      base64: Buffer.from('frame-openrouter-on').toString('base64'),
    });

    expect(outcome.status).toBe('valid');
    if (outcome.status === 'valid') {
      expect(outcome.category).toBe('roads_potholes');
      expect(outcome.description).toContain('pothole');
    }
    expect(generateContentMock).toHaveBeenCalledTimes(3);
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://openrouter.ai/api/v1/chat/completions');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer or-test');

    const body = JSON.parse(String(init.body));
    expect(body.model).toBe(OPENROUTER_VISION_MODEL);
    // A single request carries the image AND the combined spam + description schema.
    expect(body.messages[1].content[1].image_url.url).toMatch(/^data:image\/webp;base64,/);
    const schema = body.response_format.json_schema.schema;
    expect(schema.properties.safetyAndSpamStatus).toBeDefined();
    expect(schema.properties.category).toBeDefined();
    expect(schema.properties.description).toBeDefined();
    expect(schema.properties.visualEnvironment).toBeDefined();
  });

  it('runs the combined analysis with OpenRouter alone when no Gemini key is configured', async () => {
    delete process.env.GEMINI_API_KEY;
    process.env.OPENROUTER_API_KEY = 'or-test';
    const fetchSpy = openRouterSuccess();
    global.fetch = fetchSpy as unknown as typeof fetch;

    const outcome = await runSingleCallVisionAnalysis({
      mimeType: 'image/webp',
      base64: Buffer.from('frame-openrouter-only').toString('base64'),
    });

    expect(outcome.status).toBe('valid');
    expect(generateContentMock).not.toHaveBeenCalled();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('reports OpenRouter in the diagnostic when the free tier is rate limited', async () => {
    process.env.OPENROUTER_API_KEY = 'or-test';
    global.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 429,
      text: async () => JSON.stringify({ error: { code: 429, message: 'Rate limit exceeded' } }),
    }) as unknown as typeof fetch;
    generateContentMock.mockRejectedValue(statusError(503));

    const outcome = await runSingleCallVisionAnalysis({
      mimeType: 'image/webp',
      base64: Buffer.from('frame-openrouter-429').toString('base64'),
    });

    expect(outcome.status).toBe('skipped');
    if (outcome.status === 'skipped') {
      expect(outcome.diagnostic).toContain('OpenRouter');
      expect(outcome.diagnostic).toContain('429');
    }
  });

  it('maps a provider content filter to the explicit-content rejection', async () => {
    process.env.OPENROUTER_API_KEY = 'or-test';
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({ choices: [{ finish_reason: 'content_filter', message: { content: '' } }] }),
    }) as unknown as typeof fetch;
    generateContentMock.mockRejectedValue(statusError(503));

    const outcome = await runSingleCallVisionAnalysis({
      mimeType: 'image/webp',
      base64: Buffer.from('frame-openrouter-filtered').toString('base64'),
    });

    expect(outcome.status).toBe('rejected');
    if (outcome.status === 'rejected') {
      expect(outcome.rejection.code).toBe('NSFW_OR_EXPLICIT');
    }
  });

  it('retries once without response_format when the endpoint rejects structured outputs', async () => {
    process.env.OPENROUTER_API_KEY = 'or-test';
    const fetchSpy = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 400,
        text: async () =>
          JSON.stringify({ error: { message: 'response_format json_schema is not supported' } }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            choices: [{ finish_reason: 'stop', message: { content: VALID_VISION_JSON } }],
          }),
      });
    global.fetch = fetchSpy as unknown as typeof fetch;
    generateContentMock.mockRejectedValue(statusError(503));

    const outcome = await runSingleCallVisionAnalysis({
      mimeType: 'image/webp',
      base64: Buffer.from('frame-openrouter-no-schema').toString('base64'),
    });

    expect(outcome.status).toBe('valid');
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    const secondBody = JSON.parse(String(fetchSpy.mock.calls[1][1].body));
    expect(secondBody.response_format).toBeUndefined();
  });
});

