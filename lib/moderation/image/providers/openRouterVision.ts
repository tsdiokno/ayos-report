/**
 * OpenRouter vision provider: OpenAI-compatible `/chat/completions` with an
 * `image_url` data URI. OpenRouter has no enforced response schema for most
 * models, so the shared tolerant parser normalizes the reply.
 *
 * Selected with `IMAGE_VISION_PROVIDER="openrouter"`. Requires
 * `OPENROUTER_API_KEY` and `OPENROUTER_MODEL`; fails open (`skipped`) otherwise.
 */
import { describeUpstreamError } from '@/lib/upstreamRetry';
import {
  buildVisionMessages,
  parseVisionResponse,
  type VisionAnalysisOutcome,
  type VisionProvider,
} from '../visionContract';

const OPENROUTER_ENDPOINT = 'https://openrouter.ai/api/v1/chat/completions';
const OPENROUTER_TIMEOUT_MS = 10_000;

function getApiKey(): string {
  return (process.env.OPENROUTER_API_KEY || '').trim();
}

/**
 * Read at call time, not module load: no default on purpose so a mistaken switch
 * fails loudly instead of silently using an unintended model.
 */
function getModel(): string {
  return (process.env.OPENROUTER_MODEL || '').trim();
}

export const openRouterVisionProvider: VisionProvider = {
  id: 'openrouter',

  isConfigured(): boolean {
    return Boolean(getApiKey() && getModel());
  },

  async analyze(input): Promise<VisionAnalysisOutcome> {
    const apiKey = getApiKey();
    const model = getModel();
    if (!apiKey) {
      return { status: 'skipped', diagnostic: 'OPENROUTER_API_KEY is not configured' };
    }
    if (!model) {
      return { status: 'skipped', diagnostic: 'OPENROUTER_MODEL is not configured' };
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), OPENROUTER_TIMEOUT_MS);
    try {
      const res = await fetch(OPENROUTER_ENDPOINT, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          temperature: 0.1,
          max_tokens: 300,
          messages: buildVisionMessages(input),
        }),
        signal: controller.signal,
        cache: 'no-store',
      });

      if (!res.ok) {
        return { status: 'skipped', diagnostic: `OpenRouter HTTP ${res.status}` };
      }

      const data = (await res.json()) as {
        choices?: Array<{ message?: { content?: unknown } }>;
      };
      const content = data.choices?.[0]?.message?.content;
      const text = typeof content === 'string' ? content : '';
      if (!text.trim()) {
        return { status: 'skipped', diagnostic: 'OpenRouter returned an empty response' };
      }
      return parseVisionResponse(text);
    } catch (err) {
      console.warn('OpenRouter vision skipped (fail-open):', err);
      return { status: 'skipped', diagnostic: describeUpstreamError(err) };
    } finally {
      clearTimeout(timeout);
    }
  },
};
