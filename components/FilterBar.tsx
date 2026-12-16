'use client';

import React, { useState } from 'react';
import dynamic from 'next/dynamic';
import {
  Search,
  X,
  SlidersHorizontal,
  Building2,
  Tag,
  MapPin,
  RotateCcw,
  Navigation,
  Bookmark,
  Compass,
  Calendar,
  ChevronDown,
  List,
  Map as MapIcon,
  Trash2,
} from 'lucide-react';
import { CATEGORY_LABELS, AGENCIES } from '@/lib/agencies';
import { useJurisdictionOptions } from '@/hooks/useJurisdictionOptions';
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
import { FilterChip } from './filter/FilterChip';
import { Button } from './Button';
import { SurfaceCard } from './SurfaceCard';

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

  const selectedCategoryLabel =
    selectedCategory !== 'all'
      ? (CATEGORY_LABELS as Record<string, { label: string }>)[selectedCategory]?.label || selectedCategory
      : null;

  const selectedAgencyLabel =
    selectedAgency !== 'all'
      ? (AGENCIES as Record<string, { code: string }>)[selectedAgency]?.code || selectedAgency
      : null;

  const dateRangeChipLabel = React.useMemo(() => {
    if (datePreset === 'week') return 'This week';
    if (datePreset === 'month') return 'This month';
    if (datePreset === 'custom') {
      if (customDateFrom && customDateTo) return `${customDateFrom} → ${customDateTo}`;
      if (customDateFrom) return `From ${customDateFrom}`;
      if (customDateTo) return `Until ${customDateTo}`;
      return 'Custom dates';
    }
    return null;
  }, [datePreset, customDateFrom, customDateTo]);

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

          {canSaveCurrentView && (
            <Button
              variant="default"
              size="md"
              onClick={() => setIsSavePresetOpen(true)}
              className="h-11 px-3.5 filter-control-text shrink-0 whitespace-nowrap"
              aria-label="Save current filters as a view"
            >
              <Bookmark className="w-3.5 h-3.5 shrink-0" />
              <span>Save View</span>
            </Button>
          )}

          {canDeleteCurrentView && (
            <Button
              variant="default"
              size="md"
              onClick={() => setIsDeletePresetOpen(true)}
              className="h-11 px-3.5 filter-control-text shrink-0 whitespace-nowrap text-red-700"
              aria-label="Delete this saved view"
            >
              <Trash2 className="w-3.5 h-3.5 shrink-0" />
              <span>Delete View</span>
            </Button>
          )}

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
        </div>

        {/* Row 2: Search Input & Quick Reset */}
        <div className="flex items-center gap-2">
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search ID (#7K4M9P), street, barangay, city, or agency..."
              className="w-full h-11 pl-10 pr-9 filter-control-text bg-stone-100 border border-stone-200 rounded-xl text-stone-950 placeholder-stone-400 focus:outline-none focus:border-yellow-400 focus:bg-stone-50 transition-colors font-medium"
            />
            {searchQuery && (
              <Button
                variant="ghost"
                size="icon-xs"
                shape="square"
                onClick={() => setSearchQuery('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 text-stone-400"
                aria-label="Clear search"
              >
                <X className="w-4 h-4" />
              </Button>
            )}
          </div>

          {isAnyFilterActive && (
            <Button
              variant="default"
              size="icon-md"
              onClick={onClearAllFilters}
              className="text-stone-600 shrink-0"
              title="Reset all filters"
              aria-label="Reset all filters"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </Button>
          )}
        </div>

        {/* Active Proximity Banner (GPS or Manual OSM Pin resolved identically into { lat, lng, radiusKm }) */}
        {geoFilter && (
          <div className="flex items-center justify-between gap-2 px-3 py-2 bg-stone-100 border border-stone-200 rounded-xl filter-control-text">
            <div className="flex items-center gap-1.5 min-w-0">
              <MapPin className="w-3.5 h-3.5 text-yellow-600 shrink-0" />
              <span className="text-stone-800 font-semibold truncate">
                Near{' '}
                {geoFilter.source === 'gps'
                  ? 'your current location'
                  : geoFilter.label || 'pinned neighborhood'}
              </span>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <Button
                variant="link"
                size="inline"
                onClick={onOpenPinModal}
                className="font-bold text-stone-700 underline whitespace-nowrap"
              >
                Adjust pin
              </Button>
              <Button
                variant="ghost"
                size="icon-xs"
                shape="square"
                onClick={onClearGeoFilter}
                className="w-6 h-6 text-stone-500"
                aria-label="Clear location filter"
              >
                <X className="w-3.5 h-3.5" />
              </Button>
            </div>
          </div>
        )}

        {/* Active Secondary Filter Chips */}
        {activeFiltersCount > 0 && (
          <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
            {statusFilter !== 'all' && (
              <FilterChip
                label={statusFilter === 'active' ? 'Active' : 'Fixed'}
                tone={statusFilter === 'resolved' ? 'positive' : 'yellow'}
                onRemove={() => setStatusFilter('all')}
                removeAriaLabel="Remove status filter"
              />
            )}

            {!isDefaultSort && (
              <FilterChip
                label={`Order: ${
                  sortMode === 'most_upvotes'
                    ? 'Top Voted'
                    : sortMode === 'nearest'
                    ? 'Nearest'
                    : sortMode === 'recent'
                    ? 'Newest'
                    : 'Dangerous'
                }`}
                tone={sortMode === 'critical' ? 'danger' : 'yellow'}
                onRemove={() => setSortMode(defaultSortMode)}
                removeAriaLabel="Reset sort mode"
              />
            )}

            {dateRangeChipLabel && (
              <FilterChip
                icon={<Calendar className="w-3 h-3 text-yellow-800" />}
                label={dateRangeChipLabel}
                onRemove={() => {
                  setDatePreset('all');
                  setCustomDateFrom('');
                  setCustomDateTo('');
                }}
                removeAriaLabel="Remove date range filter"
              />
            )}

            {selectedRegionName && (
              <FilterChip
                icon={<MapPin className="w-3 h-3 text-yellow-800" />}
                label={selectedRegionName}
                onRemove={() => onSelectRegion('all')}
                removeAriaLabel={`Remove region filter ${selectedRegionName}`}
              />
            )}

            {selectedProvince !== 'all' && (
              <FilterChip
                label={jurisdiction.selectedProvinceLabel || selectedProvince}
                onRemove={() => onSelectProvince('all')}
                removeAriaLabel={`Remove province filter ${
                  jurisdiction.selectedProvinceLabel || selectedProvince
                }`}
              />
            )}

            {selectedCity !== 'all' && (
              <FilterChip
                label={jurisdiction.selectedCityLabel || selectedCity}
                onRemove={() => onSelectCity('all')}
                removeAriaLabel={`Remove city filter ${
                  jurisdiction.selectedCityLabel || selectedCity
                }`}
              />
            )}

            {selectedBarangay !== 'all' && (
              <FilterChip
                label={`Brgy. ${selectedBarangay}`}
                onRemove={() => onSelectBarangay('all')}
                removeAriaLabel={`Remove barangay filter ${selectedBarangay}`}
              />
            )}

            {selectedCategoryLabel && (
              <FilterChip
                icon={<Tag className="w-3 h-3 text-yellow-800" />}
                label={selectedCategoryLabel}
                onRemove={() => setSelectedCategory('all')}
                removeAriaLabel={`Remove category filter ${selectedCategoryLabel}`}
              />
            )}

            {selectedAgencyLabel && (
              <FilterChip
                icon={<Building2 className="w-3 h-3 text-yellow-800" />}
                label={selectedAgencyLabel}
                onRemove={() => setSelectedAgency('all')}
                removeAriaLabel={`Remove agency filter ${selectedAgencyLabel}`}
              />
            )}
          </div>
        )}

        {/* Quiet Count Footer + List/Map Toggle */}
        <div className="flex items-center justify-between gap-2 text-xs text-stone-500 pt-1.5 border-t border-stone-200/70">
          <div className="flex items-center gap-3 min-w-0">
            <div>
              <strong className="text-stone-950 font-bold tabular-nums">{totalFilteredCount}</strong>
              <span> {totalFilteredCount === 1 ? 'report' : 'reports'} shown</span>
            </div>

            {isAnyFilterActive && (
              <Button
                variant="link"
                size="inline"
                onClick={onClearAllFilters}
                className="text-stone-700 font-bold filter-control-text gap-1"
              >
                <X className="w-3.5 h-3.5" />
                <span>Clear filters</span>
              </Button>
            )}
          </div>

          {onChangeViewMode && (
            <div
              role="group"
              aria-label="Explore view mode"
              className="flex items-center gap-1.5 shrink-0"
            >
              <Button
                variant="subtle"
                size="xs"
                active={viewMode === 'list'}
                onClick={() => onChangeViewMode('list')}
                aria-pressed={viewMode === 'list'}
                className={`h-7 px-2.5 filter-control-text gap-1 rounded-md ${
                  viewMode === 'list' ? 'text-stone-950' : 'text-stone-500'
                }`}
              >
                <List className="w-3.5 h-3.5" />
                <span>List</span>
              </Button>
              <Button
                variant="subtle"
                size="xs"
                active={viewMode === 'map'}
                onClick={() => onChangeViewMode('map')}
                aria-pressed={viewMode === 'map'}
                className={`h-7 px-2.5 filter-control-text gap-1 rounded-md ${
                  viewMode === 'map' ? 'text-stone-950' : 'text-stone-500'
                }`}
              >
                <MapIcon className="w-3.5 h-3.5" />
                <span>Map</span>
              </Button>
            </div>
          )}
        </div>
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
