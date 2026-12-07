/**
 * OpenRouter vision provider: OpenAI-compatible `/chat/completions` with an
 * `image_url` data URI. OpenRouter has no enforced response schema for most
 * models, so the shared tolerant parser normalizes the reply.
 *
 * Selected with `IMAGE_VISION_PROVIDER="openrouter"`. Requires
 * `OPENROUTER_API_KEY` and `OPENROUTER_MODEL`. A missing credential is a
 * non-retryable configuration error; transport and provider failures are
 * normalized into `UpstreamApiError` so diagnostics match the Gemini provider.
 *
 * This file is ONLY the transport. The bounded attempt ladder, prompt, JSON contract,
 * finalizer, and diagnostic grammar are shared through `visionContract.ts`, so a slow or
 * failed first slice is retried instead of surfacing as a failed photo check.
 */
import {
  VISION_ATTEMPT_BACKOFF_MS,
  VISION_MIN_ATTEMPT_MS,
  VISION_STEP_TIMEOUTS_MS,
  VISION_TOTAL_BUDGET_MS,
} from '@/lib/constants';
import { UpstreamApiError, withUpstreamDeadline } from '@/lib/upstreamRetry';
import { mapStatusToRejection } from '../rejectionMessages';
import {
  buildVisionMessages,
  buildVisionSteps,
  finalizeVisionResponse,
  hasUsableVisionPayload,
  logVisionAttempt,
  skipFromError,
  visionConfigError,
  type VisionAnalysisOutcome,
  type VisionProvider,
  type VisionRawResponse,
} from '../visionContract';

const OPENROUTER_ENDPOINT = 'https://openrouter.ai/api/v1/chat/completions';
const MAX_ERROR_MESSAGE_LENGTH = 160;

/**
 * Slice plan for the shared ladder: the same two full attempts Gemini gets. Built once: it
 * carries no configuration, and the per-step timeout is the only thing the transport needs
 * from it.
 */
const OPENROUTER_PLAN = VISION_STEP_TIMEOUTS_MS.map((timeoutMs) => ({ timeoutMs }));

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
  /** Serving upstream and resolved model, echoed by OpenRouter. Diagnostic only. */
  provider?: string;
  model?: string;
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

/**
 * Bug-report hint for an unusable reply (empty completion or a JSON object cut off mid-way):
 * the serving upstream, the resolved model, and the finish reason only. Never echoes the
 * prompt, the image bytes, or any model text.
 */
function describeEmptyReply(payload: OpenRouterChatCompletion, finishReason: string): string {
  const parts: string[] = [];
  if (payload.provider) parts.push(`provider=${truncate(payload.provider)}`);
  if (payload.model) parts.push(`model=${truncate(payload.model)}`);
  if (finishReason) parts.push(`finish=${finishReason}`);
  return parts.join('; ') || 'no usable text';
}

/**
 * Normalizes any thrown failure into the shared diagnostic grammar. The ladder already
 * reports the real attempt count, so an `UpstreamApiError` passes through untouched.
 */
function toUpstreamError(err: unknown): UpstreamApiError {
  if (err instanceof UpstreamApiError) return err;
  const aborted = (err as { name?: string } | null)?.name === 'AbortError';
  return new UpstreamApiError({
    provider: 'OpenRouter',
    attempts: 1,
    message: aborted ? 'attempt timed out' : err instanceof Error ? err.message : String(err),
  });
}

/**
 * Whether another slice is worth spending. A transport failure or attempt timeout carries
 * no status and is retried, as is a 5xx/408. A 429 is NOT: an OpenRouter rate limit is
 * key-wide (50 requests/day on a free key, `DEPLOY.md` Step 3.1), so a second call would
 * spend quota to fail again. Any other 4xx is a request/config problem and will not heal.
 */
function isRetryableOpenRouterError(err: unknown): boolean {
  const status = err instanceof UpstreamApiError ? err.status : undefined;
  if (status === undefined) return true;
  return status === 408 || status >= 500;
}

/**
 * One bounded attempt. Transport-level problems THROW so the ladder can retry them; a
 * content filter is returned as a terminal rejection because retrying it is pointless.
 */
async function requestOpenRouter(params: {
  apiKey: string;
  body: string;
  signal: AbortSignal;
}): Promise<VisionRawResponse> {
  const res = await fetch(OPENROUTER_ENDPOINT, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${params.apiKey}`,
    },
    body: params.body,
    signal: params.signal,
    cache: 'no-store',
  });
  const rawBody = await res.text();

  if (!res.ok) {
    // `attempts` is replaced by the ladder's real count when the failure surfaces.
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

  // Parity with Gemini's SAFETY/PROHIBITED_CONTENT block: a provider-side content filter is
  // a terminal rejection, not a transient "check again" failure.
  const finishReason = String(payload.choices?.[0]?.finish_reason || '').toLowerCase();
  const text = extractContentText(payload);
  const terminalRejection =
    finishReason === 'content_filter' ? mapStatusToRejection('unsafe_or_explicit') : undefined;
  const raw: VisionRawResponse = { text, terminalRejection };
  // Built only when the shared parser cannot use the reply; the ladder retries that reply on
  // its next slice and the finalizer appends this hint to the diagnostic.
  if (!terminalRejection && !hasUsableVisionPayload(text)) {
    raw.replyDetail = describeEmptyReply(payload, finishReason);
  }
  return raw;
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

    // Serialized once, outside the ladder: the body carries the whole analysis frame.
    const body = JSON.stringify({
      model,
      temperature: 0.1,
      max_tokens: 300,
      // Fastest measured upstream rather than the cheapest: a check that misses its slice
      // is a failed check, so throughput is the only routing metric that matters here.
      provider: { sort: 'throughput' },
      messages: buildVisionMessages(input),
    });

    // Last reply the shared parser could not use. Kept so an exhausted ladder reports the
    // serving upstream and finish reason instead of a bare transport error.
    let unusableReply: VisionRawResponse | undefined;
    try {
      const outcome = await withUpstreamDeadline(
        'OpenRouter',
        buildVisionSteps('OpenRouter', OPENROUTER_PLAN, async (_step, signal) => {
          // Only the last attempt decides the diagnostic (see the Gemini ladder).
          unusableReply = undefined;
          const raw = await requestOpenRouter({ apiKey, body, signal });
          if (raw.terminalRejection || hasUsableVisionPayload(raw.text)) return raw;
          // Same rule as Gemini: a truncated or empty completion spends the next slice
          // instead of ending the check, and the detail rides along to the diagnostic.
          unusableReply = raw;
          console.warn(
            '[vision] provider=OpenRouter returned an unusable reply; retrying on the next ladder step:',
            raw.replyDetail
          );
          throw new UpstreamApiError({
            provider: 'OpenRouter',
            attempts: 1,
            message: 'unusable reply',
          });
        }),
        {
          totalBudgetMs: VISION_TOTAL_BUDGET_MS,
          minAttemptMs: VISION_MIN_ATTEMPT_MS,
          backoffMs: VISION_ATTEMPT_BACKOFF_MS,
          jitter: true,
          isRetryable: isRetryableOpenRouterError,
          onAttempt: (report) => logVisionAttempt('OpenRouter', report),
        }
      );
      return finalizeVisionResponse('OpenRouter', outcome.result);
    } catch (err) {
      if (unusableReply) return finalizeVisionResponse('OpenRouter', unusableReply);
      const normalized = toUpstreamError(err);
      console.warn('OpenRouter vision skipped (fail-open):', normalized.message);
      return skipFromError(normalized);
    }
  },
};
