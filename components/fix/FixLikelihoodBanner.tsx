'use client';

import React from 'react';
import { MapPin } from 'lucide-react';
import { FixLikelihoodAssessment } from '@/lib/fixVerification';
import { ToneStatusCard } from '../ToneStatusCard';
import { StatusPill } from '../StatusPill';

interface FixLikelihoodBannerProps {
  isInferringGeo: boolean;
  assessment: FixLikelihoodAssessment;
}

export const FixLikelihoodBanner: React.FC<FixLikelihoodBannerProps> = ({
  isInferringGeo,
  assessment,
}) => {
  const likelihoodTone =
    assessment.level === 'high'
      ? {
          container: 'bg-positive-50 border-positive-200 text-positive-800',
          pillTone: 'positive' as const,
          icon: 'text-positive',
        }
      : assessment.level === 'moderate'
      ? {
          container: 'bg-yellow-50 border-yellow-200 text-yellow-900',
          pillTone: 'attention' as const,
          icon: 'text-yellow-700',
        }
      : {
          container: 'bg-danger-50 border-danger-200 text-danger-800',
          pillTone: 'danger' as const,
          icon: 'text-danger',
        };

  return (
    <ToneStatusCard
      toneClassName={likelihoodTone.container}
      className="transition-colors"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-bold min-w-0">
          <MapPin className={`w-3.5 h-3.5 shrink-0 ${likelihoodTone.icon}`} />
          <span className="truncate">
            {isInferringGeo ? 'Checking photo geotag...' : assessment.locationSummary}
          </span>
        </div>
        {!isInferringGeo && (
          <StatusPill
            tone={likelihoodTone.pillTone}
            size="sm"
            radius="md"
            weight="black"
            className="shrink-0 tabular-nums"
          >
            {assessment.likelihoodPercent}% · {assessment.label}
          </StatusPill>
        )}
      </div>

      {!isInferringGeo && assessment.reasons.length > 0 && (
        <div className="text-[11px] opacity-90">{assessment.reasons.join(' · ')}</div>
      )}
    </ToneStatusCard>
  );
};
