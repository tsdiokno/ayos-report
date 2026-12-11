'use client';

import React, { useId, useState } from 'react';
import { MapPin, RefreshCw, Search, X } from 'lucide-react';
import type { AddressSearchSuggestion } from '@/lib/geo/addressSearch/addressSearchContract';
import type { AddressSearchDegradedReason, AddressSearchStatus } from '@/hooks/useAddressSearch';

interface AddressSearchBarProps {
  query: string;
  onQueryChange: (next: string) => void;
  suggestions: AddressSearchSuggestion[];
  status: AddressSearchStatus;
  degraded: AddressSearchDegradedReason | null;
  onSelect: (suggestion: AddressSearchSuggestion) => void;
  onClear: () => void;
}

/**
 * The correction drawer's street search: a plain ARIA combobox over the shared provider seam.
 *
 * Deliberately not a widget library: the suggestion list renders inline (never portalled) so the
 * surrounding sheet keeps its own scroll, there is no hover styling, and the field is never focused
 * on open — a mobile keyboard would cover the map the citizen just asked to see.
 */
export const AddressSearchBar: React.FC<AddressSearchBarProps> = ({
  query,
  onQueryChange,
  suggestions,
  status,
  degraded,
  onSelect,
  onClear,
}) => {
  const listboxId = useId();
  const [activeIndex, setActiveIndex] = useState(-1);

  const isOpen = status !== 'idle' && suggestions.length > 0;
  const activeOption = activeIndex >= 0 ? suggestions[activeIndex] : undefined;
  const activeDescendant = activeOption ? `${listboxId}-option-${activeIndex}` : undefined;
  const isDegraded =
    degraded === 'provider_unconfigured' ||
    degraded === 'provider_unavailable' ||
    status === 'unavailable';

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (!isOpen) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveIndex((prev) => (prev + 1) % suggestions.length);
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex((prev) => (prev <= 0 ? suggestions.length - 1 : prev - 1));
      return;
    }
    if (event.key === 'Enter') {
      if (!activeOption) return;
      event.preventDefault();
      onSelect(activeOption);
      setActiveIndex(-1);
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      onClear();
      setActiveIndex(-1);
    }
  };

  return (
    <div className="space-y-1.5">
      <div className="relative">
        <Search
          className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-400"
          aria-hidden="true"
        />
        <input
          type="text"
          role="combobox"
          aria-expanded={isOpen}
          aria-controls={listboxId}
          aria-autocomplete="list"
          aria-activedescendant={activeDescendant}
          aria-label="Search street, intersection, or landmark"
          placeholder="Search street, intersection, or landmark"
          value={query}
          enterKeyHint="search"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          onChange={(event) => {
            setActiveIndex(-1);
            onQueryChange(event.target.value);
          }}
          onKeyDown={handleKeyDown}
          className="h-11 w-full rounded-xl border border-stone-200 bg-stone-50 pl-9 pr-9 text-xs sm:text-sm font-medium text-stone-950 placeholder-stone-400 focus:border-yellow-400 focus:outline-none"
        />
        {status === 'searching' ? (
          <RefreshCw
            className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-stone-500"
            aria-hidden="true"
          />
        ) : query ? (
          // The clear affordance is a padding-sized `p-1.5` box around the 16 px icon with a flat
          // `active:bg-stone-200` pressed fill; no Button variant carries the stone-500 tone or that
          // fill, its icon sizes are fixed `p-0` boxes, and `link` skips the shape classes.
          // eslint-disable-next-line no-restricted-syntax -- clear affordance: text-stone-500 + active:bg-stone-200 + padding-sized box exist in no Button variant
          <button
            type="button"
            onClick={onClear}
            aria-label="Clear search"
            className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-stone-500 active:bg-stone-200"
          >
            <X className="h-4 w-4" />
          </button>
        ) : null}
      </div>

      {isOpen && (
        <ul
          id={listboxId}
          role="listbox"
          aria-label="Location suggestions"
          className="divide-y divide-stone-200 overflow-hidden rounded-xl border border-stone-200 bg-white"
        >
          {suggestions.map((suggestion, index) => (
            <li
              key={suggestion.id}
              id={`${listboxId}-option-${index}`}
              role="option"
              aria-selected={index === activeIndex}
            >
              {/* eslint-disable-next-line no-restricted-syntax -- role="option" row must stay a plain full-width button */}
              <button
                type="button"
                onClick={() => {
                  onSelect(suggestion);
                  setActiveIndex(-1);
                }}
                className={`flex w-full items-start gap-2 px-3 py-2 text-left active:bg-stone-100 ${
                  index === activeIndex ? 'bg-stone-100' : ''
                }`}
              >
                <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-stone-500" aria-hidden="true" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-bold text-stone-950">
                    {suggestion.label}
                  </span>
                  {suggestion.secondaryLabel && (
                    <span className="block truncate text-[11px] text-stone-500">
                      {suggestion.secondaryLabel}
                    </span>
                  )}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {isDegraded && (
        <p className="text-[11px] font-semibold text-amber-700 leading-snug">
          Street search is limited right now. Place the pin on the map instead.
        </p>
      )}
    </div>
  );
};