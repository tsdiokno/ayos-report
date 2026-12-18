'use client';

import React from 'react';
import { Check } from 'lucide-react';
import { UrbanReport } from '@/lib/types';
import { AgencyContactActions } from '../AgencyContactActions';
import { Button } from '../Button';

interface UploadSuccessViewProps {
  report: UrbanReport;
  /**
   * `confirmed_existing` added a witness confirmation to someone else's report;
   * `own_existing_report` matched the citizen's own report, where no vote is ever written
   * (`lib/reportVoting.ts`), so the copy must not claim one.
   */
  mode?: 'submitted' | 'confirmed_existing' | 'own_existing_report';
  /** What the on-device blur actually did, shown so the citizen is never guessing. */
  redactionSummary?: string | null;
  onDone: () => void;
}

export const UploadSuccessView: React.FC<UploadSuccessViewProps> = ({
  report,
  mode = 'submitted',
  redactionSummary,
  onDone,
}) => {
  const isConfirmedExisting = mode === 'confirmed_existing';
  const isOwnExistingReport = mode === 'own_existing_report';

  return (
    <div className="overflow-y-auto p-5 space-y-4 flex-1 bg-stone-100/70">
      {/* Success Summary Banner */}
      <div className="bg-positive-100 border border-positive-300 rounded-modal-card squircle p-4 flex items-start gap-3 shadow-2xs">
        <div className="w-10 h-10 rounded-full bg-positive border border-positive-600/50 flex items-center justify-center shrink-0 text-white">
          <Check className="w-5 h-5 stroke-[3]" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[11px] font-bold text-stone-700">
              {isConfirmedExisting
                ? 'Thank you! Confirmation added'
                : isOwnExistingReport
                  ? 'This is already your report'
                  : 'Live on Public Feed'}
            </span>
            <span aria-hidden="true" className="text-stone-400">
              ·
            </span>
            <a
              href={`/r/${report.id}`}
              className="text-xs font-semibold tabular-nums tracking-wide text-stone-700 underline"
            >
              /r/{report.id}
            </a>
          </div>
          <h3 className="text-sm font-black text-stone-950 mt-1 leading-snug">
            <span className="text-stone-500 font-semibold tabular-nums tracking-wide mr-1.5">
              #{report.id}
            </span>
            <span>{report.displayTitle}</span>
          </h3>
          <p className="text-xs text-stone-600 mt-0.5">
            {report.location.street}, {report.location.city}
          </p>
          {isConfirmedExisting && (
            <p className="text-[11px] text-stone-700 mt-1.5 leading-snug">
              We added your &ldquo;I&apos;ve been here&rdquo; confirmation to this report instead of creating a duplicate.
            </p>
          )}
          {isOwnExistingReport && (
            <p className="text-[11px] text-stone-700 mt-1.5 leading-snug">
              You already reported this, so nothing was posted twice. You can mark it fixed once
              from its page.
            </p>
          )}
          {redactionSummary && (
            <p className="text-[11px] text-stone-600 mt-1.5 leading-snug">{redactionSummary}</p>
          )}
        </div>
      </div>

      {/* Delegated Agency Contact & Action Options */}
      <AgencyContactActions report={report} />

      {/* Done CTA */}
      <div className="pt-1">
        <Button
          variant="default"
          size="lg"
          fullWidth
          onClick={onDone}
          className="font-bold"
        >
          <span>Done & View Feed</span>
        </Button>
      </div>
    </div>
  );
};
