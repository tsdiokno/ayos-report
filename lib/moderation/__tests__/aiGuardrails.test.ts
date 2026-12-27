/**
 * Specialized AI guardrails: the contract every photo-check change must keep.
 *
 * Runs with `pnpm test:ai` (also enforced by `.github/workflows/ai-guardrails.yml` on any
 * push/PR touching the AI surface) and as part of the normal Vitest run. The regression it
 * exists for: a model-wide Gemini 503 exhausted the 2-slice ladder after ~5s while ~20s of
 * the 26s budget was still unused, so the citizen lost the photo check. The ladder now
 * carries a third full slice that can only start when `VISION_MIN_ATTEMPT_MS` of the budget
 * remains — a fast 503 streak gets another chance, a slow pair never launches a doomed try.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  ANALYZE_PHOTO_CLIENT_TIMEOUT_MS,
  GEMINI_MODEL,
  GEMINI_VISION_FALLBACK_MODEL,
  GEMINI_VISION_MODEL,
  VISION_ATTEMPT_BACKOFF_MS,
  VISION_MAX_OUTPUT_TOKENS,
  VISION_MIN_ATTEMPT_MS,
  VISION_STEP_TIMEOUTS_MS,
  VISION_TOTAL_BUDGET_MS,
} from '@/lib/constants';
import { UpstreamApiError, describeUpstreamError, withUpstreamDeadline } from '@/lib/upstreamRetry';
import {
  VISION_PROVIDER_IDS,
  buildVisionSteps,
  type VisionRawResponse,
} from '@/lib/moderation/image/visionContract';
import {
  getConfiguredVisionProviderId,
  resolveVisionProvider,
} from '@/lib/moderation/image/visionProvider';

const REPO_ROOT = join(import.meta.dirname, '..', '..', '..');

function readSource(relativePath: string): string {
  return readFileSync(join(REPO_ROOT, relativePath), 'utf8');
}

/** Every script file under one source root, test fixtures included. */
function listSourceFiles(dir: string): string[] {
  return readdirSync(join(REPO_ROOT, dir), { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile() && /\.(ts|tsx|mjs|js)$/.test(entry.name))
    .map((entry) => {
      const parent = (entry as { parentPath?: string }).parentPath ?? join(REPO_ROOT, dir);
      return join(parent, entry.name);
    });
}

function statusError(status: number) {
  return Object.assign(new Error(`HTTP ${status}`), { status });
}

function buildConfiguredPlan() {
  return VISION_STEP_TIMEOUTS_MS.map((timeoutMs) => ({ timeoutMs }));
}

describe('vision ladder budget contracts', () => {
  it('keeps a retry inside the shared budget and leaves every slice usable', () => {
    expect(VISION_STEP_TIMEOUTS_MS.length).toBeGreaterThanOrEqual(2);
    expect(VISION_TOTAL_BUDGET_MS).toBeGreaterThanOrEqual(VISION_STEP_TIMEOUTS_MS[0] * 2);
    expect(VISION_TOTAL_BUDGET_MS).toBeGreaterThanOrEqual(VISION_MIN_ATTEMPT_MS * 2);
    for (const timeoutMs of VISION_STEP_TIMEOUTS_MS) {
      expect(timeoutMs).toBeGreaterThanOrEqual(VISION_MIN_ATTEMPT_MS);
      expect(timeoutMs).toBeLessThanOrEqual(VISION_TOTAL_BUDGET_MS);
    }
  });

  it('always leaves a full fallback slice after one full primary slice', () => {
    // The regression this pins: one full 30 s primary slice plus the jittered backoff left
    // 29.1 s of the 60 s budget, which the 30 s minimum-attempt floor refused to spend, so a
    // timed-out primary model ended the check with the fallback model never launched and 29 s
    // of the citizen's budget unused. One full slice plus the worst-case backoff must still
    // leave a full slice, and the floor must admit it (it may never exceed a slice).
    const worstCaseBackoffMs = Math.ceil(VISION_ATTEMPT_BACKOFF_MS * 1.5);
    expect(
      VISION_TOTAL_BUDGET_MS - VISION_STEP_TIMEOUTS_MS[0] - worstCaseBackoffMs
    ).toBeGreaterThanOrEqual(VISION_STEP_TIMEOUTS_MS[1]);
    expect(VISION_MIN_ATTEMPT_MS).toBeLessThanOrEqual(VISION_STEP_TIMEOUTS_MS[0]);
  });

  it('keeps the client deadline longer than the whole server ladder', () => {
    expect(ANALYZE_PHOTO_CLIENT_TIMEOUT_MS).toBeGreaterThan(VISION_TOTAL_BUDGET_MS);
  });

  it('never resolves the vision models to the heavy text model', () => {
    expect(GEMINI_VISION_MODEL).not.toBe(GEMINI_MODEL);
    expect(GEMINI_VISION_FALLBACK_MODEL).not.toBe(GEMINI_MODEL);
  });

  it('sizes the output cap to clear a thinking burst', () => {
    expect(VISION_MAX_OUTPUT_TOKENS).toBeGreaterThanOrEqual(512);
  });
});

describe('fast 503 resilience (regression guard)', () => {
  it('survives a fast 503 streak across the configured plan inside the real budget', async () => {
    let started = 0;
    const steps = buildVisionSteps('Gemini', buildConfiguredPlan(), async () => {
      started += 1;
      if (started < VISION_STEP_TIMEOUTS_MS.length) throw statusError(503);
      return { text: '{"safetyAndSpamStatus":"valid_civic_issue"}' };
    });

    const outcome = await withUpstreamDeadline('Gemini', steps, {
      totalBudgetMs: VISION_TOTAL_BUDGET_MS,
      minAttemptMs: VISION_MIN_ATTEMPT_MS,
      // Tiny backoff: this pins the plan length + budget gate, not our backoff timing.
      backoffMs: 1,
      jitter: false,
    });

    expect(outcome.attempts).toBe(VISION_STEP_TIMEOUTS_MS.length);
    expect(outcome.result.text).toContain('valid_civic_issue');
  });

  it('never starts the extra slice after two slow slices exhaust the budget', async () => {
    let started = 0;
    const steps = buildVisionSteps('Gemini', buildConfiguredPlan(), async (_step, signal) => {
      started += 1;
      return new Promise<VisionRawResponse>((_resolve, reject) => {
        signal.addEventListener('abort', () => {
          const err = new Error('attempt timed out');
          err.name = 'AbortError';
          reject(err);
        });
      });
    });

    vi.useFakeTimers();
    try {
      const settled = withUpstreamDeadline('Gemini', steps, {
        totalBudgetMs: VISION_TOTAL_BUDGET_MS,
        minAttemptMs: VISION_MIN_ATTEMPT_MS,
        backoffMs: VISION_ATTEMPT_BACKOFF_MS,
        jitter: true,
      }).then(
        (value) => ({ ok: true as const, value }),
        (error: unknown) => ({ ok: false as const, error })
      );
      await vi.advanceTimersByTimeAsync(60_000);
      const outcome = await settled;

      expect(outcome.ok).toBe(false);
      // Two slow slices + backoff leave less than the minimum attempt floor, so the third
      // configured slice must never start a doomed sliver.
      expect(started).toBe(2);
      if (!outcome.ok) {
        expect(outcome.error).toBeInstanceOf(UpstreamApiError);
        expect((outcome.error as UpstreamApiError).attempts).toBe(2);
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps the shared diagnostic grammar for an exhausted 503 ladder', () => {
    const err = new UpstreamApiError({
      provider: 'Gemini',
      status: 503,
      attempts: 2,
      message: 'unavailable',
    });
    expect(describeUpstreamError(err)).toBe('Gemini HTTP 503 after 2 attempts');
  });
});

describe('vision provider registry invariants', () => {
  it('keeps the closed provider id set', () => {
    expect([...VISION_PROVIDER_IDS].sort()).toEqual(['gemini', 'openrouter', 'workers-ai']);
  });

  it('resolves exactly the configured provider, with no cross-provider fallback', () => {
    const original = process.env.IMAGE_VISION_PROVIDER;
    try {
      for (const id of VISION_PROVIDER_IDS) {
        process.env.IMAGE_VISION_PROVIDER = id;
        expect(getConfiguredVisionProviderId()).toBe(id);
        expect(resolveVisionProvider().id).toBe(id);
      }
    } finally {
      if (original === undefined) delete process.env.IMAGE_VISION_PROVIDER;
      else process.env.IMAGE_VISION_PROVIDER = original;
    }
  });

  it('defaults an unknown switch to gemini loudly instead of calling another provider', () => {
    const original = process.env.IMAGE_VISION_PROVIDER;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      process.env.IMAGE_VISION_PROVIDER = 'not-a-real-provider';
      expect(getConfiguredVisionProviderId()).toBe('gemini');
      expect(resolveVisionProvider().id).toBe('gemini');
      expect(warn).toHaveBeenCalled();
    } finally {
      if (original === undefined) delete process.env.IMAGE_VISION_PROVIDER;
      else process.env.IMAGE_VISION_PROVIDER = original;
      warn.mockRestore();
    }
  });
});

describe('vision architecture guards (source scan)', () => {
  it('keeps provider SDKs out of routes and the submit gate', () => {
    const analyzeRoute = readSource('app/api/gemini/analyze-photo/route.ts');
    expect(analyzeRoute).toContain('resolveVisionProvider');
    expect(analyzeRoute).not.toContain('@google/genai');
    expect(analyzeRoute).not.toContain('GoogleGenAI');
    expect(analyzeRoute).not.toContain('openRouterVision');
    expect(analyzeRoute).not.toContain('workersAiVision');

    const submitGate = readSource('lib/moderation/image/serverImageModeration.ts');
    expect(submitGate).toContain('resolveVisionProvider');
    expect(submitGate).not.toContain('@google/genai');
    expect(submitGate).not.toContain('openRouterVision');
    expect(submitGate).not.toContain('workersAiVision');
  });

  it('shares one attempt ladder and one finalizer across the network providers', () => {
    for (const file of [
      'lib/moderation/image/analyzePhotoVision.ts',
      'lib/moderation/image/providers/openRouterVision.ts',
    ]) {
      const source = readSource(file);
      expect(source, file).toContain('buildVisionSteps');
      expect(source, file).toContain('finalizeVisionResponse');
      expect(source, file).toContain('visionContract');
    }
  });

  it('keeps the Workers AI provider on the shared prompt and parser', () => {
    const source = readSource('lib/moderation/image/providers/workersAiVision.ts');
    expect(source).toContain('buildVisionPromptText');
    expect(source).toContain('parseVisionResponse');
    expect(source).toContain('visionContract');
    // No AbortSignal on env.AI.run: one raced timer, never a second ladder implementation.
    expect(source).not.toContain('buildVisionSteps');
  });

  it('makes exactly one combined Gemini generation call per attempt', () => {
    const gemini = readSource('lib/moderation/image/analyzePhotoVision.ts');
    expect(gemini.match(/generateContent\(/g) ?? []).toHaveLength(1);
  });

  it('never exposes an AI secret through a public env prefix', () => {
    const publicSecretPattern = /NEXT_PUBLIC_(?:GEMINI|OPENAI|OPENROUTER|WORKERS_AI|CSAM)/i;
    for (const dir of ['app', 'components', 'hooks', 'lib']) {
      for (const file of listSourceFiles(dir)) {
        expect(readFileSync(file, 'utf8'), file).not.toMatch(publicSecretPattern);
      }
    }
    expect(readSource('.env.example')).not.toMatch(publicSecretPattern);
  });
});
