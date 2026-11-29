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
}

export const FloatingDock: React.FC<FloatingDockProps> = ({
  currentTab,
  setCurrentTab,
  onOpenReportModal,
  isReadOnly = false,
}) => {
  return (
    <nav
      aria-label="Primary Navigation Dock"
      className="fixed bottom-4 sm:bottom-6 inset-x-0 z-40 px-3 flex justify-center pointer-events-none select-none"
    >
      <div className="pointer-events-auto max-w-full neu-well backdrop-blur-md rounded-full shadow-2xl p-1.5 flex items-center gap-1.5 sm:gap-2">
        {/* Tab 1: Explore */}
        <Button
          variant="segment"
          size="md"
          shape="pill"
          active={currentTab === 'explore'}
          onClick={() => setCurrentTab('explore')}
          className="h-11 px-4 text-xs sm:text-sm whitespace-nowrap shrink-0"
          aria-current={currentTab === 'explore' ? 'page' : undefined}
        >
          <Compass className={`w-4 h-4 shrink-0 ${currentTab === 'explore' ? 'text-stone-950' : 'text-stone-500'}`} />
          <span>Explore</span>
        </Button>

        {/* Center Main Action: Oversized Plus Button */}
        <Button
          variant="accent"
          size="fab"
          shape="pill"
          onClick={onOpenReportModal}
          className={`hover:scale-105 shrink-0 mx-1 -my-4 z-10 ${isReadOnly ? 'opacity-75' : ''}`}
          title={isReadOnly ? 'Submissions paused (Read-Only Mode)' : 'Report an Issue'}
          aria-label={isReadOnly ? 'Submissions paused (Read-Only Mode)' : 'Report an issue'}
        >
          <Plus className="w-8 h-8 stroke-[3]" />
        </Button>

        {/* Tab 2: Personal Activity Hub */}
        <Button
          variant="segment"
          size="md"
          shape="pill"
          active={currentTab === 'activity'}
          onClick={() => setCurrentTab('activity')}
          className="h-11 px-4 text-xs sm:text-sm whitespace-nowrap shrink-0"
          aria-current={currentTab === 'activity' ? 'page' : undefined}
        >
          <ClipboardList className={`w-4 h-4 shrink-0 ${currentTab === 'activity' ? 'text-stone-950' : 'text-stone-500'}`} />
          <span>Activity</span>
        </Button>
      </div>
    </nav>
  );
};

// Aliased export for backwards compatibility
export const MobileTabBar = FloatingDock;
