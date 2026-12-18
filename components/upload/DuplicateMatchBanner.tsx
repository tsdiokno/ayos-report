'use client';

import React from 'react';
import { Check, X } from 'lucide-react';
import { SimilarityResult } from '@/lib/similarity';
import { Button } from '../Button';
import { ReportCard } from '../ReportCard';

interface DuplicateMatchBannerProps {
  similarReports: SimilarityResult[];
  onDismiss: () => void;
  onConfirmSameIssue?: (reportId: string) => void;
  isConfirming?: boolean;
}

export const DuplicateMatchBanner: React.FC<DuplicateMatchBannerProps> = ({
  similarReports,
  onDismiss,
  onConfirmSameIssue,
  isConfirming = false,
}) => {
  const topMatch = similarReports[0];
  if (!topMatch) return null;

  return (
    <div className="bg-yellow-50/90 border-2 border-yellow-400 rounded-modal-card squircle p-3 sm:p-3.5 space-y-2.5 transition-all">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xs sm:text-sm font-black text-stone-950 leading-tight">
          Is this the same issue?
        </h3>

        <Button
          variant="subtle"
          size="icon-xs"
          onClick={onDismiss}
          disabled={isConfirming}
          aria-label="Dismiss duplicate check"
          title="Dismiss"
          className="text-stone-700 shrink-0"
        >
          <X className="w-3.5 h-3.5" />
        </Button>
      </div>

      <ReportCard
        report={topMatch.report}
        rankIndex={0}
        distanceKm={topMatch.breakdown.distanceKm}
        className="rounded-modal-card squircle border border-stone-200"
        customFooter={
          <div className="flex items-center gap-2.5 w-full">
            {onConfirmSameIssue && (
              <Button
                variant="default"
                size="sm"
                onClick={() => onConfirmSameIssue(topMatch.report.id)}
                disabled={isConfirming}
                className="flex-1 text-stone-950 font-black"
              >
                <Check className="w-3.5 h-3.5 text-positive-600 shrink-0" strokeWidth={2.5} />
                <span>{isConfirming ? 'Confirming...' : 'Same Issue'}</span>
              </Button>
            )}

            <Button
              variant="surface"
              size="sm"
              onClick={onDismiss}
              disabled={isConfirming}
              className="flex-1 sm:flex-initial sm:min-w-[96px] text-stone-800 font-bold"
            >
              <span>No</span>
            </Button>
          </div>
        }
      />
    </div>
  );
};
