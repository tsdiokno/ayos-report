import { describe, expect, it, vi } from 'vitest';
import { withTimeout, withTimeoutOutcome } from '@/lib/asyncTimeout';

/**
 * The bound that every client-side inference runs under.
 *
 * The three outcomes are pinned because collapsing them (`withTimeout` answers `null` for a
 * rejection too) is what made a 36 ms wasm abort report as `budget_exceeded` in a citizen's copied
 * failure report: the redaction step chooses between "spent its budget" and "retry on a fresh
 * session" from exactly this distinction.
 */
describe('bounded waits', () => {
  it('reports a settled value as settled, through both entry points', async () => {
    await expect(withTimeoutOutcome(Promise.resolve(7), 50)).resolves.toEqual({
      kind: 'settled',
      value: 7,
    });
    await expect(withTimeout(Promise.resolve(7), 50)).resolves.toBe(7);
  });

  it('reports a rejected promise as a rejection, never as a timeout', async () => {
    const failure = new Error('failed to call OrtRun()');
    await expect(withTimeoutOutcome(Promise.reject(failure), 5_000)).resolves.toEqual({
      kind: 'rejected',
      error: failure,
    });
  });

  it('keeps the fail-open wrapper answering null for both outcomes', async () => {
    // `models.ts` and the client gate depend on this: a session build that failed or stalled is
    // "skipped", never a failure the citizen has to answer for.
    await expect(withTimeout(Promise.reject(new Error('nope')), 5_000)).resolves.toBeNull();
  });

  it('reports a promise that never settles as a timeout', async () => {
    vi.useFakeTimers();
    try {
      const pending = withTimeoutOutcome(new Promise<number>(() => {}), 1_000);
      await vi.advanceTimersByTimeAsync(1_000);
      await expect(pending).resolves.toEqual({ kind: 'timeout' });
    } finally {
      vi.useRealTimers();
    }
  });
});
