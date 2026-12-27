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
  GEMINI_VISION_THINKING_BUDGET,
  GEMINI_VISION_THINKING_LEVEL,
  VISION_ATTEMPT_BACKOFF_MS,
  VISION_MAX_OUTPUT_TOKENS,
  VISION_STEP_TIMEOUTS_MS,
} from '@/lib/constants';
import { UpstreamApiError, withUpstreamDeadline } from '@/lib/upstreamRetry';
import {
  clearAnalyzePhotoCacheForTests,
  resetVisionOptionalConfigForTests,
  runSingleCallVisionAnalysis,
} from '../image/analyzePhotoVision';
import {
  buildGeminiSystemInstruction,
  buildVisionSystemInstruction,
} from '../image/visionContract';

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
    // The optional-config rejection is sticky per isolate, so it must not leak between cases.
    resetVisionOptionalConfigForTests();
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

  it('falls back to the configured light vision fallback model after a 504', async () => {
    generateContentMock.mockRejectedValueOnce(statusError(504));
    generateContentMock.mockResolvedValueOnce({ text: VALID_VISION_JSON });

    const outcome = await runSingleCallVisionAnalysis({
      mimeType: 'image/webp',
      base64: Buffer.from('frame-b').toString('base64'),
    });

    expect(outcome.status).toBe('valid');
    // Two full slices: the primary vision model, then the fallback vision model.
    expect(generateContentMock).toHaveBeenCalledTimes(2);
    expect(generateContentMock.mock.calls[1][0].model).toBe(GEMINI_VISION_FALLBACK_MODEL);
  });

  it('switches to the fallback model when the primary burns its whole slice', async () => {
    // A timeout is not a reason to retry the model that just timed out: its slice is spent, so
    // the very next slice is the fallback model — and the budget constants must let it start
    // rather than gate it out with the slice unspent.
    vi.useFakeTimers();
    try {
      // The primary never answers; only the ladder's own deadline ends it.
      generateContentMock.mockImplementationOnce(() => new Promise<never>(() => {}));
      generateContentMock.mockResolvedValueOnce({ text: VALID_VISION_JSON });

      const pending = runSingleCallVisionAnalysis({
        mimeType: 'image/webp',
        base64: Buffer.from('frame-timeout').toString('base64'),
      });
      // The whole primary slice, the jitter ceiling of the backoff, and a little slack.
      await vi.advanceTimersByTimeAsync(
        VISION_STEP_TIMEOUTS_MS[0] + Math.ceil(VISION_ATTEMPT_BACKOFF_MS * 1.5) + 500
      );
      const outcome = await pending;

      expect(outcome.status).toBe('valid');
      expect(generateContentMock).toHaveBeenCalledTimes(2);
      expect(generateContentMock.mock.calls[0][0].model).toBe(GEMINI_VISION_MODEL);
      expect(generateContentMock.mock.calls[1][0].model).toBe(GEMINI_VISION_FALLBACK_MODEL);
      expect(generateContentMock.mock.calls[1][0].config.abortSignal).toBeInstanceOf(AbortSignal);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not retry a 429 and reports it as a key-wide rate limit', async () => {
    // A 429 is the credential's rate limit, not a transient blip: a second call spends quota
    // to fail again, and the client would burn its automatic second pass on it too.
    generateContentMock.mockRejectedValue(statusError(429));

    const outcome = await runSingleCallVisionAnalysis({
      mimeType: 'image/webp',
      base64: Buffer.from('frame-429').toString('base64'),
    });

    expect(outcome.status).toBe('skipped');
    if (outcome.status === 'skipped') {
      expect(outcome.diagnostic).toBe('Gemini HTTP 429 after 1 attempt');
      expect(outcome.retryReason).toBe('rate_limit');
    }
    expect(generateContentMock).toHaveBeenCalledTimes(1);
  });

  it('reports the attempt count in the diagnostic when every attempt fails', async () => {
    generateContentMock.mockRejectedValue(statusError(503));

    // The plan length is the contract, not a hardcoded number: derived expectations keep
    // this test honest when the budget-gated ladder is tuned. Fake timers keep the fast
    // 503 backoff ladder instant instead of spending the test timeout on it.
    vi.useFakeTimers();
    try {
      const pending = runSingleCallVisionAnalysis({
        mimeType: 'image/webp',
        base64: Buffer.from('frame-c').toString('base64'),
      });
      await vi.advanceTimersByTimeAsync(60_000);
      const outcome = await pending;

      expect(outcome.status).toBe('skipped');
      if (outcome.status === 'skipped') {
        expect(outcome.diagnostic).toContain(`after ${VISION_STEP_TIMEOUTS_MS.length} attempts`);
        expect(outcome.diagnostic).toContain('503');
      }
      expect(generateContentMock).toHaveBeenCalledTimes(VISION_STEP_TIMEOUTS_MS.length);
    } finally {
      vi.useRealTimers();
    }
  });

  it('uses low thinking by default and reports each attempt latency', async () => {
    // Default env means thinking level `low` (GEMINI_VISION_THINKING_LEVEL): the model's own
    // default is a slower, deeper pass that timed out a production check, while `low` keeps a
    // short deliberation. `minimal` is rejected by gemini-3.8-flash with 400 INVALID_ARGUMENT.
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {});
    try {
      generateContentMock.mockRejectedValueOnce(statusError(503));
      generateContentMock.mockResolvedValueOnce({ text: VALID_VISION_JSON });

      const outcome = await runSingleCallVisionAnalysis({
        mimeType: 'image/webp',
        base64: Buffer.from('frame-d').toString('base64'),
      });

      expect(outcome.status).toBe('valid');
      if (GEMINI_VISION_THINKING_BUDGET === undefined && GEMINI_VISION_THINKING_LEVEL === 'low') {
        expect(generateContentMock.mock.calls[0][0].config.thinkingConfig).toEqual({
          thinkingLevel: 'LOW',
        });
      }

      // One latency line per attempt, which is what the slices are tuned from. Filtered to the
      // per-attempt lines (latencyMs=) so the separate success usage ledger does not count here.
      const visionLines = infoSpy.mock.calls
        .map((call) => call.map(String).join(' '))
        .filter((line) => line.includes('[vision]') && line.includes('latencyMs='));
      expect(visionLines).toHaveLength(2);
      expect(visionLines[0]).toContain('provider=Gemini');
      expect(visionLines[0]).toContain('latencyMs=');
      // The thinking control the attempt actually carried is on every attempt line.
      if (GEMINI_VISION_THINKING_BUDGET === undefined && GEMINI_VISION_THINKING_LEVEL === 'low') {
        expect(visionLines[0]).toContain('thinking=low');
      }
    } finally {
      infoSpy.mockRestore();
    }
  });

  it('retries a rejected request without the optional config so a model mismatch cannot block a photo', async () => {
    // A 400 INVALID_ARGUMENT names a capability-dependent field (`thinking_level`,
    // `media_resolution`). That is a property of the model, not of the photo, so the same
    // attempt is re-issued with only those fields removed.
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      generateContentMock.mockRejectedValueOnce(
        Object.assign(new Error('INVALID_ARGUMENT: thinking_level is not supported'), {
          status: 400,
        })
      );
      generateContentMock.mockResolvedValueOnce({ text: VALID_VISION_JSON });

      const outcome = await runSingleCallVisionAnalysis({
        mimeType: 'image/webp',
        base64: Buffer.from('frame-e').toString('base64'),
      });

      expect(outcome.status).toBe('valid');
      expect(generateContentMock).toHaveBeenCalledTimes(2);

      const [firstCall, retryCall] = generateContentMock.mock.calls.map((call) => call[0]);
      expect(retryCall.model).toBe(firstCall.model);
      if (GEMINI_VISION_THINKING_BUDGET === undefined && GEMINI_VISION_THINKING_LEVEL === 'low') {
        expect(firstCall.config.thinkingConfig).toEqual({ thinkingLevel: 'LOW' });
      }
      expect(retryCall.config.thinkingConfig).toBeUndefined();
      // Only the optional fields are dropped: the image part, prompt, and JSON contract stay.
      expect(retryCall.contents.parts).toHaveLength(2);
      expect(retryCall.config.responseSchema).toEqual(firstCall.config.responseSchema);
      expect(retryCall.config.responseMimeType).toBe('application/json');
      expect(warnSpy).toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('stops sending the optional config once the model has rejected it', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      generateContentMock.mockRejectedValueOnce(
        Object.assign(new Error('INVALID_ARGUMENT: thinking_level is not supported'), {
          status: 400,
        })
      );
      generateContentMock.mockResolvedValue({ text: VALID_VISION_JSON });

      await runSingleCallVisionAnalysis({
        mimeType: 'image/webp',
        base64: Buffer.from('frame-f').toString('base64'),
      });
      generateContentMock.mockClear();

      // Second photo check in the same isolate: no wasted rejected round-trip.
      const outcome = await runSingleCallVisionAnalysis({
        mimeType: 'image/webp',
        base64: Buffer.from('frame-g').toString('base64'),
      });

      expect(outcome.status).toBe('valid');
      expect(generateContentMock).toHaveBeenCalledTimes(1);
      expect(generateContentMock.mock.calls[0][0].config.thinkingConfig).toBeUndefined();
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('reports what Gemini objected to when the request is rejected even without the optional config', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      generateContentMock.mockRejectedValue(
        Object.assign(new Error('INVALID_ARGUMENT: invalid inline_data'), { status: 400 })
      );

      const outcome = await runSingleCallVisionAnalysis({
        mimeType: 'image/webp',
        base64: Buffer.from('frame-h').toString('base64'),
      });

      expect(outcome.status).toBe('skipped');
      if (outcome.status === 'skipped') {
        // Shared grammar, plus the upstream detail that makes a 400 actionable.
        expect(outcome.diagnostic).toContain('Gemini HTTP 400 after 1 attempt');
        expect(outcome.diagnostic).toContain('invalid inline_data');
      }
      // One attempt plus one degraded retry inside it: a 400 is never re-run on another model.
      expect(generateContentMock).toHaveBeenCalledTimes(2);
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('spends the fallback slice when the primary reply is truncated mid-object', async () => {
    // A thinking model that runs out of output tokens stops before the JSON object closes, and
    // the shared parser can only report that as "no JSON object". The next slice is a real
    // second chance, so the ladder must not end the check on attempt one.
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      generateContentMock.mockResolvedValueOnce({
        text: '{"safetyAndSpamStatus":"valid_civic_issue","spamConfidence":0.9,"categ',
        candidates: [{ finishReason: 'MAX_TOKENS' }],
        usageMetadata: { thoughtsTokenCount: 620, candidatesTokenCount: 800 },
      });
      generateContentMock.mockResolvedValueOnce({ text: VALID_VISION_JSON });

      const outcome = await runSingleCallVisionAnalysis({
        mimeType: 'image/webp',
        base64: Buffer.from('frame-i').toString('base64'),
      });

      expect(outcome.status).toBe('valid');
      expect(generateContentMock).toHaveBeenCalledTimes(2);
      expect(generateContentMock.mock.calls[1][0].model).toBe(GEMINI_VISION_FALLBACK_MODEL);
      expect(warnSpy).toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('names the finish reason when every attempt is truncated', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.useFakeTimers();
    try {
      generateContentMock.mockResolvedValue({
        text: '{"safetyAndSpamStatus":"valid_civic_issue","spamConfidence":0.9,"categ',
        candidates: [{ finishReason: 'MAX_TOKENS' }],
        usageMetadata: { thoughtsTokenCount: 780, candidatesTokenCount: 800 },
      });

      const pending = runSingleCallVisionAnalysis({
        mimeType: 'image/webp',
        base64: Buffer.from('frame-j').toString('base64'),
      });
      await vi.advanceTimersByTimeAsync(60_000);
      const outcome = await pending;

      expect(outcome.status).toBe('skipped');
      if (outcome.status === 'skipped') {
        // Same user-facing wording as before, now with the reason it happened.
        expect(outcome.diagnostic).toContain('no JSON object');
        expect(outcome.diagnostic).toContain('finish=MAX_TOKENS');
        expect(outcome.diagnostic).toContain('thoughts=780');
        // Still retryable: the photo and its R2 draft survive for "Check photo again".
        expect(outcome.retryable).not.toBe(false);
      }
      expect(generateContentMock).toHaveBeenCalledTimes(VISION_STEP_TIMEOUTS_MS.length);
    } finally {
      vi.useRealTimers();
      warnSpy.mockRestore();
    }
  });

  it('rejects an image the provider blocked instead of retrying it as an outage', async () => {
    generateContentMock.mockResolvedValue({
      text: undefined,
      candidates: [{ finishReason: 'IMAGE_SAFETY' }],
    });

    const outcome = await runSingleCallVisionAnalysis({
      mimeType: 'image/webp',
      base64: Buffer.from('frame-k').toString('base64'),
    });

    expect(outcome.status).toBe('rejected');
    if (outcome.status === 'rejected') {
      expect(outcome.rejection.code).toBe('NSFW_OR_EXPLICIT');
    }
    // A block is terminal: no second attempt, no "try again" loop.
    expect(generateContentMock).toHaveBeenCalledTimes(1);
  });

  it('sends the raised output cap on every attempt', async () => {
    generateContentMock.mockRejectedValueOnce(statusError(503));
    generateContentMock.mockResolvedValueOnce({ text: VALID_VISION_JSON });

    await runSingleCallVisionAnalysis({
      mimeType: 'image/webp',
      base64: Buffer.from('frame-l').toString('base64'),
    });

    // Thoughts share maxOutputTokens, so the cap must clear a thinking burst plus the JSON.
    expect(VISION_MAX_OUTPUT_TOKENS).toBeGreaterThanOrEqual(512);
    for (const call of generateContentMock.mock.calls) {
      expect(call[0].config.maxOutputTokens).toBe(VISION_MAX_OUTPUT_TOKENS);
    }
  });

  it('logs the token ledger for a usable reply so per-check cost is measurable', async () => {
    // Phase B: the success line is the number the config is tuned from. Without it the only
    // usage data came from unusable replies (via replyDetail), which is exactly backwards.
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {});
    try {
      generateContentMock.mockResolvedValueOnce({
        text: VALID_VISION_JSON,
        usageMetadata: {
          promptTokenCount: 1850,
          candidatesTokenCount: 150,
          thoughtsTokenCount: 40,
          totalTokenCount: 2040,
        },
      });

      const outcome = await runSingleCallVisionAnalysis({
        mimeType: 'image/webp',
        base64: Buffer.from('frame-m').toString('base64'),
      });

      expect(outcome.status).toBe('valid');
      const usageLine = infoSpy.mock.calls
        .map((call) => call.map(String).join(' '))
        .find((line) => line.includes('[vision]') && line.includes('usage=ok'));
      expect(usageLine).toBeDefined();
      expect(usageLine).toContain('prompt=1850');
      expect(usageLine).toContain('thoughts=40');
      expect(usageLine).toContain('out=150');
    } finally {
      infoSpy.mockRestore();
    }
  });

  it('uses the trimmed Gemini system instruction that omits the duplicated taxonomy prose', () => {
    // Gemini enforces the enums through responseSchema, so the prose copy is redundant input
    // tokens. Prompt-only providers still need the full lists, so both must exist and differ.
    const full = buildVisionSystemInstruction();
    const gemini = buildGeminiSystemInstruction();
    expect(full).toContain('roads_potholes');
    expect(full).toContain('narrow_alley_eskinita');
    expect(gemini).not.toContain('roads_potholes');
    expect(gemini).not.toContain('narrow_alley_eskinita');
    // Both keep the untrusted-pixels hardening, which is what the schema cannot express.
    expect(gemini).toContain('untrusted pixels');
    expect(full).toContain('untrusted pixels');
  });
});
