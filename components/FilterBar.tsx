'use client';

import React, { useState } from 'react';
import dynamic from 'next/dynamic';
import {
  X,
  SlidersHorizontal,
  Navigation,
  Bookmark,
  Compass,
  ChevronDown,
  Map as MapIcon,
  RefreshCw,
} from 'lucide-react';
import { useJurisdictionOptions } from '@/hooks/useJurisdictionOptions';
import type { NearMeRefreshOutcome, NearMeStatus } from '@/hooks/useExploreFilters';
import {
  DateRangePreset,
  ExplorePreset,
  NormalizedGeoFilter,
  SortMode,
  StatusFilter,
} from '@/lib/types';
import {
  buildFilterPresetLabel,
  findMatchingFilterPreset,
  type FilterPreset,
  type FilterPresetFilters,
} from '@/lib/filterPresets';
import { Button } from './Button';
import { SurfaceCard } from './SurfaceCard';
import { NearMeAnchorChip } from './NearMeAnchorChip';

const FilterDrawerModal = dynamic(
  () => import('./filter/FilterDrawerModal').then((m) => m.FilterDrawerModal),
  { ssr: false }
);

const SaveFilterPresetModal = dynamic(
  () => import('./SaveFilterPresetModal').then((m) => m.SaveFilterPresetModal),
  { ssr: false }
);

const DeleteFilterPresetModal = dynamic(
  () => import('./DeleteFilterPresetModal').then((m) => m.DeleteFilterPresetModal),
  { ssr: false }
);

interface FilterBarProps {
  activePreset: ExplorePreset;
  onSelectPreset: (preset: ExplorePreset) => void;
  geoFilter: NormalizedGeoFilter | null;
  onClearGeoFilter: () => void;
  onOpenPinModal: () => void;
  savedCount: number;
  /** Near Me's live status, so the Locate me control can show its in-flight state. */
  nearMeStatus: NearMeStatus;
  /** One-tap fresh consent/GPS check (`refreshNearMeLocation`); shared by the map and list views. */
  onLocateMe: () => Promise<NearMeRefreshOutcome>;

  searchQuery: string;
  setSearchQuery: (query: string) => void;
  selectedRegion: string;
  onSelectRegion: (region: string) => void;
  selectedProvince: string;
  onSelectProvince: (province: string) => void;
  selectedCity: string;
  onSelectCity: (city: string) => void;
  selectedBarangay: string;
  onSelectBarangay: (barangay: string) => void;
  selectedCategory: string;
  setSelectedCategory: (cat: string) => void;
  selectedAgency: string;
  setSelectedAgency: (agency: string) => void;
  statusFilter: StatusFilter;
  setStatusFilter: (status: StatusFilter) => void;
  datePreset: DateRangePreset;
  setDatePreset: (preset: DateRangePreset) => void;
  customDateFrom: string;
  setCustomDateFrom: (val: string) => void;
  customDateTo: string;
  setCustomDateTo: (val: string) => void;
  sortMode: SortMode;
  setSortMode: (mode: SortMode) => void;
  onClearAllFilters: () => void;
  totalFilteredCount: number;
  viewMode?: 'list' | 'map';
  onChangeViewMode?: (mode: 'list' | 'map') => void;
  currentFilters: FilterPresetFilters;
  savedPresets: FilterPreset[];
  onApplyPreset: (preset: FilterPreset) => void;
  onSavePreset: (label: string) => void;
  onDeletePreset: (presetId: string) => void;
}

