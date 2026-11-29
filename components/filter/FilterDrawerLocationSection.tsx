'use client';

import React from 'react';
import { MapPin } from 'lucide-react';
import { PH_REGIONS } from '@/lib/phLocations';
import { NEAR_ME_RADIUS_KM } from '@/lib/constants';
import { NormalizedGeoFilter } from '@/lib/types';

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
          <span className="text-[11px] text-stone-500">Replaces {NEAR_ME_RADIUS_KM} km Near Me</span>
        )}
      </div>

      <div className="grid grid-cols-1 gap-2.5">
        <div>
          <label className="block text-[11px] font-bold text-stone-700 mb-1">Region</label>
          <select
            value={selectedRegion}
            onChange={(e) => onSelectRegion(e.target.value)}
            className="w-full h-11 px-3 text-xs bg-stone-50 border border-stone-200 rounded-xl text-stone-950 focus:outline-none focus:border-yellow-400 transition-colors"
          >
            <option value="all">All Regions</option>
            {PH_REGIONS.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-[11px] font-bold text-stone-700 mb-1">
            City / Municipality
          </label>
          <select
            value={selectedCity}
            onChange={(e) => onSelectCity(e.target.value)}
            className="w-full h-11 px-3 text-xs bg-stone-50 border border-stone-200 rounded-xl text-stone-950 focus:outline-none focus:border-yellow-400 transition-colors"
          >
            <option value="all">
              {selectedRegion === 'all' ? 'All Cities' : `Cities in ${selectedRegionName}`}
            </option>
            {citiesForRegion.map((c) => (
              <option key={c.id} value={c.name}>
                {c.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-[11px] font-bold text-stone-700 mb-1">Barangay</label>
          <select
            value={selectedBarangay}
            onChange={(e) => onSelectBarangay(e.target.value)}
            disabled={selectedCity === 'all'}
            className="w-full h-11 px-3 text-xs bg-stone-50 border border-stone-200 rounded-xl text-stone-950 focus:outline-none focus:border-yellow-400 transition-colors disabled:opacity-40 disabled:bg-stone-100"
          >
            <option value="all">
              {selectedCity === 'all' ? 'Select a city first' : 'All Barangays'}
            </option>
            {barangaysForCity.map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </select>
        </div>
      </div>
    </div>
  );
};
