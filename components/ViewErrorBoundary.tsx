'use client';

import React from 'react';
import { Button } from './Button';
import {
  describeViewFailure,
  formatViewFailureLedger,
  type ViewFailure,
} from '@/lib/viewFailure';

interface ViewErrorBoundaryProps {
  /** View name for the `[view]` ledger line (`explore`, `activity`, `route`). */
  label: string;
  /** How many retries the parent has already granted. */
  attempt: number;
  onRetry: () => void;
  onReload?: () => void;
  children: React.ReactNode;
}

interface ViewErrorBoundaryState {
  failure: ViewFailure | null;
}

function reloadApp(): void {
  if (typeof window !== 'undefined') window.location.reload();
}

/**
 * Keeps one failed view from taking the whole app down, and gives the citizen a way back.
 *
 * Deliberately plain: the error message and one button. It renders exactly when a lazy chunk failed
 * to download, so it must not depend on anything that needs a successful render to look right.
 *
 * The retry has to be a *remount*: `React.lazy` caches a rejected import, so re-rendering the same
 * element just throws again. The parent bumps `attempt` and its boundary `key`, which rebuilds the
 * lazy and re-runs `import()`. Once a retry has already lost, the same one button becomes
 * `Reload app` — the remaining cause is a stale build whose chunk names the server no longer
 * serves, and only a fresh document can fetch the current ones.
 */
export class ViewErrorBoundary extends React.Component<
  ViewErrorBoundaryProps,
  ViewErrorBoundaryState
> {
  state: ViewErrorBoundaryState = { failure: null };

  static getDerivedStateFromError(error: unknown): ViewErrorBoundaryState {
    return { failure: describeViewFailure(error) };
  }

  componentDidCatch(error: unknown): void {
    console.error(
      formatViewFailureLedger(this.props.label, describeViewFailure(error), this.props.attempt)
    );
  }

  private handleAction = (): void => {
    if (this.props.attempt > 0) {
      (this.props.onReload ?? reloadApp)();
      return;
    }
    this.setState({ failure: null });
    this.props.onRetry();
  };

  render(): React.ReactNode {
    const { failure } = this.state;
    if (!failure) return this.props.children;

    return (
      <div role="alert" className="px-4 sm:px-0 py-10 text-center space-y-3">
        <p className="text-xs text-stone-600 leading-relaxed break-words">{failure.message}</p>
        <Button variant="default" size="md" onClick={this.handleAction}>
          {this.props.attempt > 0 ? 'Reload app' : 'Try again'}
        </Button>
      </div>
    );
  }
}
