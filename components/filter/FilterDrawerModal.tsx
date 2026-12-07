'use client';

import React from 'react';
import {
  AlertTriangle,
  ArrowUp,
  CheckCircle2,
  Clock,
  Navigation,
  SlidersHorizontal,
} from 'lucide-react';
import { AGENCIES, CATEGORY_LABELS } from '@/lib/agencies';
import { DateRangePreset, NormalizedGeoFilter } from '@/lib/types';
import type { SortMode, StatusFilter } from '../FilterBar';
import { ModalShell } from '../ModalShell';
import { ModalHeader } from '../ModalPrimitives';
import { FilterDrawerLocationSection } from './FilterDrawerLocationSection';
import { Button } from '../Button';

interface FilterDrawerModalProps {
  isOpen: boolean;
  onClose: () => void;
  geoFilter: NormalizedGeoFilter | null;
  statusFilter: StatusFilter;
  setStatusFilter: (status: StatusFilter) => void;
  sortMode: SortMode;
  setSortMode: (mode: SortMode) => void;
  datePreset: DateRangePreset;
  setDatePreset: (preset: DateRangePreset) => void;
  customDateFrom: string;
  setCustomDateFrom: (val: string) => void;
  customDateTo: string;
  setCustomDateTo: (val: string) => void;
  selectedRegion: string;
  selectedRegionName: string | null;
  onSelectRegion: (region: string) => void;
  selectedCity: string;
  citiesForRegion: { id: string; name: string }[];
  onSelectCity: (city: string) => void;
  selectedBarangay: string;
  barangaysForCity: string[];
  onSelectBarangay: (barangay: string) => void;
  selectedCategory: string;
  setSelectedCategory: (cat: string) => void;
  selectedAgency: string;
  setSelectedAgency: (agency: string) => void;
  totalFilteredCount: number;
  isAnyFilterActive: boolean;
  onClearAllFilters: () => void;
}

