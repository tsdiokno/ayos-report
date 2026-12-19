'use client';

import React from 'react';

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
    <p className="text-[11px] text-stone-500 leading-snug">
      {isInferringGeo
        ? 'Reading photo location...'
        : 'A photo is not necessary. Submit your vote to help confirm that the repair is complete.'}
    </p>
  );
};
