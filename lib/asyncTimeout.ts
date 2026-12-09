/**
 * One bounded wait for every client-side inference path.
 *
 * ONNX Runtime sessions, model downloads and wasm inference are all host operations that can
 * never settle (a tab hidden mid-compile, a stalled stream, a wasm trap that swallows its
 * rejection). Resolving `null` instead of rejecting is deliberate: every caller here treats a
 * timeout as "skipped, fail open", never as a failure the citizen has to answer for.
 *
 * One home because `lib/photoRedaction/models.ts` and `lib/moderation/image/clientGate/session.ts`
 * both need it and a second copy would drift on the resolve/reject handling.
 */
export function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return withTimeoutOutcome(promise, ms).then((outcome) =>
    outcome.kind === 'settled' ? outcome.value : null
  );
}

/**
 * What a bounded wait actually observed.
 *
 * `withTimeout` collapses three very different facts into `null`, which is right for a caller that
 * only asks "may I proceed?" and wrong for one that has to *name* the failure: a wasm inference
 * that rejected 30 ms in (`Error: failed to call OrtRun()`) is not a budget overrun, and reporting
 * it as one hides the platform's real error class from the citizen's report and points the retry
 * at the wrong thing. This variant keeps the distinction so the caller can decide.
 */
export type TimeoutOutcome<T> =
  | { kind: 'settled'; value: T }
  | { kind: 'timeout' }
  | { kind: 'rejected'; error: unknown };

/**
 * Bounded wait that reports which of the three outcomes happened.
 *
 * Never rejects, so a caller cannot accidentally lose the timeout path, and `withTimeout` is
 * derived from it — one implementation, so the two can never disagree about a settled value.
 */
export function withTimeoutOutcome<T>(promise: Promise<T>, ms: number): Promise<TimeoutOutcome<T>> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (outcome: TimeoutOutcome<T>) => {
      if (settled) return;
      settled = true;
      resolve(outcome);
    };
    const timer = setTimeout(() => finish({ kind: 'timeout' }), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        finish({ kind: 'settled', value });
      },
      (error: unknown) => {
        clearTimeout(timer);
        finish({ kind: 'rejected', error });
      }
    );
  });
}
