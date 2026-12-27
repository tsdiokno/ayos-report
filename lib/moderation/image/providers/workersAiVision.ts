/**
 * Cloudflare Workers AI vision provider: uses the native `AI` binding
 * (`env.AI.run`), so it needs NO API token or secret — only
 * `"ai": { "binding": "AI" }` in `wrangler.jsonc`.
 *
 * Selected with `IMAGE_VISION_PROVIDER="workers-ai"`. The binding only exists in
 * the Workers runtime (and `next dev` via the OpenNext dev proxy), so any other
 * context reports a non-retryable configuration error and the caller fails open.
 *
 * The image travels in the TOP-LEVEL `image` field as a data URL, with plain-string
 * message content. Workers AI vision models publish `prompt` + `image` in their input
 * schema, not OpenAI-style `image_url` content parts: a parts-only body renders an
 * empty user turn and the model answers with `{ response: "" }`. Do not "modernize"
 * this back into `image_url` parts without re-testing the configured model.
 *
 * Failures are normalized into `UpstreamApiError` so diagnostics match the Gemini
 * provider. Workers AI exposes no content-filter flag: a policy refusal comes back
 * as an empty or unusable completion and is reported as `skipped` (fail-open).
 * Account-level conditions (licence not accepted, Paid-plan-only model, daily neuron
 * allocation used up, unknown model id) are reported as non-retryable so the client
 * does not burn its automatic re-check on something that cannot clear.
 */
import { WORKERS_AI_VISION_MODEL_DEFAULT, WORKERS_AI_VISION_TIMEOUT_MS } from '@/lib/constants';
import { UpstreamApiError } from '@/lib/upstreamRetry';
import {
  buildVisionPromptText,
  logVisionAttempt,
  parseVisionResponse,
  skipFromError,
  VISION_USER_PROMPT,
  visionConfigError,
  visionEmptyResponse,
  type VisionAnalysisOutcome,
  type VisionProvider,
} from '../visionContract';

const MAX_EMPTY_DETAIL_LENGTH = 120;

/** Read at call time so a variable change applies without a rebuild. */
function getModel(): string {
  return (process.env.WORKERS_AI_VISION_MODEL || '').trim() || WORKERS_AI_VISION_MODEL_DEFAULT;
}

interface WorkersAiBinding {
  run(model: string, input: unknown): Promise<unknown>;
}

/**
 * The OpenNext adapter exposes bindings through `getCloudflareContext`. Imported
 * lazily so Node-only contexts (unit tests) never load the adapter.
 */
async function getWorkersAiBinding(): Promise<WorkersAiBinding | null> {
  try {
    const { getCloudflareContext } = await import('@opennextjs/cloudflare');
    const context = await getCloudflareContext({ async: true });
    const binding = (context.env as unknown as { AI?: WorkersAiBinding }).AI;
    return binding && typeof binding.run === 'function' ? binding : null;
  } catch {
    return null;
  }
}

/**
 * Request body for a Workers AI vision model. The image is a top-level data URL and the
 * messages stay plain strings: that is what the published `prompt`/`image` schema accepts.
 */
export function buildWorkersAiPayload(input: { mimeType: string; base64: string }) {
  return {
    messages: [
      { role: 'system' as const, content: buildVisionPromptText() },
      { role: 'user' as const, content: VISION_USER_PROMPT },
    ],
    image: `data:${input.mimeType};base64,${input.base64}`,
    temperature: 0.1,
    max_tokens: 400,
  };
}

/** Some chat models answer with an array of parts instead of a plain string. */
function textFromContent(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((part) => {
      const text = (part as { text?: unknown } | null)?.text;
      return typeof text === 'string' ? text : '';
    })
    .join('');
}

/**
 * Workers AI text generation returns `{ response }`; chat-shaped replies use `choices`.
 * An array-of-parts `content` and a nested `result`/`data` envelope are unwrapped too, so
 * a transport change can never be mistaken for an empty completion.
 */
export function extractResponseText(result: unknown, depth = 0): string {
  if (typeof result === 'string') return result;
  if (!result || typeof result !== 'object') return '';
  const shaped = result as {
    response?: unknown;
    choices?: Array<{ message?: { content?: unknown } }>;
    result?: unknown;
    data?: unknown;
  };

  const direct = [shaped.response, textFromContent(shaped.choices?.[0]?.message?.content)];
  for (const candidate of direct) {
    if (typeof candidate === 'string' && candidate.trim()) return candidate;
  }

  if (depth < 2) {
    for (const nested of [shaped.result, shaped.data]) {
      if (!nested || nested === result) continue;
      const text = extractResponseText(nested, depth + 1);
      if (text.trim()) return text;
    }
  }
  return '';
}

/**
 * Bug-report hint for an empty completion: result keys and finish reason only. Never
 * echoes the prompt, the image bytes, or any model text.
 */
