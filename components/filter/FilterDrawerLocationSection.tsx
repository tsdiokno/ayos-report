'use client';

import React from 'react';
import { MapPin } from 'lucide-react';
import { PH_REGIONS } from '@/lib/phLocations';
import { NormalizedGeoFilter } from '@/lib/types';
import { FieldLabel } from '../FieldLabel';
import { SelectField } from '../SelectField';

interface FilterDrawerLocationSectionProps {
  geoFilter: NormalizedGeoFilter | null;
  selectedRegion: string;
  selectedRegionName: string | null;
  onSelectRegion: (region: string) => void;
  selectedCity: string;
  citiesForRegion: { id: string; name: string }[];
  onSelectCity: (city: string) => void;
  selectedBarangay: string;
  barangaysForCity: string[];
  onSelectBarangay: (barangay: string) => void;
}

export const FilterDrawerLocationSection: React.FC<FilterDrawerLocationSectionProps> = ({
  geoFilter,
  selectedRegion,
  selectedRegionName,
  onSelectRegion,
  selectedCity,
  citiesForRegion,
  onSelectCity,
  selectedBarangay,
  barangaysForCity,
  onSelectBarangay,
}) => {
  return (
    <div className="space-y-2.5 pt-1 border-t border-stone-200">
      <div className="flex items-center justify-between gap-2 pt-2">
        <span className="text-xs font-bold text-stone-900 flex items-center gap-1.5">
          <MapPin className="w-3.5 h-3.5 text-stone-500" />
          <span>Area (Region → City → Barangay)</span>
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
            {PH_REGIONS.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </SelectField>
        </div>

        <div>
          <FieldLabel>City / Municipality</FieldLabel>
          <SelectField
            value={selectedCity}
            onChange={(e) => onSelectCity(e.target.value)}
          >
            <option value="all">
              {selectedRegion === 'all' ? 'All Cities' : `Cities in ${selectedRegionName}`}
            </option>
            {citiesForRegion.map((c) => (
              <option key={c.id} value={c.name}>
                {c.name}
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
              {selectedCity === 'all' ? 'Select a city first' : 'All Barangays'}
            </option>
            {barangaysForCity.map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </SelectField>
        </div>
      </div>
    </div>
  );
};
