'use client';

import React from 'react';
import { Check, Copy } from 'lucide-react';
import { buildFailureManifest, buildFailureReference, type FailureFacts } from '@/lib/failureManifest';
import { useClipboardCopy } from '@/hooks/useClipboardCopy';
import { Button } from './Button';

interface FailureReferenceLineProps {
  /** Facts for the current failure; `null` renders nothing. */
  facts: FailureFacts | null | undefined;
  className?: string;
}

/**
 * The only technical row a citizen ever sees, and it sits *under* the failing surface (below the
 * photo preview, or below the form-level message) — never inside the preview and never over it, so
 * it cannot crowd the error copy out of the frame and it stays readable while the scrim covers the
 * photo.
 *
 * The visible text is a derived reference (`UPLOAD · presign HTTP 404`); the copy button writes the
 * XML manifest from `lib/failureManifest.ts`, which is the only place that decides what a support
 * report may contain. Shaped like `ReportCopyIdButton` so both copy controls read as one control.
 */
export const FailureReferenceLine: React.FC<FailureReferenceLineProps> = ({ facts, className = '' }) => {
  const { copied, copy } = useClipboardCopy();
  const reference = buildFailureReference(facts);
  if (!facts || !reference) return null;

  return (
    <div className={`flex items-center gap-1.5 min-w-0 ${className}`.trim()}>
      <p
        className="flex-1 min-w-0 truncate font-mono text-[10px] leading-snug text-stone-500"
        title={reference}
      >
        {reference}
      </p>
      <Button
        variant="subtle"
        size="xs"
        shape="square"
        onClick={() => void copy(buildFailureManifest(facts))}
        aria-label="Copy failure report for support"
        title="Copy failure report"
        className={`shrink-0 font-semibold ${copied ? 'text-positive' : 'text-stone-700'}`}
      >
        {copied ? (
          <>
            <Check className="w-3.5 h-3.5 stroke-[2.5]" />
            <span className="tracking-normal font-bold">Copied</span>
          </>
        ) : (
          <>
            <Copy className="w-3.5 h-3.5" />
            <span className="tracking-normal">Copy</span>
          </>
        )}
      </Button>
    </div>
  );
};