export const FilterBar: React.FC<FilterBarProps> = ({
  activePreset,
  onSelectPreset,
  geoFilter,
  onClearGeoFilter,
  onOpenPinModal,
  savedCount,
  nearMeStatus,
  onLocateMe,
  searchQuery,
  setSearchQuery,
  selectedRegion,
  onSelectRegion,
  selectedProvince,
  onSelectProvince,
  selectedCity,
  onSelectCity,
  selectedBarangay,
  onSelectBarangay,
  selectedCategory,
  setSelectedCategory,
  selectedAgency,
  setSelectedAgency,
  statusFilter,
  setStatusFilter,
  datePreset,
  setDatePreset,
  customDateFrom,
  setCustomDateFrom,
  customDateTo,
  setCustomDateTo,
  sortMode,
  setSortMode,
  onClearAllFilters,
  totalFilteredCount,
  viewMode = 'list',
  onChangeViewMode,
  currentFilters,
  savedPresets,
  onApplyPreset,
  onSavePreset,
  onDeletePreset,
}) => {
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [isSavePresetOpen, setIsSavePresetOpen] = useState(false);
  const [isDeletePresetOpen, setIsDeletePresetOpen] = useState(false);
  const [isDraftVisible, setIsDraftVisible] = useState(false);

  // Near Me's anchor row: the freshness chip plus the one-tap "Locate me" control. A failed fresh
  // fix keeps the current anchor, so the failure is recorded against that anchor's identity and
  // clears itself as soon as a successful fix replaces it (new `capturedAt` → new identity).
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

  // Cascading Region → Province → City → Barangay options from the PSGC catalog (the same
  // dataset the pin resolver reads). Loaded when the drawer opens, or earlier when a saved view
  // needs place labels.
  const jurisdiction = useJurisdictionOptions({
    enabled: isDrawerOpen || savedPresets.length > 0,
    selectedRegion,
    selectedProvince,
    selectedCity,
  });

  // A pinned/Near Me view defaults to nearest-to-furthest; every other view defaults to newest.
  const defaultSortMode: SortMode = geoFilter ? 'nearest' : 'recent';
  const isDefaultSort = sortMode === defaultSortMode;

  const activeFiltersCount = [
    statusFilter !== 'all',
    !isDefaultSort,
    selectedRegion !== 'all',
    selectedProvince !== 'all',
    selectedCity !== 'all',
    selectedBarangay !== 'all',
    selectedCategory !== 'all',
    selectedAgency !== 'all',
    datePreset !== 'all',
  ].filter(Boolean).length;

  const isAnyFilterActive =
    searchQuery.trim() !== '' || activeFiltersCount > 0 || geoFilter !== null;

  const matchedPreset = React.useMemo(
    () => findMatchingFilterPreset(savedPresets, currentFilters),
    [savedPresets, currentFilters]
  );

  // Draft option: shown after the drawer closes with active filters; removed on cancel, save, or applying a view.
  const showDraftOption = isDraftVisible && activeFiltersCount > 0 && !matchedPreset;
  const canSaveCurrentView = activeFiltersCount > 0 && !matchedPreset;
  // Delete is only offered while a saved view is the active feed selection.
  const canDeleteCurrentView = activeFiltersCount > 0 && matchedPreset !== undefined;
  const currentViewLabel = React.useMemo(
    () => buildFilterPresetLabel(currentFilters),
    [currentFilters]
  );

  const feedSelectValue = matchedPreset && activeFiltersCount > 0
    ? `preset:${matchedPreset.id}`
    : showDraftOption
    ? 'draft'
    : activePreset;

  const handleFeedSelectChange = (value: string) => {
    if (value.startsWith('preset:')) {
      const preset = savedPresets.find((p) => `preset:${p.id}` === value);
      if (preset) {
        setIsDraftVisible(false);
        onApplyPreset(preset);
      }
      return;
    }
    if (value === 'draft') return;
    setIsDraftVisible(false);
    onSelectPreset(value as ExplorePreset);
  };

  const selectedRegionName = jurisdiction.selectedRegionLabel;

  return (
    <>
      <SurfaceCard as="section" padding="sm" aria-label="Explore Reports Omnibar" className="transition-all space-y-3">
        {/* Row 1: Preset View Select + Filters Button */}
        <div className="flex items-center justify-between gap-2">
          <div className="relative flex-1 min-w-0">
            {activePreset === 'near_me' ? (
              <Navigation
                aria-hidden="true"
                className="w-4 h-4 text-yellow-600 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              />
            ) : activePreset === 'saved' ? (
              <Bookmark
                aria-hidden="true"
                className="w-4 h-4 text-yellow-600 fill-yellow-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              />
            ) : (
              <Compass
                aria-hidden="true"
                className="w-4 h-4 text-stone-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              />
            )}

            <select
              aria-label="Feed view"
              value={feedSelectValue}
              onChange={(e) => handleFeedSelectChange(e.target.value)}
              className="w-full h-11 pl-10 pr-9 filter-control-text font-bold bg-stone-100 border border-stone-200 rounded-xl text-stone-950 focus:outline-none focus:border-yellow-400 focus:bg-stone-50 transition-colors appearance-none cursor-pointer truncate"
            >
              <option value="all">All Reports</option>
              <option value="near_me">Near Me</option>
              <option value="saved">
                {savedCount > 0 ? `Saved Reports (${savedCount})` : 'Saved Reports'}
              </option>
              {savedPresets.length > 0 && (
                <optgroup label="Saved views">
                  {savedPresets.map((preset) => (
                    <option key={preset.id} value={`preset:${preset.id}`}>
                      {preset.label}
                    </option>
                  ))}
                </optgroup>
              )}
              {showDraftOption && (
                <option value="draft">{`${currentViewLabel} (unsaved)`}</option>
              )}
            </select>

            <ChevronDown
              aria-hidden="true"
              className="w-4 h-4 text-stone-500 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none"
            />
          </div>

          <Button
            variant="default"
            size="md"
            active={activeFiltersCount > 0}
            onClick={() => setIsDrawerOpen(true)}
            className="h-11 px-3.5 filter-control-text shrink-0 whitespace-nowrap"
            aria-expanded={isDrawerOpen}
            aria-label={`Open filters (${activeFiltersCount} active)`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
            <span>Filters</span>
            {activeFiltersCount > 0 && (
              <span className="min-w-[20px] h-5 px-1 rounded-full bg-stone-950 text-stone-50 font-black filter-control-text flex items-center justify-center tabular-nums">
                {activeFiltersCount}
              </span>
            )}
          </Button>

          {onChangeViewMode && (
            <Button
              variant="default"
              size="md"
              active={viewMode === 'map'}
              onClick={() => onChangeViewMode(viewMode === 'map' ? 'list' : 'map')}
              className="h-11 px-3.5 filter-control-text shrink-0 whitespace-nowrap"
              aria-pressed={viewMode === 'map'}
              aria-label="Toggle map view"
            >
              <MapIcon className="w-3.5 h-3.5 shrink-0" />
              <span>Map</span>
            </Button>
          )}
        </div>

        {/* Quiet Count Footer: one row — Near Me's freshness chip, the report count, Clear filters,
            and (far right) the one-tap "Locate me" control. Rendered once here, so the map and
            list views share the same controls. */}
        <div className="flex items-center gap-2 sm:gap-3 min-w-0 text-xs text-stone-500 pt-1.5 border-t border-stone-200/70">
          {activePreset === 'near_me' && geoFilter && <NearMeAnchorChip geoFilter={geoFilter} />}

          <div className="min-w-0 truncate">
            <strong className="text-stone-950 font-bold tabular-nums">{totalFilteredCount}</strong>
            <span> {totalFilteredCount === 1 ? 'report' : 'reports'} shown</span>
          </div>

          {isAnyFilterActive && (
            <Button
              variant="link"
              size="inline"
              onClick={onClearAllFilters}
              className="text-stone-700 font-bold filter-control-text gap-1 shrink-0"
            >
              <X className="w-3.5 h-3.5" />
              <span>Clear filters</span>
            </Button>
          )}

          {activePreset === 'near_me' && geoFilter && (
            <Button
              variant="subtle"
              size="xs"
              onClick={() => void handleLocateMe()}
              disabled={isLocating}
              aria-busy={isLocating}
              className="ml-auto shrink-0 whitespace-nowrap filter-control-text"
            >
              <RefreshCw
                aria-hidden="true"
                className={`w-3.5 h-3.5 shrink-0 ${isLocating ? 'animate-spin' : ''}`}
              />
              <span>{isLocating ? 'Locating…' : 'Locate me'}</span>
            </Button>
          )}
        </div>

        {/* A failed fresh fix keeps the current anchor, so the failure is a quiet line under the
            row and clears itself once a successful fix replaces the anchor. */}
        {showLocateFailed && (
          <span role="status" className="text-[11px] text-stone-600">
            Couldn&apos;t update location
          </span>
        )}
      </SurfaceCard>

      {/* Secondary Granular Filters Drawer Modal */}
      {isDrawerOpen && (
        <FilterDrawerModal
          isOpen={isDrawerOpen}
          onClose={() => {
            setIsDrawerOpen(false);
            setIsDraftVisible(true);
          }}
          geoFilter={geoFilter}
          onOpenPinModal={onOpenPinModal}
          onClearGeoFilter={onClearGeoFilter}
          searchQuery={searchQuery}
          setSearchQuery={setSearchQuery}
          statusFilter={statusFilter}
          setStatusFilter={setStatusFilter}
          sortMode={sortMode}
          setSortMode={setSortMode}
          datePreset={datePreset}
          setDatePreset={setDatePreset}
          customDateFrom={customDateFrom}
          setCustomDateFrom={setCustomDateFrom}
          customDateTo={customDateTo}
          setCustomDateTo={setCustomDateTo}
          selectedRegion={selectedRegion}
          selectedRegionName={selectedRegionName}
          regions={jurisdiction.regions}
          onSelectRegion={onSelectRegion}
          selectedProvince={selectedProvince}
          selectedProvinceName={jurisdiction.selectedProvinceLabel}
          provinces={jurisdiction.provinces}
          hasProvinceTier={jurisdiction.hasProvinceTier}
          onSelectProvince={onSelectProvince}
          selectedCity={selectedCity}
          selectedCityLabel={jurisdiction.selectedCityLabel}
          cities={jurisdiction.cities}
          onSelectCity={onSelectCity}
          selectedBarangay={selectedBarangay}
          barangays={jurisdiction.barangays}
          isLoadingBarangays={jurisdiction.isLoadingBarangays}
          onSelectBarangay={onSelectBarangay}
          selectedCategory={selectedCategory}
          setSelectedCategory={setSelectedCategory}
          selectedAgency={selectedAgency}
          setSelectedAgency={setSelectedAgency}
          totalFilteredCount={totalFilteredCount}
          isAnyFilterActive={isAnyFilterActive}
          onClearAllFilters={onClearAllFilters}
          canSaveCurrentView={canSaveCurrentView}
          onRequestSavePreset={() => setIsSavePresetOpen(true)}
          canDeleteCurrentView={canDeleteCurrentView}
          onRequestDeletePreset={() => setIsDeletePresetOpen(true)}
        />
      )}

      {isDeletePresetOpen && matchedPreset && (
        <DeleteFilterPresetModal
          isOpen={isDeletePresetOpen}
          presetLabel={matchedPreset.label}
          onConfirmDelete={() => {
            onDeletePreset(matchedPreset.id);
            setIsDeletePresetOpen(false);
          }}
          onCancel={() => setIsDeletePresetOpen(false)}
        />
      )}

      {isSavePresetOpen && (
        <SaveFilterPresetModal
          isOpen={isSavePresetOpen}
          defaultLabel={currentViewLabel}
          onConfirmSave={(label) => {
            onSavePreset(label);
            setIsSavePresetOpen(false);
            setIsDraftVisible(false);
          }}
          onCancel={() => {
            setIsSavePresetOpen(false);
            setIsDraftVisible(false);
          }}
        />
      )}
    </>
  );
};
