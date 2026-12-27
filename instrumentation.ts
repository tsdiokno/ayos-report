/**
 * Server-side error hook: the one place an **uncaught** server throw becomes a readable line.
 *
 * Every handled branch in a route already answers with its own `diagnostic`/`detail` and its own
 * ledger line (`[vision]`, `[photo-check]`, `[dispatch]`). What those cannot cover is a throw
 * that escapes the handler: Next.js answers with a redacted error page, the browser only sees a
 * 500 and a `digest`, and without this hook nothing on the server names the route, the digest or
 * the request. This logs exactly that, joined to the same trace id (`lib/api/trace.ts`) the route
 * echoes in `x-trace-id`, so one id still answers "which request was this?" in the Worker log.
 *
 * Deliberately narrow: route path, method, trace id, error name, digest and a bounded message.
 * No headers, no cookies, no body, no photo or token — a server log line is not a place to widen
 * what a request contained. Runs on Cloudflare Workers too: OpenNext patches Next's dynamic
 * instrumentation loader to a static require of the emitted file.
 */
import type { Instrumentation } from 'next';
import { headersFromRecord, resolveTraceId } from './lib/api/trace';

/** Bound on the logged message, so one thrown payload cannot flood the Worker log. */
const ERROR_MESSAGE_MAX_CHARS = 200;

/** Present so Next always emits and loads this module (the hook below is the reason it exists). */
export function register(): void {}

export const onRequestError: Instrumentation.onRequestError = (error, request, context) => {
  const traceId = resolveTraceId(headersFromRecord(request.headers));
  const err = (error || {}) as { name?: unknown; message?: unknown; digest?: unknown };
  const name = typeof err.name === 'string' && err.name ? err.name : 'Error';
  const digest = typeof err.digest === 'string' && err.digest ? err.digest : '-';
  const message =
    typeof err.message === 'string' && err.message
      ? err.message.replace(/\s+/g, ' ').trim().slice(0, ERROR_MESSAGE_MAX_CHARS)
      : '-';
  const parts = [
    `trace=${traceId}`,
    `method=${request.method || '-'}`,
    `path=${request.path || '-'}`,
    `route=${context.routePath || '-'}`,
    `router=${context.routerKind}`,
    `type=${context.routeType}`,
    `name=${name}`,
    `digest=${digest}`,
    `message=${message}`,
  ];
  // One line per uncaught server error; the trace id is the second field, so grepping it in
  // `wrangler tail` or Workers Logs returns the route's own lines and this one together.
  console.error('[request-error]', parts.join(' '));
};
