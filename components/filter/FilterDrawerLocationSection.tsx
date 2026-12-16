'use client';

import React from 'react';
import { MapPin } from 'lucide-react';
import { NormalizedGeoFilter } from '@/lib/types';
import type { JurisdictionOption } from '@/hooks/useJurisdictionOptions';
import { FieldLabel } from '../FieldLabel';
import { SelectField } from '../SelectField';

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
 * the cascade goes Region → City.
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
  const isCityDisabled =
    selectedRegion !== 'all' && hasProvinceTier && selectedProvince === 'all';

  const cityPlaceholder =
    selectedRegion === 'all'
      ? 'All Cities'
      : isCityDisabled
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
          <SelectField
            value={selectedRegion}
            onChange={(e) => onSelectRegion(e.target.value)}
          >
            <option value="all">All Regions</option>
            {regions.map((r) => (
              <option key={r.value} value={r.value}>
                {r.label}
              </option>
            ))}
          </SelectField>
        </div>

        {hasProvinceTier && (
          <div>
            <FieldLabel>Province</FieldLabel>
            <SelectField
              value={selectedProvince}
              onChange={(e) => onSelectProvince(e.target.value)}
            >
              <option value="all">
                {selectedRegionName ? `All Provinces in ${selectedRegionName}` : 'All Provinces'}
              </option>
              {provinces.map((p) => (
                <option key={p.value} value={p.value}>
                  {p.label}
                </option>
              ))}
            </SelectField>
          </div>
        )}

        <div>
          <FieldLabel>City / Municipality</FieldLabel>
          <SelectField
            value={selectedCity}
            onChange={(e) => onSelectCity(e.target.value)}
            disabled={isCityDisabled}
          >
            <option value="all">{cityPlaceholder}</option>
            {cities.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </SelectField>
        </div>

        <div>
          <FieldLabel>Barangay</FieldLabel>
          <SelectField
            value={selectedBarangay}
            onChange={(e) => onSelectBarangay(e.target.value)}
            disabled={selectedCity === 'all'}
          >
            <option value="all">
              {selectedCity === 'all'
                ? 'Select a city first'
                : isLoadingBarangays
                ? 'Loading barangays…'
                : 'All Barangays'}
            </option>
            {barangays.map((b) => (
              <option key={b.value} value={b.value}>
                {b.label}
              </option>
            ))}
          </SelectField>
        </div>
      </div>
    </div>
  );
};

