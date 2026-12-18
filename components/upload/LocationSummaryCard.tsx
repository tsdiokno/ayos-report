'use client';

import React from 'react';
import { formatCoordPair } from '@/lib/phBounds';
import { formatAccuracyLabel } from '@/lib/reportLocationDisclosure';
import { Button } from '../Button';

interface LocationSummaryCardProps {
  primaryLine: string;
  secondaryLine: string;
  provenanceLabel: string;
  accuracyMeters: number | null;
  coordinates: { lat: number; lng: number };
  isPinInPh: boolean;
  /** The acquired fix is still being reverse-geocoded; the card says so instead of "no street". */
  isResolvingAddress: boolean;
  onChange: () => void;
}

/**
 * The closed state of the location disclosure: what was acquired, and one way to change it.
 *
 * Presentational only. It never mounts a map (a second tile layer per form open would cost more
 * than the text it replaces) and it never claims more than the acquisition supports: the accuracy
 * chip appears only when the device fix reported one, and an unresolved street falls back to the
 * barangay or city line rather than an invented road name.
 */
export const LocationSummaryCard: React.FC<LocationSummaryCardProps> = ({
  primaryLine,
  secondaryLine,
  provenanceLabel,
  accuracyMeters,
  coordinates,
  isPinInPh,
  isResolvingAddress,
  onChange,
}) => {
  const accuracyLabel = formatAccuracyLabel(accuracyMeters);
  const detailParts = [
    provenanceLabel,
    accuracyLabel,
    formatCoordPair(coordinates.lat, coordinates.lng),
  ].filter((part): part is string => Boolean(part));

  return (
    <div
      className={`rounded-modal-card squircle border p-3 shadow-2xs ${
        isPinInPh ? 'border-stone-200 bg-stone-100' : 'border-danger bg-danger-50/50'
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <span className="text-[10px] font-bold uppercase tracking-wider text-stone-500">
            Location
          </span>

          <p
            className={`text-xs font-bold leading-snug mt-0.5 ${
              isPinInPh ? 'text-stone-950' : 'text-danger-700'
            }`}
          >
            {isResolvingAddress
              ? 'Finding the address…'
              : primaryLine || 'No street resolved yet'}
          </p>

          {secondaryLine && (
            <p className="text-[11px] font-semibold text-stone-600 leading-snug mt-0.5 truncate">
              {secondaryLine}
            </p>
          )}

          <p className="text-[10px] font-mono font-medium text-stone-500 tabular-nums leading-snug mt-0.5 truncate">
            {detailParts.join(' \u00b7 ')}
          </p>
        </div>

        <Button
          variant="link"
          size="inline"
          onClick={onChange}
          className="text-[11px] text-stone-500 underline font-medium shrink-0"
        >
          Change
        </Button>
      </div>
    </div>
  );
};