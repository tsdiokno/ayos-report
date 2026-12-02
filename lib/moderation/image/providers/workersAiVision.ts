/**
 * Cloudflare Workers AI vision provider: uses the native `AI` binding
 * (`env.AI.run`), so it needs NO API token or secret — only
 * `"ai": { "binding": "AI" }` in `wrangler.jsonc`.
 *
 * Selected with `IMAGE_VISION_PROVIDER="workers-ai"`. The binding only exists in
 * the Workers runtime (and `next dev` via the OpenNext dev proxy), so any other
 * context reports a non-retryable configuration error and the caller fails open.
 *
 * Failures are normalized into `UpstreamApiError` so diagnostics match the Gemini
 * provider. Workers AI exposes no content-filter flag: a policy refusal comes back
 * as an empty or unusable completion and is reported as `skipped` (fail-open).
 */
import { WORKERS_AI_VISION_MODEL_DEFAULT } from '@/lib/constants';
import { UpstreamApiError } from '@/lib/upstreamRetry';
import {
  buildVisionMessages,
  parseVisionResponse,
  skipFromError,
  visionConfigError,
  visionEmptyResponse,
  type VisionAnalysisOutcome,
  type VisionProvider,
} from '../visionContract';

const WORKERS_AI_TIMEOUT_MS = 10_000;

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

/** Workers AI text generation returns `{ response }`; chat-shaped replies use `choices`. */
function extractResponseText(result: unknown): string {
  if (!result || typeof result !== 'object') return '';
  const shaped = result as {
    response?: unknown;
    choices?: Array<{ message?: { content?: unknown } }>;
  };
  if (typeof shaped.response === 'string') return shaped.response;
  const content = shaped.choices?.[0]?.message?.content;
  return typeof content === 'string' ? content : '';
}

/** Normalizes any thrown failure into the shared diagnostic grammar. */
function toUpstreamError(err: unknown): UpstreamApiError {
  if (err instanceof UpstreamApiError) return err;
  const aborted = (err as { name?: string } | null)?.name === 'AbortError';
  return new UpstreamApiError({
    provider: 'Workers AI',
    attempts: 1,
    message: aborted
      ? `timed out after ${WORKERS_AI_TIMEOUT_MS}ms`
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
    const binding = await getWorkersAiBinding();
    if (!binding) {
      return visionConfigError('Workers AI', 'binding "AI" is not available in this runtime');
    }

    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    const upstream: { error?: unknown } = {};
    try {
      const timeoutPromise = new Promise<null>((resolve) => {
        timeoutId = setTimeout(() => resolve(null), WORKERS_AI_TIMEOUT_MS);
      });

      const inferencePromise = binding
        .run(getModel(), {
          temperature: 0.1,
          max_tokens: 300,
          messages: buildVisionMessages(input),
        })
        .catch((err: unknown) => {
          upstream.error = err;
          return null;
        });

      const result = await Promise.race([inferencePromise, timeoutPromise]);
      if (!result) {
        throw (
          upstream.error ??
          new UpstreamApiError({
            provider: 'Workers AI',
            attempts: 1,
            message: `timed out after ${WORKERS_AI_TIMEOUT_MS}ms`,
          })
        );
      }

      const text = extractResponseText(result);
      if (!text.trim()) return visionEmptyResponse('Workers AI');
      return parseVisionResponse(text);
    } catch (err) {
      const normalized = toUpstreamError(err);
      console.warn('Workers AI vision skipped (fail-open):', normalized.message);
      return skipFromError(normalized);
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
    }
  },
};
