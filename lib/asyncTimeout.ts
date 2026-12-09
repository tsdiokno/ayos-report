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
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(null);
      }
    );
  });
}
