'use client';

import React from 'react';
import { Button } from '@/components/Button';
import { describeViewFailure, formatViewFailureLedger } from '@/lib/viewFailure';

/**
 * The route-level safety net: anything thrown outside a `ViewErrorBoundary` (a card's modal chunk,
 * the filter drawer, the permalink page) lands here instead of on Next's built-in
 * "Application error" page, which tears the whole document down.
 *
 * One message, one button. A chunk that never arrived cannot survive a re-render, so that case
 * reloads; a render throw resets the segment.
 */
export default function RouteError({
  error,
  reset,
}: {
  error: Error;
  reset: () => void;
}) {
  const failure = describeViewFailure(error);

  React.useEffect(() => {
    console.error(formatViewFailureLedger('route', describeViewFailure(error), 0));
  }, [error]);

  const handleAction = () => {
    if (failure.cause === 'chunk') {
      window.location.reload();
      return;
    }
    reset();
  };

  return (
    <div
      role="alert"
      className="min-h-[60vh] flex flex-col items-center justify-center gap-3 px-6 text-center"
    >
      <p className="text-xs text-stone-600 leading-relaxed break-words max-w-sm">
        {failure.message}
      </p>
      <Button variant="default" size="md" onClick={handleAction}>
        {failure.cause === 'chunk' ? 'Reload app' : 'Try again'}
      </Button>
    </div>
  );
}
