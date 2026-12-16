'use client';

import React from 'react';
import { Camera } from 'lucide-react';
import { ToneStatusCard } from '../ToneStatusCard';

interface FixLikelihoodBannerProps {
  /** True while the photo's location metadata is being read. */
  isInferringGeo?: boolean;
}

/**
 * Static instructional hint for the fix photo slot.
 *
 * Deliberately carries no confidence score, tier, percentage or downgrade notice: the
 * evidence mechanism is opaque and the server returns only a uniform confirmation.
 */
export const FixLikelihoodBanner: React.FC<FixLikelihoodBannerProps> = ({
  isInferringGeo = false,
}) => {
  return (
    <ToneStatusCard
      toneClassName="bg-stone-50 border-stone-200 text-stone-700"
      space="tight"
      className="transition-colors"
    >
      <div className="flex items-center gap-1.5 font-bold min-w-0">
        <Camera className="w-3.5 h-3.5 shrink-0 text-stone-600" />
        <span className="truncate">
          {isInferringGeo
            ? 'Reading photo location...'
            : 'A clear photo of the repaired spot helps confirm the fix.'}
        </span>
      </div>
    </ToneStatusCard>
  );
};
