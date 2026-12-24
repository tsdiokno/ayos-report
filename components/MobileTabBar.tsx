'use client';

import React from 'react';
import { Compass, ClipboardList, Plus } from 'lucide-react';
import { Button } from './Button';

export type PrimaryNavTab = 'explore' | 'activity';

interface FloatingDockProps {
  currentTab: PrimaryNavTab;
  setCurrentTab: (tab: PrimaryNavTab) => void;
  onOpenReportModal: () => void;
  isReadOnly?: boolean;
  /**
   * Optional controls (the floating Locate me button and, on the explore map, the map
   * attribution (i) directly under it). Anchored above the dock's right end on mobile; pinned
   * to the viewport's lower-right corner from `sm` up, where the centered dock leaves it free.
   */
  overlay?: React.ReactNode;
}

export const FloatingDock: React.FC<FloatingDockProps> = ({
  currentTab,
  setCurrentTab,
  onOpenReportModal,
  isReadOnly = false,
  overlay,
}) => {
  // Re-pressing the tab you are already on is a "back to the top of this view" gesture instead of a
  // no-op re-render, so the two long feeds stay reachable with one thumb. Both views scroll the
  // document (no inner scroller), which is why this is a window scroll; a reduced-motion visitor
  // gets the jump without the animation.
  const handleSelectTab = (tab: PrimaryNavTab) => {
    if (tab !== currentTab) {
      setCurrentTab(tab);
      return;
    }
    const prefersReducedMotion =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({ top: 0, behavior: prefersReducedMotion ? 'auto' : 'smooth' });
  };

  return (
    <nav
      aria-label="Primary Navigation Dock"
      className="fixed bottom-4 sm:bottom-6 inset-x-0 z-40 px-3 flex justify-center pointer-events-none select-none"
    >
      <div className="relative w-full sm:w-auto max-w-full">
        <div className="pointer-events-auto w-full sm:w-auto max-w-full neu-well backdrop-blur-md rounded-full shadow-2xl p-1.5 flex items-center gap-1.5 sm:gap-2">
          {/* Tab 1: Explore */}
          <Button
            variant="segment"
            size="md"
            active={currentTab === 'explore'}
            onClick={() => handleSelectTab('explore')}
            className="h-11 px-4 text-xs sm:text-sm whitespace-nowrap flex-1 sm:flex-none"
            aria-current={currentTab === 'explore' ? 'page' : undefined}
          >
            <Compass className={`w-4 h-4 shrink-0 ${currentTab === 'explore' ? 'text-stone-950' : 'text-stone-500'}`} />
            <span>Explore</span>
          </Button>

          {/* Center Main Action: Oversized Plus Button */}
          <Button
            variant="accent"
            size="fab"
            onClick={onOpenReportModal}
            className={`shrink-0 mx-1 -my-4 z-10 ${isReadOnly ? 'opacity-75' : ''}`}
            title={isReadOnly ? 'Submissions paused (Read-Only Mode)' : 'Report an Issue'}
            aria-label={isReadOnly ? 'Submissions paused (Read-Only Mode)' : 'Report an issue'}
          >
            <Plus className="w-8 h-8 stroke-[3]" />
          </Button>

          {/* Tab 2: Personal Activity Hub */}
          <Button
            variant="segment"
            size="md"
            active={currentTab === 'activity'}
            onClick={() => handleSelectTab('activity')}
            className="h-11 px-4 text-xs sm:text-sm whitespace-nowrap flex-1 sm:flex-none"
            aria-current={currentTab === 'activity' ? 'page' : undefined}
          >
            <ClipboardList className={`w-4 h-4 shrink-0 ${currentTab === 'activity' ? 'text-stone-950' : 'text-stone-500'}`} />
            <span>Activity</span>
          </Button>
        </div>

        {/* Above the dock's right end on mobile; the viewport's lower-right from `sm` up, where
            the centered dock leaves that corner free. Never swallows dock taps. */}
        {overlay && (
          <div className="absolute bottom-full right-0 mb-3 pointer-events-auto sm:fixed sm:bottom-6 sm:right-6 sm:mb-0">
            {overlay}
          </div>
        )}
      </div>
    </nav>
  );
};
