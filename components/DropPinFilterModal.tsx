'use client';

import React, { useState, useCallback } from 'react';
import { MapPin } from 'lucide-react';
import { LocationMapPicker } from './LocationMapPicker';
import { PH_DEFAULT_CENTER, isWithinPhilippines } from '@/lib/phBounds';
import { NEAR_ME_RADIUS_KM } from '@/lib/constants';
import { GeocodedAddress } from '@/lib/photoMetadata';
import { NormalizedGeoFilter } from '@/lib/types';
import { ModalShell } from './ModalShell';
import { ModalHeader } from './ModalPrimitives';
import { Button } from './Button';

interface DropPinFilterModalProps {
  isOpen: boolean;
  initialCoordinates?: { lat: number; lng: number } | null;
  radiusKm?: number;
  onConfirm: (geo: NormalizedGeoFilter) => void;
  onClose: () => void;
}

export const DropPinFilterModal: React.FC<DropPinFilterModalProps> = ({
  isOpen,
  initialCoordinates,
  radiusKm = NEAR_ME_RADIUS_KM,
  onConfirm,
  onClose,
}) => {
  const safeStart =
    initialCoordinates && isWithinPhilippines(initialCoordinates.lat, initialCoordinates.lng)
      ? initialCoordinates
      : PH_DEFAULT_CENTER;

  const [draftLocation, setDraftLocation] = useState<{
    lat: number;
    lng: number;
    label?: string;
    isValidPh: boolean;
  }>({
    lat: safeStart.lat,
    lng: safeStart.lng,
    isValidPh: true,
  });

  const handleLocationChange = useCallback(
    (address: GeocodedAddress & { lat: number; lng: number }) => {
      const inPh =
        isWithinPhilippines(address.lat, address.lng) && address.isInPhilippines !== false;
      const shortLabel = [address.barangay ? `Brgy. ${address.barangay}` : null, address.city]
        .filter(Boolean)
        .join(', ');
      setDraftLocation({
        lat: address.lat,
        lng: address.lng,
        label: shortLabel || address.formattedAddress,
        isValidPh: inPh,
      });
    },
    []
  );

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onClose}
      ariaLabelledBy="drop-pin-filter-title"
    >
        <ModalHeader onClose={onClose} closeAriaLabel="Close map picker">
          <div className="flex items-center gap-2">
            <MapPin className="w-4 h-4 text-yellow-600" />
            <h2 id="drop-pin-filter-title" className="text-base font-bold text-stone-950">
              Drop a Pin ({radiusKm} km radius)
            </h2>
          </div>
        </ModalHeader>

        <div className="p-4 sm:p-5 overflow-y-auto flex-1 space-y-3 bg-stone-100/60">
          <p className="text-xs text-stone-600 leading-relaxed">
            Tap anywhere on the map or drag the pin to browse reported issues within {radiusKm} km of that neighborhood.
          </p>

          <LocationMapPicker
            initialCoordinates={safeStart}
            onLocationChange={handleLocationChange}
          />
        </div>

        <div className="px-5 py-3.5 bg-stone-50 border-t border-stone-200 flex items-center justify-end gap-2.5 shrink-0">
          <Button
            variant="default"
            size="md"
            onClick={onClose}
            className="text-xs text-stone-800 whitespace-nowrap"
          >
            Cancel
          </Button>
          <Button
            variant="default"
            size="md"
            disabled={!draftLocation.isValidPh}
            onClick={() => {
              onConfirm({
                lat: draftLocation.lat,
                lng: draftLocation.lng,
                radiusKm,
                source: 'pin',
                label: draftLocation.label,
              });
            }}
            className="text-xs whitespace-nowrap"
          >
            Show reports within {radiusKm} km
          </Button>
        </div>
    </ModalShell>
  );
};
