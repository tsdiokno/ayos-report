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
import { AGENCIES, CATEGORY_LABELS, getConcernedAgencies } from '@/lib/agencies';
import {
  AgencyId,
  DateRangePreset,
  NormalizedGeoFilter,
  SortMode,
  StatusFilter,
} from '@/lib/types';
import type { JurisdictionOption } from '@/hooks/useJurisdictionOptions';
import { ModalShell } from '../ModalShell';
import { ModalHeader, ModalBody, ModalFooter, ModalTitle } from '../ModalPrimitives';
import { FilterDrawerLocationSection } from './FilterDrawerLocationSection';
import { Button } from '../Button';
import { FieldLabel } from '../FieldLabel';
import { SearchableSelect } from '../SearchableSelect';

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
  regions: JurisdictionOption[];
  onSelectRegion: (region: string) => void;
  selectedProvince: string;
  selectedProvinceName: string | null;
  provinces: JurisdictionOption[];
  hasProvinceTier: boolean;
  onSelectProvince: (province: string) => void;
  selectedCity: string;
  cities: JurisdictionOption[];
  onSelectCity: (city: string) => void;
  selectedBarangay: string;
  barangays: JurisdictionOption[];
  isLoadingBarangays: boolean;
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
  regions,
  onSelectRegion,
  selectedProvince,
  selectedProvinceName,
  provinces,
  hasProvinceTier,
  onSelectProvince,
  selectedCity,
  cities,
  onSelectCity,
  selectedBarangay,
  barangays,
  isLoadingBarangays,
  onSelectBarangay,
  selectedCategory,
  setSelectedCategory,
  selectedAgency,
  setSelectedAgency,
  totalFilteredCount,
  isAnyFilterActive,
  onClearAllFilters,
}) => {
  const categoryOptions = Object.entries(CATEGORY_LABELS).map(([catKey, val]) => ({
    value: catKey,
    label: val.label,
    keywords: val.description,
  }));
  // Cascade: a chosen issue category disables every agency the routing engine cannot assign to
  // it (`concernedAgencies`), so a contradictory category + agency pair cannot be picked here.
  const concernedAgencies = getConcernedAgencies(selectedCategory);
  const agencyOptions = Object.entries(AGENCIES).map(([agencyKey, ag]) => ({
    value: agencyKey,
    label: `${ag.code} · ${ag.shortName}`,
    keywords: ag.code,
    disabled:
      concernedAgencies !== null && !concernedAgencies.includes(agencyKey as AgencyId),
  }));

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onClose}
      maxHeightClass="max-h-[90dvh]"
    >
        {/* Drawer Header */}
        <ModalHeader onClose={onClose} closeAriaLabel="Close filters">
          <ModalTitle icon={SlidersHorizontal}>Refine Reports</ModalTitle>
        </ModalHeader>

        {/* Scrollable Filter Sections */}
        <ModalBody space="lg" tint="muted">
          {/* Status */}
          <div className="space-y-1.5">
            <FieldLabel tone="group">Status</FieldLabel>
            <div className="flex items-center gap-1.5 p-1.5 neu-well rounded-full">
              <Button
                variant="segment"
                size="sm"
                active={statusFilter === 'all'}
                onClick={() => setStatusFilter('all')}
                className="flex-1 min-h-[40px] px-3 filter-control-text whitespace-nowrap"
              >
                All
              </Button>
              <Button
                variant="segment"
                size="sm"
                active={statusFilter === 'active'}
                onClick={() => setStatusFilter('active')}
                className="flex-1 min-h-[40px] px-3 filter-control-text whitespace-nowrap"
              >
                Active
              </Button>
              <Button
                variant="segment"
                size="sm"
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
            <FieldLabel tone="group">Sort Order</FieldLabel>
            <div className="flex items-center gap-1.5 p-1.5 neu-well rounded-full overflow-x-auto">
              <Button
                variant="segment"
                size="sm"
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
            <FieldLabel tone="group">Date Range</FieldLabel>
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
            regions={regions}
            onSelectRegion={onSelectRegion}
            selectedProvince={selectedProvince}
            selectedProvinceName={selectedProvinceName}
            provinces={provinces}
            hasProvinceTier={hasProvinceTier}
            onSelectProvince={onSelectProvince}
            selectedCity={selectedCity}
            cities={cities}
            onSelectCity={onSelectCity}
            selectedBarangay={selectedBarangay}
            barangays={barangays}
            isLoadingBarangays={isLoadingBarangays}
            onSelectBarangay={onSelectBarangay}
          />

          {/* Classification */}
          <div className="space-y-2.5 pt-1 border-t border-stone-200">
            <div className="pt-2">
              <FieldLabel>Issue Category</FieldLabel>
              <SearchableSelect
                ariaLabel="Issue Category"
                options={categoryOptions}
                allOption={{ value: 'all', label: 'All Categories' }}
                value={selectedCategory}
                onChange={setSelectedCategory}
              />
            </div>

            <div>
              <FieldLabel>Concerned Agency</FieldLabel>
              <SearchableSelect
                ariaLabel="Concerned Agency"
                options={agencyOptions}
                allOption={{ value: 'all', label: 'All Government Agencies' }}
                value={selectedAgency}
                onChange={setSelectedAgency}
              />
            </div>
          </div>
        </ModalBody>

        {/* Drawer Footer */}
        <ModalFooter>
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
                className="filter-control-text font-bold text-stone-600 underline"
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
        </ModalFooter>
    </ModalShell>
  );
};