export function describeEmptyResult(result: unknown): string {
  if (!result || typeof result !== 'object') {
    return `result ${result === null ? 'null' : typeof result}`;
  }
  const shaped = result as {
    choices?: Array<{ finish_reason?: unknown }>;
    usage?: Record<string, unknown>;
  };

  const parts: string[] = [];
  const keys = Object.keys(shaped);
  if (keys.length > 0) parts.push(`keys=${keys.join(',')}`);

  const finish = shaped.choices?.[0]?.finish_reason;
  if (typeof finish === 'string' && finish) parts.push(`finish=${finish}`);

  const usage = shaped.usage;
  if (usage && typeof usage === 'object') {
    const out = usage.completion_tokens ?? usage.output_tokens;
    if (typeof out === 'number') parts.push(`tokens_out=${out}`);
  }

  return parts.join('; ').slice(0, MAX_EMPTY_DETAIL_LENGTH) || 'no usable text';
}

/**
 * Account-level failures that cannot clear on their own, mapped to non-retryable
 * outcomes. Returns `null` for transient failures so the caller keeps the shared
 * retryable `skipped` path. Codes come from the Workers AI error table.
 */
function classifyAccountError(err: unknown, model: string): VisionAnalysisOutcome | null {
  const shaped = err as { code?: unknown; status?: unknown } | null;
  const code =
    typeof shaped?.code === 'number'
      ? shaped.code
      : typeof shaped?.status === 'number'
        ? shaped.status
        : undefined;
  const message = err instanceof Error ? err.message : String(err ?? '');
  const normalized = message.toLowerCase();

  if (code === 5016 || normalized.includes('agreed to llama')) {
    return visionConfigError(
      'Workers AI',
      'Meta license not accepted for this model; run the one-time "agree" request in DEPLOY.md Step 3.1'
    );
  }
  if (code === 5035 || normalized.includes('workers paid plan')) {
    return visionConfigError('Workers AI', `model "${model}" requires a Workers Paid plan`);
  }
  if (code === 3036 || normalized.includes('daily free allocation')) {
    return visionConfigError(
      'Workers AI',
      'daily free neuron allocation exhausted; photo checks resume after the daily reset'
    );
  }
  if (code === 5007 || normalized.includes('no such model')) {
    return visionConfigError('Workers AI', `unknown model "${model}"; check WORKERS_AI_VISION_MODEL`);
  }
  return null;
}

/** Normalizes any thrown failure into the shared diagnostic grammar. */
function toUpstreamError(err: unknown): UpstreamApiError {
  if (err instanceof UpstreamApiError) return err;
  const aborted = (err as { name?: string } | null)?.name === 'AbortError';
  return new UpstreamApiError({
    provider: 'Workers AI',
    attempts: 1,
    message: aborted
      ? `timed out after ${WORKERS_AI_VISION_TIMEOUT_MS}ms`
      : err instanceof Error
        ? err.message
        : String(err),
  });
}

export const workersAiVisionProvider: VisionProvider = {
  id: 'workers-ai',

  isConfigured(): boolean {
    // Presence of the binding can only be probed inside the Workers runtime,
    // so configuration is reported as available and verified at call time.
    return true;
  },

  async analyze(input): Promise<VisionAnalysisOutcome> {
    const model = getModel();
    const binding = await getWorkersAiBinding();
    if (!binding) {
      return visionConfigError('Workers AI', 'binding "AI" is not available in this runtime');
    }

    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    const upstream: { error?: unknown } = {};
    const startedAt = Date.now();
    let attemptOutcome: 'ok' | 'error' | 'timeout' = 'error';
    try {
      const timeoutPromise = new Promise<null>((resolve) => {
        timeoutId = setTimeout(() => resolve(null), WORKERS_AI_VISION_TIMEOUT_MS);
      });

      const inferencePromise = binding
        .run(model, buildWorkersAiPayload(input))
        .catch((err: unknown) => {
          upstream.error = err;
          return null;
        });

      const result = await Promise.race([inferencePromise, timeoutPromise]);
      if (!result) {
        // A raced timer, not a transport error: `env.AI.run` takes no AbortSignal, so the
        // inference keeps running and only this handler gives up.
        if (!upstream.error) attemptOutcome = 'timeout';
        throw (
          upstream.error ??
          new UpstreamApiError({
            provider: 'Workers AI',
            attempts: 1,
            message: `timed out after ${WORKERS_AI_VISION_TIMEOUT_MS}ms`,
          })
        );
      }
      attemptOutcome = 'ok';

      const text = extractResponseText(result);
      if (!text.trim()) {
        // Keys and finish reason only: never the prompt, the image, or any model text.
        const detail = describeEmptyResult(result);
        console.warn('Workers AI returned an empty result (fail-open):', detail);
        return visionEmptyResponse('Workers AI', detail);
      }
      return parseVisionResponse(text);
    } catch (err) {
      // Licence, plan, quota, and unknown-model failures cannot clear on their own:
      // report them once instead of burning the client's automatic re-check.
      const accountOutcome = classifyAccountError(err, model);
      if (accountOutcome) return accountOutcome;
      const normalized = toUpstreamError(err);
      console.warn('Workers AI vision skipped (fail-open):', normalized.message);
      return skipFromError(normalized);
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
      // Same latency line as the network ladders, so the Workers AI branch is measured on
      // the same scale even though it runs one attempt.
      logVisionAttempt(
        'Workers AI',
        {
          label: model,
          attempt: 1,
          durationMs: Date.now() - startedAt,
          sliceMs: WORKERS_AI_VISION_TIMEOUT_MS,
          outcome: attemptOutcome,
        },
        input.traceId,
        { colo: input.colo }
      );
    }
  },
};
