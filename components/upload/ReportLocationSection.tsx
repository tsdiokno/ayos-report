'use client';

import React from 'react';
import { Check } from 'lucide-react';
import type { AddressSearchSuggestion } from '@/lib/geo/addressSearch/addressSearchContract';
import type { ReportLocationView } from '@/lib/reportLocationDisclosure';
import { useAddressSearch } from '@/hooks/useAddressSearch';
import { AddressSearchBar } from '../map/AddressSearchBar';
import { LocationMapPicker } from '../LocationMapPicker';
import { LocationSummaryCard } from './LocationSummaryCard';
import { Button } from '../Button';

interface ReportLocationSectionProps {
  location: ReportLocationView;
}

/**
 * The report form's location disclosure: a pre-filled summary card, or the correction drawer.
 *
 * Which one is decided once, in `lib/reportLocationDisclosure.ts`. This component only renders that
 * decision, so the modal body stays free of location branching and `MarkFixedModal` /
 * `DropPinFilterModal` keep the bare `LocationMapPicker` they already use.
 *
 * The street search lives inside the drawer because it is a correction tool, not an acquisition one:
 * a hit supplies a target only, and the picker re-settles the address through PSGC + one reverse
 * geocode, so street and barangay always come from the same authoritative pipeline.
 *
 * `Confirm` is the only way back to the card, and the only way a pin becomes a committed location.
 * A search hit moves the pin and nothing else: the map, the street search and the address readout
 * stay on screen so the citizen can keep adjusting, which is why `lib/reportLocationDisclosure.ts`
 * decides on commitment rather than on the pin's provenance. In `manual_pin` mode there is no
 * `Cancel` (there is nothing to return to) and `Confirm` stays disabled until a Philippine pin
 * exists, which is the same pair of facts the submit gate reads.
 */
export const ReportLocationSection: React.FC<ReportLocationSectionProps> = ({ location }) => {
  const isDrawer = location.mode === 'drawer';
  const search = useAddressSearch({ bias: location.coordinates, enabled: isDrawer });

  if (location.mode === 'hidden') return null;

  if (location.mode === 'card') {
    return (
      <LocationSummaryCard
        primaryLine={location.primaryLine}
        secondaryLine={location.secondaryLine}
        provenanceLabel={location.provenanceLabel}
        accuracyMeters={location.accuracyMeters}
        coordinates={location.coordinates}
        isPinInPh={location.isPinInPh}
        isResolvingAddress={location.isResolvingAddress}
        onChange={location.beginEdit}
      />
    );
  }

  const canConfirm = location.isPinInPh && location.hasUserPinned;

  const handleSelectSuggestion = (suggestion: AddressSearchSuggestion) => {
    location.onSearchPick(suggestion);
    search.clear();
  };

  return (
    <div className="space-y-2">
      <AddressSearchBar
        query={search.query}
        onQueryChange={search.setQuery}
        suggestions={search.suggestions}
        status={search.status}
        degraded={search.degraded}
        onSelect={handleSelectSuggestion}
        onClear={search.clear}
      />

      <LocationMapPicker
        initialCoordinates={location.coordinates}
        initialAddress={location.initialAddress}
        originalPhotoCoordinates={location.originalPhotoCoordinates}
        onLocationChange={location.onLocationChange}
        requiresExplicitPin={location.requiresExplicitPin}
        hasUserPinned={location.hasUserPinned}
        searchTarget={location.searchTarget}
      />

      <div className="flex items-center gap-2.5">
        {location.canCancel && (
          <Button
            variant="default"
            size="sm"
            onClick={location.cancelEdit}
            className="h-10 px-4 text-stone-800"
          >
            Cancel
          </Button>
        )}
        <Button
          variant="default"
          size="sm"
          onClick={location.confirmEdit}
          disabled={!canConfirm}
          className="flex-1 h-10 px-4 font-black"
        >
          <Check className="w-4 h-4 stroke-[3]" />
          <span>Confirm Location</span>
        </Button>
      </div>

      {!canConfirm && (
        <p className="text-[11px] font-semibold text-stone-600 leading-snug">
          Move the map into the Philippines and place the pin on the issue, then confirm.
        </p>
      )}
    </div>
  );
};