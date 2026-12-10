/**
 * The one place a thrown inference/runtime error becomes a *reportable* fact.
 *
 * `DetectRunFailedError` carries the platform error, but the class alone cannot separate a tensor
 * fault from an aborted wasm instance: ORT reports both as `Error` with `failed to call OrtRun()`.
 * Classification turns the message into a fixed code, so a copied report names the cause while
 * never carrying the provider's text (which can embed payload-ish detail). The code is the one
 * thing that points the next fix at the right layer: `shape`/`dtype` are this photo's tensor,
 * `wasm_trap`/`session_ended` are the device's runtime, `oom` is memory pressure.
 *
 * Pure and dependency-free: `models.ts` (session build) and `index.ts` (the detect pass) both need
 * it, and a second copy would drift on the vocabulary — which is exactly how a 36 ms abort once
 * got reported as a budget overrun.
 */
export type RedactionRunFailure =
  | 'quant'
  | 'shape'
  | 'dtype'
  | 'oom'
  | 'wasm_trap'
  | 'session_ended'
  | 'backend'
  | 'timeout'
  | 'unknown';

/** First match wins, so the order is the precedence: the specific causes before the generic ones. */
const SIGNATURES: readonly (readonly [RedactionRunFailure, RegExp])[] = [
  // First, because ORT's refusal message embeds the *source path* of the kernel
  // (`quantize_linear.cc`) and `TensorShape` in the same string: without this the block-quantized
  // model's kernel fault was reported as `shape`, which pointed every report at the detect frame
  // instead of the artifact. `quant` is the model's fault, never this photo's.
  ['quant', /block_size|per-tensor quantization|quantize_linear|blockwise quant/i],
  ['dtype', /data ?type|unexpected input|expected: tensor|tensor\((?:float|uint|int)/i],
  ['shape', /shape|dimension|size mismatch|invalid input/i],
  ['oom', /out of memory|bad_alloc|allocation failed|failed to allocate/i],
  ['wasm_trap', /wasm trap|unreachable|runtimeerror|memory access out of bounds/i],
  ['session_ended', /session (?:already|is|was) |ended session|released|invalid session/i],
  ['backend', /no available backend|backend not found|failed to load|wasm not/i],
];

/** Error class only: never the message, which can embed payload-ish detail. */
export function errorName(err: unknown): string {
  const name = (err as { name?: unknown })?.name;
  return typeof name === 'string' && name ? name : 'Error';
}

function errorMessage(err: unknown): string {
  const message = (err as { message?: unknown })?.message;
  return typeof message === 'string' ? message : '';
}

/** Closed vocabulary; anything unrecognised is `unknown`, never a fabricated cause. */
export function classifyRunFailure(err: unknown): RedactionRunFailure {
  if (errorName(err) === 'TimeoutError') return 'timeout';
  const message = errorMessage(err);
  for (const [code, pattern] of SIGNATURES) {
    if (pattern.test(message)) return code;
  }
  return 'unknown';
}

/** Bound on the pasted token; the whole manifest detail is bounded separately. */
const MAX_RUN_FAILURE_CHARS = 48;

/**
 * `<Class>:<cause>` — e.g. `DetectRunFailedError:shape`, `Error:wasm_trap`.
 *
 * When the message carries no recognisable signature the token stays exactly what it was before
 * (`err=AbortError`, `err=DetectRunFailedError`): a suffix of `:unknown` would add noise without
 * adding a fact, and existing reports and the exact-match tests keep their meaning.
 */
export function describeRunFailure(err: unknown): string {
  const cause = classifyRunFailure(err);
  const name = errorName(err);
  const token = cause === 'unknown' ? name : `${name}:${cause}`;
  return token.slice(0, MAX_RUN_FAILURE_CHARS);
}

/**
 * The thrown message, flattened and truncated — for a `console.warn` line only.
 *
 * Never copied into a report: the manifest carries the derived code instead, which is why a device
 * can name its own cause without the citizen having to attach a debugger.
 */
export function describeCauseText(err: unknown, maxChars = 160): string {
  const text = errorMessage(err) || String(err ?? '');
  return text.replace(/\s+/g, ' ').trim().slice(0, maxChars);
}
