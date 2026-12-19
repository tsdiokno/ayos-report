'use client';

import React from 'react';
import { MapPin } from 'lucide-react';
import { NormalizedGeoFilter } from '@/lib/types';
import type { JurisdictionOption } from '@/hooks/useJurisdictionOptions';
import { FieldLabel } from '../FieldLabel';
import { SearchableSelect } from '../SearchableSelect';

interface FilterDrawerLocationSectionProps {
  geoFilter: NormalizedGeoFilter | null;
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
}

/**
 * Region → Province → City/Municipality → Barangay cascade over the PSGC catalog
 * (`lib/geo/psgcCatalog.ts`) — the same units a pin resolves to. NCR (and any one-province
 * region) has no province tier (`hasProvinceTier`), so the Province select is not rendered and
 * the cascade goes Region → City. Each tier is disabled until its parent is chosen, so a child
 * select can never open with an empty option list.
 */
export const FilterDrawerLocationSection: React.FC<FilterDrawerLocationSectionProps> = ({
  geoFilter,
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
}) => {
  const isProvincePending = hasProvinceTier && selectedProvince === 'all';
  const isCityDisabled = selectedRegion === 'all' || isProvincePending;

  const cityPlaceholder =
    selectedRegion === 'all'
      ? 'Select a region first'
      : isProvincePending
      ? 'Select a province first'
      : hasProvinceTier
      ? selectedProvinceName
        ? `Cities in ${selectedProvinceName}`
        : 'All Cities'
      : selectedRegionName
      ? `Cities in ${selectedRegionName}`
      : 'All Cities';

  const areaHeading = hasProvinceTier
    ? 'Area (Region → Province → City → Barangay)'
    : 'Area (Region → City → Barangay)';

  return (
    <div className="space-y-2.5 pt-1 border-t border-stone-200">
      <div className="flex items-center justify-between gap-2 pt-2">
        <span className="text-xs font-bold text-stone-900 flex items-center gap-1.5">
          <MapPin className="w-3.5 h-3.5 text-stone-500" />
          <span>{areaHeading}</span>
        </span>
        {geoFilter && (
          <span className="text-[11px] text-stone-500">Replaces Near Me</span>
        )}
      </div>

      <div className="grid grid-cols-1 gap-2.5">
        <div>
          <FieldLabel>Region</FieldLabel>
          <SearchableSelect
            ariaLabel="Region"
            options={regions}
            allOption={{ value: 'all', label: 'All Regions' }}
            value={selectedRegion}
            onChange={onSelectRegion}
          />
        </div>

        {hasProvinceTier && (
          <div>
            <FieldLabel>Province</FieldLabel>
            <SearchableSelect
              ariaLabel="Province"
              options={provinces}
              allOption={{
                value: 'all',
                label: selectedRegionName ? `All Provinces in ${selectedRegionName}` : 'All Provinces',
              }}
              value={selectedProvince}
              onChange={onSelectProvince}
            />
          </div>
        )}

        <div>
          <FieldLabel>City / Municipality</FieldLabel>
          <SearchableSelect
            ariaLabel="City / Municipality"
            options={cities}
            allOption={{ value: 'all', label: cityPlaceholder }}
            value={selectedCity}
            onChange={onSelectCity}
            disabled={isCityDisabled}
            likelySearchable
          />
        </div>

        <div>
          <FieldLabel>Barangay</FieldLabel>
          <SearchableSelect
            ariaLabel="Barangay"
            options={barangays}
            allOption={{
              value: 'all',
              label:
                selectedCity === 'all'
                  ? 'Select a city first'
                  : isLoadingBarangays
                  ? 'Loading barangays…'
                  : 'All Barangays',
            }}
            value={selectedBarangay}
            onChange={onSelectBarangay}
            disabled={selectedCity === 'all'}
            likelySearchable
          />
        </div>
      </div>
    </div>
  );
};

