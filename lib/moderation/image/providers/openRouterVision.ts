/**
 * OpenRouter vision provider: OpenAI-compatible `/chat/completions` with an
 * `image_url` data URI. OpenRouter has no enforced response schema for most
 * models, so the shared tolerant parser normalizes the reply.
 *
 * Selected with `IMAGE_VISION_PROVIDER="openrouter"`. Requires
 * `OPENROUTER_API_KEY` and `OPENROUTER_MODEL`. A missing credential is a
 * non-retryable configuration error; transport and provider failures are
 * normalized into `UpstreamApiError` so diagnostics match the Gemini provider.
 */
import { UpstreamApiError } from '@/lib/upstreamRetry';
import { mapStatusToRejection } from '../rejectionMessages';
import {
  buildVisionMessages,
  parseVisionResponse,
  skipFromError,
  visionConfigError,
  visionEmptyResponse,
  type VisionAnalysisOutcome,
  type VisionProvider,
} from '../visionContract';

const OPENROUTER_ENDPOINT = 'https://openrouter.ai/api/v1/chat/completions';
const OPENROUTER_TIMEOUT_MS = 10_000;
const MAX_ERROR_MESSAGE_LENGTH = 160;

interface OpenRouterContentPart {
  type?: string;
  text?: string;
}

interface OpenRouterChatCompletion {
  choices?: Array<{
    finish_reason?: string | null;
    message?: {
      content?: string | OpenRouterContentPart[] | null;
    };
  }>;
  error?: { code?: number | string; message?: string };
}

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

function truncate(value: string): string {
  return value.trim().slice(0, MAX_ERROR_MESSAGE_LENGTH);
}

function describeOpenRouterError(rawBody: string, status: number): string {
  try {
    const parsed = JSON.parse(rawBody) as OpenRouterChatCompletion;
    const message = parsed.error?.message;
    if (typeof message === 'string' && message.trim()) return truncate(message);
  } catch {
    // Fall through to the raw body.
  }
  return truncate(rawBody) || `OpenRouter HTTP ${status}`;
}

function extractContentText(payload: OpenRouterChatCompletion): string {
  const content = payload.choices?.[0]?.message?.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => (part && typeof part.text === 'string' ? part.text : ''))
      .join('');
  }
  return '';
}

/** Normalizes any thrown failure into the shared diagnostic grammar. */
function toUpstreamError(err: unknown): UpstreamApiError {
  if (err instanceof UpstreamApiError) return err;
  const aborted = (err as { name?: string } | null)?.name === 'AbortError';
  return new UpstreamApiError({
    provider: 'OpenRouter',
    attempts: 1,
    message: aborted
      ? `timed out after ${OPENROUTER_TIMEOUT_MS}ms`
      : err instanceof Error
        ? err.message
        : String(err),
  });
}

export const openRouterVisionProvider: VisionProvider = {
  id: 'openrouter',

  isConfigured(): boolean {
    return Boolean(getApiKey() && getModel());
  },

  async analyze(input): Promise<VisionAnalysisOutcome> {
    const apiKey = getApiKey();
    const model = getModel();
    if (!apiKey) return visionConfigError('OpenRouter', 'OPENROUTER_API_KEY is not configured');
    if (!model) return visionConfigError('OpenRouter', 'OPENROUTER_MODEL is not configured');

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
      const rawBody = await res.text();

      if (!res.ok) {
        throw new UpstreamApiError({
          provider: 'OpenRouter',
          status: res.status,
          attempts: 1,
          message: describeOpenRouterError(rawBody, res.status),
        });
      }

      let payload: OpenRouterChatCompletion;
      try {
        payload = JSON.parse(rawBody) as OpenRouterChatCompletion;
      } catch {
        throw new UpstreamApiError({
          provider: 'OpenRouter',
          attempts: 1,
          message: 'OpenRouter returned a non-JSON response',
        });
      }

      if (payload.error) {
        throw new UpstreamApiError({
          provider: 'OpenRouter',
          status: typeof payload.error.code === 'number' ? payload.error.code : undefined,
          attempts: 1,
          message: truncate(payload.error.message || 'OpenRouter returned an error payload'),
        });
      }

      // Parity with Gemini's SAFETY/PROHIBITED_CONTENT block: a provider-side content
      // filter is a terminal rejection, not a transient "check again" failure.
      const finishReason = String(payload.choices?.[0]?.finish_reason || '').toLowerCase();
      if (finishReason === 'content_filter') {
        return { status: 'rejected', rejection: mapStatusToRejection('unsafe_or_explicit') };
      }

      const text = extractContentText(payload);
      if (!text.trim()) return visionEmptyResponse('OpenRouter');
      return parseVisionResponse(text);
    } catch (err) {
      const normalized = toUpstreamError(err);
      console.warn('OpenRouter vision skipped (fail-open):', normalized.message);
      return skipFromError(normalized);
    } finally {
      clearTimeout(timeout);
    }
  },
};
