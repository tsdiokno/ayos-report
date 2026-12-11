'use client';

import React, { Suspense, lazy, useState, useSyncExternalStore } from 'react';

/** Nothing to subscribe to: this only asks React "am I rendering on the client yet?". */
const subscribeNoop = () => () => {};

export interface AsyncViewProps<P extends object> {
  /**
   * A module-level loader. It must be stable (one mount builds one `lazy()` from it), so a retry —
   * a remount with a new `key` — is what re-invokes the import.
   */
  load: () => Promise<{ default: React.ComponentType<P> }>;
  componentProps: P;
}

/**
 * A lazily loaded, browser-only view whose import can be retried.
 *
 * `next/dynamic({ ssr: false })` compiles to `React.lazy`, and that lazy stores a rejected import
 * permanently: re-rendering it rethrows the same error, so a "retry" button that only reset state
 * could never recover. Owning the lazy here means the retry is a remount, which builds a new lazy
 * and calls `import()` again — webpack drops a failed chunk entry, so that is a real refetch.
 *
 * The server renders nothing, exactly as the `ssr: false` output did: every one of these views
 * reads browser-only APIs. The client gate is a snapshot (`false` on the server, `true` on the
 * client) rather than an effect, so hydration stays deterministic and no second render is forced.
 */
export function AsyncView<P extends object>({ load, componentProps }: AsyncViewProps<P>) {
  const isClient = useSyncExternalStore(
    subscribeNoop,
    () => true,
    () => false
  );
  const [LazyView] = useState(() => lazy(load));

  if (!isClient) return null;

  return (
    <Suspense fallback={null}>
      <LazyView {...componentProps} />
    </Suspense>
  );
}
