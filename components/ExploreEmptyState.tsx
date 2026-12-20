'use client';

import React from 'react';
import {
  Bookmark,
  Compass,
  MapPin,
  MessageSquareWarning,
  Navigation,
  RefreshCw,
} from 'lucide-react';
import { ExplorePreset, NormalizedGeoFilter } from '@/lib/types';
import type { NearMeStatus } from '@/hooks/useExploreFilters';
import { EmptyStateCard } from './EmptyStateCard';
import { Button } from './Button';
import { FeedActionTip } from './FeedActionTip';

interface ExploreEmptyStateProps {
  isNearMeAwaitingLocation: boolean;
  nearMeStatus: NearMeStatus;
  activePreset: ExplorePreset;
  savedCount: number;
  geoFilter: NormalizedGeoFilter | null;
  totalReportsCount: number;
  onRequestNearMeLocation: () => void;
  onOpenDropPinModal: () => void;
  onSelectPreset: (preset: ExplorePreset) => void;
  onClearAllFilters: () => void;
  onOpenUploadModal: () => void;
}

export const ExploreEmptyState: React.FC<ExploreEmptyStateProps> = ({
  isNearMeAwaitingLocation,
  nearMeStatus,
  activePreset,
  savedCount,
  geoFilter,
  totalReportsCount,
  onRequestNearMeLocation,
  onOpenDropPinModal,
  onSelectPreset,
  onClearAllFilters,
  onOpenUploadModal,
}) => {
  // The same sentence `FeedTipNote` shows under the filters panel: a placeholder has no
  // cards to act on, so the card repeats it too.
  const feedTip = (
    <p className="text-xs text-stone-600 max-w-xs mx-auto leading-relaxed">
      <FeedActionTip />
    </p>
  );

  if (isNearMeAwaitingLocation) {
    if (nearMeStatus === 'locating' || nearMeStatus === 'loading') {
      return (
        <EmptyStateCard
          paddingClass="p-8 sm:p-10"
          spaceClass="space-y-3.5"
          icon={<RefreshCw className="w-8 h-8 text-yellow-600 mx-auto animate-spin" />}
          title="Checking your location..."
          description="Looking for nearby reported issues."
          action={
            <>
              <Button
                variant="default"
                size="md"
                onClick={onOpenDropPinModal}
                className="text-xs"
              >
                <MapPin className="w-3.5 h-3.5" />
                <span>Drop a pin instead</span>
              </Button>
              {feedTip}
            </>
          }
        />
      );
    }

    // Shared by the plain and blocked cards: the retry re-queries the browser permission, so a
    // citizen who allows location in browser settings recovers on the next tap without a reload.
    const locationActions = (
      <>
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-2.5 pt-1 max-w-sm mx-auto">
          <Button
            variant="default"
            size="md"
            onClick={onRequestNearMeLocation}
            className="flex-1 text-xs whitespace-nowrap"
          >
            <Navigation className="w-3.5 h-3.5" />
            <span>Share my location</span>
          </Button>
          <Button
            variant="default"
            size="md"
            onClick={onOpenDropPinModal}
            className="flex-1 text-xs whitespace-nowrap"
          >
            <MapPin className="w-3.5 h-3.5" />
            <span>Drop a pin</span>
          </Button>
        </div>
        {feedTip}
      </>
    );

    if (nearMeStatus === 'blocked') {
      return (
        <EmptyStateCard
          paddingClass="p-8 sm:p-10"
          spaceClass="space-y-3.5"
          descriptionWidthClass="max-w-sm"
          icon={<Navigation className="w-9 h-9 text-stone-500 mx-auto" />}
          title="Location access is blocked"
          description="Your browser is blocking location for this site. Allow location in your browser's site settings, then tap Share my location again, or drop a pin on OpenStreetMap to see nearby issues."
          action={locationActions}
        />
      );
    }

    return (
      <EmptyStateCard
        paddingClass="p-8 sm:p-10"
        spaceClass="space-y-3.5"
        descriptionWidthClass="max-w-sm"
        icon={<Navigation className="w-9 h-9 text-stone-500 mx-auto" />}
        title="Location needed for Near Me"
        description="Share your current location or drop a pin on OpenStreetMap to see nearby issues."
        action={locationActions}
      />
    );
  }

  if (activePreset === 'saved' && savedCount === 0) {
    return (
      <EmptyStateCard
        icon={<Bookmark className="w-9 h-9 text-stone-400 mx-auto" />}
        title="No saved reports yet"
        description="Tap the bookmark icon in the upper-right corner of any report card to save and follow its progress."
        action={
          <>
            <Button
              variant="default"
              size="md"
              onClick={() => onSelectPreset('all')}
              className="text-xs"
            >
              <Compass className="w-3.5 h-3.5" />
              <span>Browse all reports</span>
            </Button>
            {feedTip}
          </>
        }
      />
    );
  }

  if (activePreset === 'near_me' && geoFilter) {
    return (
      <EmptyStateCard
        descriptionWidthClass="max-w-sm"
        icon={<MapPin className="w-9 h-9 text-stone-500 mx-auto" />}
        title="No reports near this location"
        description="Try moving your map pin to another neighborhood, clearing secondary filters, or reporting a hazard nearby."
        action={
          <>
            <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
              <Button
                variant="default"
                size="md"
                onClick={onOpenDropPinModal}
                className="text-xs"
              >
                Adjust pin
              </Button>
              <Button
                variant="default"
                size="md"
                onClick={onClearAllFilters}
                className="text-xs"
              >
                Show all areas
              </Button>
            </div>
            {feedTip}
          </>
        }
      />
    );
  }

  if (totalReportsCount === 0) {
    return (
      <EmptyStateCard
        spaceClass="space-y-2.5"
        icon={<MessageSquareWarning className="w-9 h-9 text-stone-500 mx-auto" />}
        title="No civic reports yet"
        description="Be the first to report an unresolved street, utility, or flooding issue in your area."
        action={
          <>
            <Button
              variant="default"
              size="md"
              onClick={onOpenUploadModal}
              className="text-xs mt-1"
            >
              Submit First Report
            </Button>
            {feedTip}
          </>
        }
      />
    );
  }

  return (
    <EmptyStateCard
      spaceClass="space-y-2.5"
      icon={<MessageSquareWarning className="w-9 h-9 text-stone-500 mx-auto" />}
      title="No reports match these filters"
      description="Try clearing a filter or broadening your date range to see more submissions."
      action={
        <>
          <Button
            variant="default"
            size="md"
            onClick={onClearAllFilters}
            className="text-xs mt-1"
          >
            Clear Filters
          </Button>
          {feedTip}
        </>
      }
    />
  );
};
