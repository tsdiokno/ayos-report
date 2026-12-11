'use client';

import React from 'react';
import { MapPin } from 'lucide-react';
import { FixLikelihoodAssessment } from '@/lib/fixVerification';
import { ToneStatusCard } from '../ToneStatusCard';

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
          badge: 'bg-positive text-white',
          icon: 'text-positive',
        }
      : assessment.level === 'moderate'
      ? {
          container: 'bg-yellow-50 border-yellow-200 text-yellow-900',
          badge: 'bg-yellow-400 text-white',
          icon: 'text-yellow-700',
        }
      : {
          container: 'bg-danger-50 border-danger-200 text-danger-800',
          badge: 'bg-danger text-white',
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
          <span
            className={`px-2 py-0.5 rounded-md text-[11px] font-black shrink-0 tabular-nums ${likelihoodTone.badge}`}
          >
            {assessment.likelihoodPercent}% · {assessment.label}
          </span>
        )}
      </div>

      {!isInferringGeo && assessment.reasons.length > 0 && (
        <div className="text-[11px] opacity-90">{assessment.reasons.join(' · ')}</div>
      )}
    </ToneStatusCard>
  );
};
