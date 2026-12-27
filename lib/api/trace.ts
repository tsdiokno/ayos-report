/**
 * One trace id per request, so the browser's failure line and the Worker's log lines for the
 * same request can be joined without anyone watching a console.
 *
 * Deliberately isomorphic — no `next/server` import — because both sides mint and read it:
 * `tracedFetch` (`lib/uploadFormHelpers.ts`) sets `x-trace-id` on the request, the route resolves
 * and echoes the same value on the response (`withTrace`), and every ledger line that names the
 * request appends it (`traceSuffix`). A response therefore carries the id the Worker logged even
 * when the body is a generic error page.
 *
 * Resolution order is client id → Cloudflare's `cf-ray` → a fresh id, so a request that never
 * came through our client code (another tab, a probe, a stale cached bundle) is still
 * correlatable: `cf-ray` is on every request that reaches the Worker and in the Worker log event.
 * The id is random or Cloudflare's own, carries no device, handle, IP or photo data, and is safe
 * to show in a copied support report.
 */
export const TRACE_ID_HEADER = 'x-trace-id';

const CF_RAY_HEADER = 'cf-ray';

/** Bound and charset keep a client-supplied header from becoming a log-injection vector. */
const TRACE_ID_MAX_CHARS = 64;
const TRACE_ID_PATTERN = /^[A-Za-z0-9._-]+$/;

/** Returns the header value when it is a well-formed id, otherwise `null`. */
export function normalizeTraceId(raw: string | null | undefined): string | null {
  const value = (raw || '').trim();
  if (!value || value.length > TRACE_ID_MAX_CHARS) return null;
  return TRACE_ID_PATTERN.test(value) ? value : null;
}

/** A fresh id: 16 hex chars from the platform RNG, else a time+random fallback. */
export function generateTraceId(): string {
  const cryptoApi = globalThis.crypto;
  if (cryptoApi && typeof cryptoApi.randomUUID === 'function') {
    return cryptoApi.randomUUID().replace(/-/g, '').slice(0, 16);
  }
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * The id this request is logged under: the client's own, else `cf-ray`, else one we mint.
 * `x-trace-id` wins so the browser already knows what to print before the response arrives.
 */
export function resolveTraceId(headers: Headers): string {
  return (
    normalizeTraceId(headers.get(TRACE_ID_HEADER)) ||
    normalizeTraceId(headers.get(CF_RAY_HEADER)) ||
    generateTraceId()
  );
}

/**
 * Echo the resolved id on a response so the browser prints the id the Worker logged. Mutates the
 * headers of the response it is given and returns it (works for `NextResponse` and `Response`).
 */
export function withTrace<T extends Response>(response: T, traceId: string): T {
  response.headers.set(TRACE_ID_HEADER, traceId);
  return response;
}

/** Cloudflare colo codes are the three-letter airport code trailing `cf-ray`. */
const COLO_PATTERN = /^[A-Z]{3}$/;

/**
 * The Cloudflare colo that served this request (`SIN`, `NRT`, …), read from `cf-ray`'s
 * trailing segment (`<ray-id>-<colo>`) — the same header the trace id falls back to.
 * Diagnostics only, joined onto `[vision]` attempt lines so a slow upstream can be localised
 * to an edge; `undefined` off-Cloudflare (local dev, tests) and never trusted for a decision.
 */
export function resolveColo(headers: Headers): string | undefined {
  const ray = (headers.get(CF_RAY_HEADER) || '').trim();
  if (!ray.includes('-')) return undefined;
  const suffix = ray.slice(ray.lastIndexOf('-') + 1).toUpperCase();
  return COLO_PATTERN.test(suffix) ? suffix : undefined;
}

/** ` trace=<id>` when there is one, else an empty string — for appending to a ledger line. */
export function traceSuffix(traceId?: string | null): string {
  const normalized = normalizeTraceId(traceId);
  return normalized ? ` trace=${normalized}` : '';
}

/** The header bag of an error report (`instrumentation.ts`), as a `Headers` for resolution. */
export function headersFromRecord(
  record: Record<string, string | string[] | undefined> | undefined
): Headers {
  const headers = new Headers();
  for (const [name, value] of Object.entries(record || {})) {
    if (typeof value === 'string' && value) headers.set(name, value);
  }
  return headers;
}
