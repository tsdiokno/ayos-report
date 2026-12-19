'use client';

import React from 'react';
import {
  AlertTriangle,
  ArrowUp,
  Bookmark,
  Building2,
  Calendar,
  CheckCircle2,
  Clock,
  MapPin,
  Navigation,
  Search,
  SlidersHorizontal,
  Tag,
  Trash2,
  X,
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
import { FilterChip } from './FilterChip';
import { FilterDrawerLocationSection } from './FilterDrawerLocationSection';
import { Button } from '../Button';
import { FieldLabel } from '../FieldLabel';
import { SearchableSelect } from '../SearchableSelect';

interface FilterDrawerModalProps {
  isOpen: boolean;
  onClose: () => void;
  geoFilter: NormalizedGeoFilter | null;
  onOpenPinModal: () => void;
  onClearGeoFilter: () => void;
  searchQuery: string;
  setSearchQuery: (query: string) => void;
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
  selectedCityLabel: string | null;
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
  /** The current filter set can be saved as a new view (active filters, no matching preset). */
  canSaveCurrentView: boolean;
  onRequestSavePreset: () => void;
  /** A saved view matches the current filter set and can be deleted. */
  canDeleteCurrentView: boolean;
  onRequestDeletePreset: () => void;
}

export const FilterDrawerModal: React.FC<FilterDrawerModalProps> = ({
  isOpen,
  onClose,
  geoFilter,
  onOpenPinModal,
  onClearGeoFilter,
  searchQuery,
  setSearchQuery,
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
  selectedCityLabel,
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
  canSaveCurrentView,
  onRequestSavePreset,
  canDeleteCurrentView,
  onRequestDeletePreset,
}) => {
  const categoryOptions = Object.entries(CATEGORY_LABELS).map(([catKey, val]) => ({
    value: catKey,
    label: val.label,
    keywords: val.description,
  }));
  // Cascade: the agency select stays disabled until an issue category is chosen, and a chosen
  // category disables every agency the routing engine cannot assign to it
  // (`concernedAgencies`), so a contradictory category + agency pair cannot be picked here.
  const isAgencyDisabled = selectedCategory === 'all';
  const concernedAgencies = getConcernedAgencies(selectedCategory);
  const agencyOptions = Object.entries(AGENCIES).map(([agencyKey, ag]) => ({
    value: agencyKey,
    label: `${ag.code} · ${ag.shortName}`,
    keywords: ag.code,
    disabled:
      concernedAgencies !== null && !concernedAgencies.includes(agencyKey as AgencyId),
  }));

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
          {/* Search Input */}
          <div className="relative">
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
                onClick={() => setSearchQuery('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 text-stone-400"
                aria-label="Clear search"
              >
                <X className="w-4 h-4" />
              </Button>
            )}
          </div>

          {/* Active Proximity Banner (GPS or Manual OSM Pin resolved identically into { lat, lng, radiusKm }) */}
          {geoFilter && (
            <div className="flex items-center justify-between gap-2 px-3 py-2 bg-stone-100 border border-stone-200 rounded-xl squircle filter-control-text">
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
                  label={selectedProvinceName || selectedProvince}
                  onRemove={() => onSelectProvince('all')}
                  removeAriaLabel={`Remove province filter ${
                    selectedProvinceName || selectedProvince
                  }`}
                />
              )}

              {selectedCity !== 'all' && (
                <FilterChip
                  label={selectedCityLabel || selectedCity}
                  onRemove={() => onSelectCity('all')}
                  removeAriaLabel={`Remove city filter ${selectedCityLabel || selectedCity}`}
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
                allOption={{
                  value: 'all',
                  label: isAgencyDisabled
                    ? 'Select a category first'
                    : 'All Government Agencies',
                }}
                value={selectedAgency}
                onChange={setSelectedAgency}
                disabled={isAgencyDisabled}
              />
            </div>
          </div>

          {/* Saved Views — the current filter set can be saved as a view, or a matching saved
              view can be deleted. Rendered inside the body so both actions live with the filters
              they act on, not in the omnibar toolbar. */}
          {(canSaveCurrentView || canDeleteCurrentView) && (
            <div className="space-y-2.5 pt-1 border-t border-stone-200">
              <div className="pt-2">
                <FieldLabel tone="group">Saved Views</FieldLabel>
                <div className="flex items-center gap-2 pt-1.5">
                  {canSaveCurrentView && (
                    <Button
                      variant="default"
                      size="md"
                      onClick={onRequestSavePreset}
                      className="flex-1 px-3.5 filter-control-text whitespace-nowrap"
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
                      onClick={onRequestDeletePreset}
                      className="flex-1 px-3.5 filter-control-text whitespace-nowrap text-red-700"
                      aria-label="Delete this saved view"
                    >
                      <Trash2 className="w-3.5 h-3.5 shrink-0" />
                      <span>Delete View</span>
                    </Button>
                  )}
                </div>
              </div>
            </div>
          )}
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
