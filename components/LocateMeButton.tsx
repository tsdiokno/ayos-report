'use client';

import React, { useState } from 'react';
import { LocateFixed, RefreshCw } from 'lucide-react';
import type { NearMeRefreshOutcome, NearMeStatus } from '@/hooks/useExploreFilters';
import type { NormalizedGeoFilter } from '@/lib/types';
import { Button } from './Button';

interface LocateMeButtonProps {
  /** Near Me's live status, so the control can show its in-flight state. */
  nearMeStatus: NearMeStatus;
  /** One-tap fresh consent/GPS check (`refreshNearMeLocation`). */
  onLocateMe: () => Promise<NearMeRefreshOutcome>;
  geoFilter: NormalizedGeoFilter | null;
}

/**
 * The one-tap fresh device fix, anchored above the navigation dock's right end on mobile and at
 * the viewport's lower-right on `sm` and up (via the dock's `overlay` slot).
 *
 * Always visible, so locating is never conditional on the current feed preset. A failed fresh
 * fix keeps the anchor the feed is already showing, so the failure is recorded against that
 * anchor's identity and clears itself as soon as a successful fix replaces it (new
 * `capturedAt` → new identity).
 */
export const LocateMeButton: React.FC<LocateMeButtonProps> = ({
  nearMeStatus,
  onLocateMe,
  geoFilter,
}) => {
  const anchorIdentity = geoFilter
    ? `${geoFilter.lat},${geoFilter.lng},${geoFilter.capturedAt ?? ''}`
    : null;
  const [failedAnchorIdentity, setFailedAnchorIdentity] = useState<string | null>(null);
  const showLocateFailed =
    failedAnchorIdentity !== null && failedAnchorIdentity === anchorIdentity;
  const isLocating = nearMeStatus === 'locating';

  const handleLocateMe = async () => {
    setFailedAnchorIdentity(null);
    const outcome = await onLocateMe();
    if (
      outcome.kind === 'denied' ||
      outcome.kind === 'unavailable' ||
      outcome.kind === 'timeout' ||
      outcome.kind === 'unsupported' ||
      outcome.kind === 'blocked'
    ) {
      setFailedAnchorIdentity(anchorIdentity);
    }
  };

  return (
    <div className="flex flex-col items-end gap-1.5">
      {showLocateFailed && (
        <span
          role="status"
          className="rounded-full bg-stone-50/95 px-2 py-0.5 text-[11px] text-stone-600 shadow-2xs"
        >
          Couldn&apos;t update location
        </span>
      )}
      <Button
        variant="subtle"
        size="icon-md"
        onClick={() => void handleLocateMe()}
        disabled={isLocating}
        aria-busy={isLocating}
        aria-label={isLocating ? 'Locating…' : 'Locate me'}
        title={isLocating ? 'Locating…' : 'Locate me'}
      >
        {isLocating ? (
          <RefreshCw aria-hidden="true" className="w-5 h-5 shrink-0 animate-spin" />
        ) : (
          <LocateFixed aria-hidden="true" className="w-5 h-5 shrink-0" />
        )}
      </Button>
    </div>
  );
};
