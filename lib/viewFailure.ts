/**
 * One verdict for a view that did not load.
 *
 * Two very different failures land on the same fallback, and they need different answers:
 *
 * - `render` — the view's own code threw. Rendering it again can succeed, so a retry is the right
 *   first move.
 * - `chunk` — a lazily imported view's JS chunk never arrived. The two real causes are a dropped
 *   connection and a document that outlived a deploy: `/_next/static/*` is immutable, but Workers
 *   Assets only know the *current* deployment's chunk names, so a chunk the document never fetched
 *   before the deploy now 404s forever. A retry cannot fix that; a fresh document can.
 *
 * Naming the cause once, here, is what lets the boundary and the route error page choose between
 * "Try again" and "Reload app" from the same fact instead of guessing.
 */
type ViewFailureCause = 'chunk' | 'render';

export interface ViewFailure {
  cause: ViewFailureCause;
  /** The provider's own message, verbatim: it is the only diagnostic a phone can surface. */
  message: string;
}

/**
 * One signature per engine: webpack (`ChunkLoadError: Loading chunk 123 failed`),
 * Chromium and Safari (`Failed to fetch dynamically imported module`,
 * `Importing a module script failed`) and Firefox (`error loading dynamically imported module`).
 */
const CHUNK_LOAD_PATTERN =
  /ChunkLoadError|Loading chunk \S+ failed|Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed/i;

export function describeViewFailure(error: unknown): ViewFailure {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
      ? error
      : 'Unknown view error';
  const name = error instanceof Error ? error.name : '';

  return {
    cause: CHUNK_LOAD_PATTERN.test(`${name} ${message}`) ? 'chunk' : 'render',
    message: message.trim() || name || 'Unknown view error',
  };
}

/**
 * The single `[view]` ledger line a failed view emits — same shape as `[pick]` / `[vision]`.
 *
 * It carries the view label, the retry count, the cause and the provider's message, and nothing
 * else: no handle, no device id, no location. The message is a URL at worst.
 */
export function formatViewFailureLedger(
  label: string,
  failure: ViewFailure,
  attempt: number
): string {
  return `[view] failed=${label} attempt=${attempt} cause=${failure.cause} err=${failure.message}`;
}