export const FilterDrawerModal: React.FC<FilterDrawerModalProps> = ({
  isOpen,
  onClose,
  geoFilter,
  statusFilter,
  setStatusFilter,
  sortMode,
  setSortMode,
  datePreset,
  setDatePreset,
  customDateFrom,
  setCustomDateFrom,
  customDateTo,
  setCustomDateTo,
  selectedRegion,
  selectedRegionName,
  onSelectRegion,
  selectedCity,
  citiesForRegion,
  onSelectCity,
  selectedBarangay,
  barangaysForCity,
  onSelectBarangay,
  selectedCategory,
  setSelectedCategory,
  selectedAgency,
  setSelectedAgency,
  totalFilteredCount,
  isAnyFilterActive,
  onClearAllFilters,
}) => {
  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onClose}
      maxHeightClass="max-h-[90dvh]"
      ariaLabelledBy="filters-drawer-title"
    >
        {/* Drawer Header */}
        <ModalHeader onClose={onClose} closeAriaLabel="Close filters">
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="w-4 h-4 text-yellow-600" />
            <h2 id="filters-drawer-title" className="text-base font-bold text-stone-950">
              Refine Reports
            </h2>
          </div>
        </ModalHeader>

        {/* Scrollable Filter Sections */}
        <div className="p-4 sm:p-5 overflow-y-auto flex-1 space-y-5 bg-stone-100/60">
          {/* Status */}
          <div className="space-y-1.5">
            <label className="block text-xs font-bold text-stone-900">Status</label>
            <div className="flex items-center gap-1.5 p-1.5 neu-well rounded-xl">
              <Button
                variant="segment"
                size="sm"
                shape="square"
                active={statusFilter === 'all'}
                onClick={() => setStatusFilter('all')}
                className="flex-1 min-h-[40px] px-3 filter-control-text whitespace-nowrap"
              >
                All
              </Button>
              <Button
                variant="segment"
                size="sm"
                shape="square"
                active={statusFilter === 'active'}
                onClick={() => setStatusFilter('active')}
                className="flex-1 min-h-[40px] px-3 filter-control-text whitespace-nowrap"
              >
                Active
              </Button>
              <Button
                variant="segment"
                size="sm"
                shape="square"
                active={statusFilter === 'resolved'}
                activeTone="positive"
                onClick={() => setStatusFilter('resolved')}
                className="flex-1 min-h-[40px] px-3 filter-control-text gap-1 whitespace-nowrap"
              >
                <CheckCircle2
                  className={`w-3.5 h-3.5 ${statusFilter === 'resolved' ? 'text-white' : 'text-positive'}`}
                />
                <span>Fixed</span>
              </Button>
            </div>
          </div>

          {/* Sort Order */}
          <div className="space-y-1.5">
            <label className="block text-xs font-bold text-stone-900">Sort Order</label>
            <div className="flex items-center gap-1.5 p-1.5 neu-well rounded-xl overflow-x-auto">
              <Button
                variant="segment"
                size="sm"
                shape="square"
                active={sortMode === 'most_upvotes'}
                onClick={() => setSortMode('most_upvotes')}
                className="flex-1 min-h-[40px] px-2.5 filter-control-text gap-1 whitespace-nowrap"
              >
                <ArrowUp
                  className={`w-3.5 h-3.5 stroke-[3] ${sortMode === 'most_upvotes' ? 'text-stone-950' : 'text-stone-700'}`}
                />
                <span>Top Voted</span>
              </Button>
              <Button
                variant="segment"
                size="sm"
                shape="square"
                active={sortMode === 'recent'}
                onClick={() => setSortMode('recent')}
                className="flex-1 min-h-[40px] px-2.5 filter-control-text gap-1 whitespace-nowrap"
              >
                <Clock className={`w-3.5 h-3.5 ${sortMode === 'recent' ? 'text-stone-950' : 'text-stone-500'}`} />
                <span>Newest</span>
              </Button>
              <Button
                variant="segment"
                size="sm"
                shape="square"
                active={sortMode === 'critical'}
                activeTone="danger"
                onClick={() => setSortMode('critical')}
                className="flex-1 min-h-[40px] px-2.5 filter-control-text gap-1 whitespace-nowrap"
              >
                <AlertTriangle
                  className={`w-3.5 h-3.5 ${sortMode === 'critical' ? 'text-white' : 'text-danger'}`}
                />
                <span>Dangerous</span>
              </Button>
              {geoFilter && (
                <Button
                  variant="segment"
                  size="sm"
                  shape="square"
                  active={sortMode === 'nearest'}
                  onClick={() => setSortMode('nearest')}
                  className="flex-1 min-h-[40px] px-2.5 filter-control-text gap-1 whitespace-nowrap"
                >
                  <Navigation
                    className={`w-3.5 h-3.5 ${sortMode === 'nearest' ? 'text-stone-950' : 'text-stone-500'}`}
                  />
                  <span>Nearest</span>
                </Button>
              )}
            </div>
          </div>

          {/* Date Range */}
          <div className="space-y-2">
            <label className="block text-xs font-bold text-stone-900">Date Range</label>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {(
                [
                  { id: 'all', label: 'Any time' },
                  { id: 'week', label: 'This week' },
                  { id: 'month', label: 'This month' },
                  { id: 'custom', label: 'Custom' },
                ] as const
              ).map((opt) => (
                <Button
                  key={opt.id}
                  variant="surface"
                  size="sm"
                  active={datePreset === opt.id}
                  onClick={() => setDatePreset(opt.id)}
                  className="min-h-[40px] px-3 py-2 filter-control-text whitespace-nowrap"
                >
                  {opt.label}
                </Button>
              ))}
            </div>

            {datePreset === 'custom' && (
              <div className="grid grid-cols-2 gap-2.5 pt-1">
                <div>
                  <label className="block text-[11px] font-bold text-stone-600 mb-1">From</label>
                  <input
                    type="date"
                    value={customDateFrom}
                    max={customDateTo || undefined}
                    onChange={(e) => setCustomDateFrom(e.target.value)}
                    className="w-full h-10 px-3 filter-control-text bg-stone-50 border border-stone-200 rounded-xl text-stone-950 focus:outline-none focus:border-yellow-400"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-stone-600 mb-1">To</label>
                  <input
                    type="date"
                    value={customDateTo}
                    min={customDateFrom || undefined}
                    onChange={(e) => setCustomDateTo(e.target.value)}
                    className="w-full h-10 px-3 filter-control-text bg-stone-50 border border-stone-200 rounded-xl text-stone-950 focus:outline-none focus:border-yellow-400"
                  />
                </div>
              </div>
            )}
          </div>

          <FilterDrawerLocationSection
            geoFilter={geoFilter}
            selectedRegion={selectedRegion}
            selectedRegionName={selectedRegionName}
            onSelectRegion={onSelectRegion}
            selectedCity={selectedCity}
            citiesForRegion={citiesForRegion}
            onSelectCity={onSelectCity}
            selectedBarangay={selectedBarangay}
            barangaysForCity={barangaysForCity}
            onSelectBarangay={onSelectBarangay}
          />

          {/* Classification */}
          <div className="space-y-2.5 pt-1 border-t border-stone-200">
            <div className="pt-2">
              <label className="block text-[11px] font-bold text-stone-700 mb-1">
                Issue Category
              </label>
              <select
                value={selectedCategory}
                onChange={(e) => setSelectedCategory(e.target.value)}
                className="w-full h-11 px-3 filter-control-text bg-stone-50 border border-stone-200 rounded-xl text-stone-950 focus:outline-none focus:border-yellow-400 transition-colors"
              >
                <option value="all">All Categories</option>
                {Object.entries(CATEGORY_LABELS).map(([catKey, val]) => (
                  <option key={catKey} value={catKey}>
                    {val.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-stone-700 mb-1">
                Concerned Agency
              </label>
              <select
                value={selectedAgency}
                onChange={(e) => setSelectedAgency(e.target.value)}
                className="w-full h-11 px-3 filter-control-text bg-stone-50 border border-stone-200 rounded-xl text-stone-950 focus:outline-none focus:border-yellow-400 transition-colors"
              >
                <option value="all">All Government Agencies</option>
                {Object.entries(AGENCIES).map(([agencyKey, ag]) => (
                  <option key={agencyKey} value={agencyKey}>
                    {ag.code} · {ag.shortName}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        {/* Drawer Footer */}
        <div className="px-5 py-3.5 bg-stone-50 border-t border-stone-200 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3">
            <span className="filter-control-text text-stone-600 font-medium">
              <strong className="font-bold text-stone-950 tabular-nums">{totalFilteredCount}</strong>{' '}
              matching
            </span>
            {isAnyFilterActive && (
              <Button
                variant="link"
                size="inline"
                onClick={onClearAllFilters}
                className="filter-control-text font-bold text-stone-600 hover:text-stone-950 underline"
              >
                Reset
              </Button>
            )}
          </div>

          <Button
            variant="default"
            size="md"
            onClick={onClose}
            className="px-5 filter-control-text whitespace-nowrap"
          >
            Show Results
          </Button>
        </div>
    </ModalShell>
  );
};
