/**
 * Cloudflare Workers AI vision provider: uses the native `AI` binding
 * (`env.AI.run`), so it needs NO API token or secret — only
 * `"ai": { "binding": "AI" }` in `wrangler.jsonc`.
 *
 * Selected with `IMAGE_VISION_PROVIDER="workers-ai"`. The binding only exists in
 * the Workers runtime (and `next dev` via the OpenNext dev proxy), so any other
 * context resolves to `skipped` and the caller fails open.
 */
import { WORKERS_AI_VISION_MODEL_DEFAULT } from '@/lib/constants';
import { describeUpstreamError } from '@/lib/upstreamRetry';
import {
  buildVisionMessages,
  parseVisionResponse,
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
      return {
        status: 'skipped',
        diagnostic: 'Workers AI binding "AI" is not available in this runtime',
      };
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
        return {
          status: 'skipped',
          diagnostic: upstream.error
            ? describeUpstreamError(upstream.error)
            : `Workers AI timed out after ${WORKERS_AI_TIMEOUT_MS}ms`,
        };
      }

      const text = extractResponseText(result);
      if (!text.trim()) {
        return { status: 'skipped', diagnostic: 'Workers AI returned an empty response' };
      }
      return parseVisionResponse(text);
    } catch (err) {
      console.warn('Workers AI vision skipped (fail-open):', err);
      return { status: 'skipped', diagnostic: describeUpstreamError(err) };
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
    }
  },
};
