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

/** Cap for the single-line error text carried on an attempt report. */
const MAX_ATTEMPT_DETAIL_LENGTH = 300;

/**
 * One-line, capped error text for the per-attempt ledger. The upstream's own message (a 429
 * body names the quota metric and retry delay) is otherwise lost once the ladder keeps only the
 * status, so it is captured here; never carries anything but the error's `message`.
 */
function describeAttemptDetail(err: unknown): string | undefined {
  const message = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
  const collapsed = message
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return collapsed ? collapsed.slice(0, MAX_ATTEMPT_DETAIL_LENGTH) : undefined;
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

/** A single bounded attempt in a deadline-driven upstream ladder. */
export interface UpstreamDeadlineStep<T> {
  /** Human-readable label (usually the model id) used in diagnostics. */
  label: string;
  /**
   * Provider name reported in the final diagnostic when this step is the last one tried.
   * Defaults to the `provider` passed to `withUpstreamDeadline`, so a ladder that mixes
   * providers (for example Gemini then OpenRouter) still reports the one that actually
   * failed.
   */
  provider?: string;
  /** Upper bound for this attempt in milliseconds. */
  timeoutMs: number;
  run: (signal: AbortSignal) => Promise<T>;
}

/** Outcome of one bounded attempt. `label` is the step label (usually the model id). */
export interface UpstreamAttemptReport {
  label: string;
  /** 1-based attempt counter across the whole ladder. */
  attempt: number;
  /** Wall-clock latency of this attempt, in milliseconds. */
  durationMs: number;
  /** The slice this attempt was allowed to use, in milliseconds. */
  sliceMs: number;
  /** `timeout` means our own deadline aborted it; `error` means the upstream threw. */
  outcome: 'ok' | 'error' | 'timeout';
  /** HTTP status when the transport exposed one. */
  status?: number;
  /** Single-line, capped upstream error text for an `error` attempt (absent on ok/timeout). */
  detail?: string;
}

export interface UpstreamDeadlineOptions {
  /** Hard cap for the whole ladder, including backoff. */
  totalBudgetMs: number;
  /**
   * Never start an attempt with less time than this remaining. Default 1200. A caller that
   * needs a full generation should raise it, so a slow first try cannot shrink the retry
   * to a doomed sliver and a timed-out attempt is only retried when a full try still fits.
   */
  minAttemptMs?: number;
  /** Base backoff between attempts, doubled per step. Default 350. */
  backoffMs?: number;
  /** Adds up to 50% of the step backoff as jitter. Default true. */
  jitter?: boolean;
  /** Caller cancellation (modal closed, new photo). Rethrows an AbortError. */
  callerSignal?: AbortSignal;
  /** Whether an error is worth another attempt. Default `isTransientUpstreamError`. */
  isRetryable?: (err: unknown) => boolean;
  /**
   * Called once per started attempt with its measured latency. This is the only place a
   * ladder is timed, so provider logs (and the p95 the slices are tuned from) have a
   * single source instead of a stopwatch per provider.
   */
  onAttempt?: (report: UpstreamAttemptReport) => void;
}

export interface UpstreamDeadlineResult<T> {
  result: T;
  /** Number of attempts actually started (1-based). */
  attempts: number;
  /** Label of the step that succeeded. */
  label: string;
}

const TIMED_OUT = Symbol('upstream-attempt-timeout');
const DEFAULT_MIN_ATTEMPT_MS = 1_200;
const DEFAULT_STEP_BACKOFF_MS = 350;

function makeCallerAbortError(): Error {
  const err = new Error('Request aborted by caller');
  err.name = 'AbortError';
  return err;
}

/**
 * Runs a bounded ladder of upstream attempts under a single wall-clock budget.
 *
 * Unlike a bare `Promise.race`, each attempt is aborted when its slice expires, so a slow
 * or hung upstream request is actually cancelled instead of lingering in the isolate, and
 * the ladder can fall over to the next model instead of being silently killed by the
 * runtime. A timed-out attempt is retryable; a caller abort stops the ladder immediately.
 */
export async function withUpstreamDeadline<T>(
  provider: string,
  steps: readonly UpstreamDeadlineStep<T>[],
  options: UpstreamDeadlineOptions
): Promise<UpstreamDeadlineResult<T>> {
  const deadline = Date.now() + Math.max(1, options.totalBudgetMs);
  const minAttemptMs = Math.max(250, options.minAttemptMs ?? DEFAULT_MIN_ATTEMPT_MS);
  const backoffMs = Math.max(0, options.backoffMs ?? DEFAULT_STEP_BACKOFF_MS);
  const isRetryable = options.isRetryable ?? isTransientUpstreamError;
  const callerSignal = options.callerSignal;

  let attempts = 0;
  let lastError: unknown;
  let lastStatus: number | undefined;
  let lastProvider = provider;

  for (let index = 0; index < steps.length; index++) {
    if (callerSignal?.aborted) throw makeCallerAbortError();
    const remaining = deadline - Date.now();
    if (remaining < minAttemptMs) break;

    const step = steps[index];
    lastProvider = step.provider ?? provider;
    const sliceMs = Math.min(step.timeoutMs, remaining);
    const controller = new AbortController();
    const onCallerAbort = () => controller.abort();
    callerSignal?.addEventListener('abort', onCallerAbort);

    let timer: ReturnType<typeof setTimeout> | undefined;
    let attemptTimedOut = false;
    // Per-attempt deadline. Deliberately a controller + timer rather than a bare
    // `AbortSignal.timeout(sliceMs)`: this fires at the same boundary, but it also forwards
    // a caller abort into the in-flight request and `unref`s the timer, so an early success
    // never leaves a live 12s timer holding the Node/vitest process open.
    const timeoutPromise = new Promise<typeof TIMED_OUT>((resolve) => {
      timer = setTimeout(() => {
        attemptTimedOut = true;
        controller.abort();
        resolve(TIMED_OUT);
      }, sliceMs);
      if (typeof (timer as { unref?: () => void }).unref === 'function') {
        (timer as { unref: () => void }).unref();
      }
    });

    attempts += 1;
    const startedAt = Date.now();
    const attemptNumber = attempts;
    let attemptOutcome: UpstreamAttemptReport['outcome'] = 'error';
    let attemptStatus: number | undefined;
    let attemptDetail: string | undefined;
    try {
      const outcome = await Promise.race([
        (async () => step.run(controller.signal))().then(
          (value) => ({ ok: true as const, value }),
          (error) => ({ ok: false as const, error })
        ),
        timeoutPromise,
      ]);

      if (!attemptTimedOut && outcome !== TIMED_OUT && outcome.ok) {
        attemptOutcome = 'ok';
        return { result: outcome.value, attempts, label: step.label };
      }

      if (attemptTimedOut) {
        attemptOutcome = 'timeout';
        lastError = new Error(`attempt timed out after ${sliceMs}ms`);
        lastStatus = undefined;
      } else if (outcome !== TIMED_OUT && !outcome.ok) {
        attemptStatus = getHttpStatus(outcome.error);
        lastError = outcome.error;
        lastStatus = attemptStatus;
        attemptDetail = describeAttemptDetail(outcome.error);
      }
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      callerSignal?.removeEventListener('abort', onCallerAbort);
      // Measured latency per attempt: the datapoint the provider logs are tuned from.
      try {
        options.onAttempt?.({
          label: step.label,
          attempt: attemptNumber,
          durationMs: Date.now() - startedAt,
          sliceMs,
          outcome: attemptOutcome,
          ...(attemptStatus !== undefined ? { status: attemptStatus } : {}),
          ...(attemptDetail !== undefined ? { detail: attemptDetail } : {}),
        });
      } catch {
        // Observability must never break the ladder.
      }
    }

    // A caller abort must win over any attempt failure: the user moved on.
    if (callerSignal?.aborted) throw makeCallerAbortError();

    // Any AbortError that is not a caller abort comes from our own attempt deadline,
    // so it is retryable even though `isTransientUpstreamError` treats aborts as fatal.
    const retryable = attemptTimedOut || isAbortError(lastError) || isRetryable(lastError);
    if (!retryable) {
      throw new UpstreamApiError({
        provider: lastProvider,
        status: lastStatus,
        attempts,
        message: lastError instanceof Error ? lastError.message : String(lastError),
      });
    }

    if (index < steps.length - 1) {
      const remainingAfter = deadline - Date.now();
      if (remainingAfter < minAttemptMs) break;
      // Doubling backoff per step: retrying an overloaded model after a fixed short pause
      // lands in the same batch. Capped so a long ladder still leaves room for its retry.
      const stepBackoffMs = backoffMs * 2 ** index;
      const jitter = options.jitter === false ? 0 : Math.random() * stepBackoffMs * 0.5;
      const delay = Math.min(
        stepBackoffMs + jitter,
        Math.max(0, remainingAfter - minAttemptMs)
      );
      if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }

  throw new UpstreamApiError({
    provider: lastProvider,
    status: lastStatus,
    attempts: Math.max(1, attempts),
    message:
      lastError instanceof Error
        ? lastError.message
        : attempts === 0
          ? 'deadline exceeded before any attempt'
          : 'attempts exhausted',
  });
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
