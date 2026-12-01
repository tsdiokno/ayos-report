/**
 * Shared retry helper for upstream API calls (Gemini, OpenAI, R2 presigned PUT).
 * Retries only transient failures: HTTP 408/429/5xx and transport errors that carry no HTTP status.
 * Other 4xx responses fail immediately. Isomorphic: safe to import from client and server code.
 */

const DEFAULT_ATTEMPTS = 3;
const DEFAULT_BASE_DELAY_MS = 400;
const MAX_DIAGNOSTIC_LENGTH = 160;

export class UpstreamApiError extends Error {
  provider: string;
  status?: number;
  attempts: number;

  constructor(params: { provider: string; status?: number; attempts: number; message: string }) {
    super(params.message);
    this.name = 'UpstreamApiError';
    this.provider = params.provider;
    this.status = params.status;
    this.attempts = params.attempts;
  }
}

function getHttpStatus(err: unknown): number | undefined {
  const status = (err as { status?: unknown } | null)?.status;
  return typeof status === 'number' && Number.isFinite(status) ? status : undefined;
}

function isAbortError(err: unknown): boolean {
  return (err as { name?: string } | null)?.name === 'AbortError';
}

export function isTransientUpstreamError(err: unknown): boolean {
  if (isAbortError(err)) return false;
  const status = getHttpStatus(err);
  if (status === undefined) return true;
  return status === 408 || status === 429 || status >= 500;
}

/**
 * Runs `operation` up to `attempts` times with exponential backoff (400ms, 800ms, ...).
 * Throws an `UpstreamApiError` carrying the last HTTP status and the attempt count.
 * Abort errors are rethrown untouched so caller-side cancellation keeps working.
 */
export interface UpstreamRetryOptions {
  attempts?: number;
  baseDelayMs?: number;
  /** Adds up to `baseDelayMs` of random jitter to each backoff delay (avoids synchronized retries). */
  jitter?: boolean;
}

export async function withUpstreamRetry<T>(
  provider: string,
  operation: () => Promise<T>,
  options: UpstreamRetryOptions = {}
): Promise<T> {
  const maxAttempts = Math.max(1, options.attempts ?? DEFAULT_ATTEMPTS);
  const baseDelayMs = options.baseDelayMs ?? DEFAULT_BASE_DELAY_MS;

  for (let attempt = 1; ; attempt++) {
    try {
      return await operation();
    } catch (err) {
      if (isAbortError(err)) throw err;
      if (attempt >= maxAttempts || !isTransientUpstreamError(err)) {
        throw new UpstreamApiError({
          provider,
          status: getHttpStatus(err),
          attempts: attempt,
          message: err instanceof Error ? err.message : String(err),
        });
      }
      const backoffMs = baseDelayMs * 2 ** (attempt - 1);
      const delayMs = options.jitter ? backoffMs + Math.random() * baseDelayMs : backoffMs;
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}

/**
 * Runs `run` against `primaryModel` with retries. If that exhausts with HTTP 503 (model overloaded)
 * and a distinct `fallbackModel` is configured, runs `run` once more against the fallback model.
 * Any other failure is rethrown unchanged so existing error handling still applies.
 */
export async function withModelFallback<T>(
  provider: string,
  primaryModel: string,
  fallbackModel: string | undefined,
  run: (model: string) => Promise<T>,
  options: { primary?: UpstreamRetryOptions; fallback?: UpstreamRetryOptions } = {}
): Promise<T> {
  try {
    return await withUpstreamRetry(provider, () => run(primaryModel), options.primary);
  } catch (err) {
    const isOverloaded = err instanceof UpstreamApiError && err.status === 503;
    if (!isOverloaded || !fallbackModel || fallbackModel === primaryModel) throw err;
    return withUpstreamRetry(provider, () => run(fallbackModel), options.fallback);
  }
}

/**
 * Short, bug-report-friendly description, e.g. "Gemini HTTP 503 after 3 attempts".
 * Falls back to the raw error message for non-upstream errors.
 */
export function describeUpstreamError(err: unknown): string {
  if (err instanceof UpstreamApiError) {
    const what = err.status !== undefined ? `HTTP ${err.status}` : 'network error';
    return `${err.provider} ${what} after ${err.attempts} attempt${err.attempts === 1 ? '' : 's'}`;
  }
  const message = err instanceof Error ? err.message : String(err);
  return message.slice(0, MAX_DIAGNOSTIC_LENGTH) || 'Unknown error';
}
