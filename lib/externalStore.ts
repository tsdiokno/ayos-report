/**
 * Minimal module-level external store for `useSyncExternalStore`.
 * Keeps one snapshot plus a listener set; `update` replaces the snapshot and notifies subscribers.
 */
export function createExternalStore<T>(initialState: T) {
  let state = initialState;
  const listeners = new Set<() => void>();

  return {
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot(): T {
      return state;
    },
    getServerSnapshot(): T {
      return initialState;
    },
    update(updater: (previous: T) => T): void {
      state = updater(state);
      for (const listener of listeners) {
        listener();
      }
    },
  };
}
