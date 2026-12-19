'use client';

import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Search } from 'lucide-react';
import { SEARCHABLE_SELECT_THRESHOLD } from '@/lib/constants';
import {
  filterSelectOptions,
  moveActiveIndex,
  type SearchableSelectOption,
} from '@/lib/searchableSelect';
import { cn } from '@/lib/utils';
import { SelectField, selectFieldClassName, type SelectFieldSize } from './SelectField';

interface SearchableSelectAllOption {
  value: string;
  label: string;
}

interface SearchableSelectProps {
  /** Real options only — the threshold is checked against this list's length. */
  options: SearchableSelectOption[];
  /** The `'all'` sentinel: pinned as the first row, never filtered, never counted. */
  allOption?: SearchableSelectAllOption;
  value: string;
  onChange: (value: string) => void;
  /** FieldLabel renders an unassociated sibling, so the control names itself. */
  ariaLabel: string;
  size?: SelectFieldSize;
  /** A dynamically loaded list whose dataset routinely exceeds the threshold. */
  likelySearchable?: boolean;
  disabled?: boolean;
  searchPlaceholder?: string;
  emptyLabel?: string;
}

/**
 * The one select control for option lists that reach `SEARCHABLE_SELECT_THRESHOLD` entries.
 *
 * Below the threshold (and not declared `likelySearchable`) it renders the native
 * `<SelectField>` unchanged, so short lists keep the OS picker and the existing DOM. At or
 * above it — or for a cascade step whose list is known to exceed it once a parent is chosen,
 * like cities per province and barangays per city — it renders a plain ARIA combobox styled
 * from the same class string (`selectFieldClassName`).
 *
 * The listbox is inline, never portalled and never absolutely positioned over the sheet: the
 * drawer keeps its own scroll and the bottom sheet's dvh sizing and safe-area padding are
 * untouched (`AddressSearchBar` is the precedent). No hover styling — the active row and the
 * pressed row use the same `bg-stone-100` fill a tap leaves behind.
 *
 * Typing only filters; `onChange` fires on a commit (click or Enter) and the input blurs
 * afterwards so a closed control can never be edited as if it were a text field. Escape closes
 * the list without closing the sheet (the keydown is stopped before `ModalShell`'s window
 * listener) and a second Escape behaves normally. On open the query resets, so the list always
 * starts complete.
 */
export const SearchableSelect: React.FC<SearchableSelectProps> = ({
  options,
  allOption,
  value,
  onChange,
  ariaLabel,
  size = 'md',
  likelySearchable = false,
  disabled = false,
  searchPlaceholder = 'Search…',
  emptyLabel = 'No matches',
}) => {
  const isSearchable = options.length >= SEARCHABLE_SELECT_THRESHOLD || likelySearchable;

  const listboxId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(-1);

  const filtered = useMemo(() => filterSelectOptions(options, query), [options, query]);
  const rows = useMemo<SearchableSelectOption[]>(
    () => (allOption ? [allOption, ...filtered] : filtered),
    [allOption, filtered]
  );

  const selectedLabel = useMemo(() => {
    if (allOption && allOption.value === value) return allOption.label;
    const match = options.find((option) => option.value === value);
    return match ? match.label : value;
  }, [allOption, options, value]);

  useEffect(() => {
    if (!isOpen || activeIndex < 0) return;
    const el = document.getElementById(`${listboxId}-option-${activeIndex}`);
    el?.scrollIntoView({ block: 'nearest' });
  }, [isOpen, activeIndex, listboxId]);

  if (!isSearchable) {
    return (
      <SelectField
        size={size}
        value={value}
        disabled={disabled}
        aria-label={ariaLabel}
        onChange={(event) => onChange(event.target.value)}
      >
        {allOption && <option value={allOption.value}>{allOption.label}</option>}
        {options.map((option) => (
          <option key={option.value} value={option.value} disabled={option.disabled}>
            {option.label}
          </option>
        ))}
      </SelectField>
    );
  }

  const open = () => {
    if (disabled) return;
    setQuery('');
    setActiveIndex(-1);
    setIsOpen(true);
  };

  const close = () => {
    setIsOpen(false);
    setQuery('');
    setActiveIndex(-1);
  };

  const commit = (nextValue: string) => {
    onChange(nextValue);
    close();
    // Leaving focus on the input would turn the label into editable text.
    inputRef.current?.blur();
  };

  const hasQuery = query.trim() !== '';
  // A typed query starts navigation on the first match, never on the pinned sentinel.
  const firstNavIndex = hasQuery && filtered.length > 0 && allOption ? 1 : 0;

  /** First selectable row at or after `from`, stepping in `direction`; `-1` when none exists. */
  const firstSelectableIndex = (from: number, direction: 1 | -1): number => {
    for (let i = from; i >= 0 && i < rows.length; i += direction) {
      if (!rows[i]?.disabled) return i;
    }
    return -1;
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (!isOpen) {
        open();
        return;
      }
      if (!rows.length) return;
      setActiveIndex((prev) =>
        prev < 0 ? firstSelectableIndex(firstNavIndex, 1) : moveActiveIndex(rows, prev, 1)
      );
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (!isOpen) {
        open();
        if (rows.length) setActiveIndex(firstSelectableIndex(rows.length - 1, -1));
        return;
      }
      if (!rows.length) return;
      setActiveIndex((prev) =>
        prev < 0
          ? firstSelectableIndex(rows.length - 1, -1)
          : moveActiveIndex(rows, prev, -1)
      );
      return;
    }
    if (isOpen && event.key === 'Home') {
      event.preventDefault();
      if (rows.length) setActiveIndex(firstSelectableIndex(0, 1));
      return;
    }
    if (isOpen && event.key === 'End') {
      event.preventDefault();
      if (rows.length) setActiveIndex(firstSelectableIndex(rows.length - 1, -1));
      return;
    }
    if (event.key === 'Enter') {
      if (!isOpen) return;
      const row =
        activeIndex >= 0
          ? rows[activeIndex]
          : hasQuery && filtered.length === 1
          ? filtered[0]
          : undefined;
      if (!row || row.disabled) return;
      event.preventDefault();
      commit(row.value);
      return;
    }
    if (event.key === 'Escape') {
      // Only the open list consumes Escape; a closed control lets the key reach ModalShell.
      if (!isOpen) return;
      event.preventDefault();
      event.stopPropagation();
      close();
      inputRef.current?.blur();
      return;
    }
    if (isOpen && event.key === 'Tab') close();
  };

  const activeDescendant =
    isOpen && activeIndex >= 0 && rows[activeIndex]
      ? `${listboxId}-option-${activeIndex}`
      : undefined;

  const showEmpty = filtered.length === 0 && query.trim() !== '';

  return (
    <div
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) close();
      }}
    >
      <div className="relative">
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-label={ariaLabel}
          aria-expanded={isOpen}
          aria-controls={listboxId}
          aria-haspopup="listbox"
          aria-autocomplete="list"
          aria-activedescendant={activeDescendant}
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="search"
          disabled={disabled}
          placeholder={isOpen ? searchPlaceholder : undefined}
          value={isOpen ? query : selectedLabel}
          onChange={(event) => {
            setActiveIndex(-1);
            setQuery(event.target.value);
          }}
          onFocus={open}
          onClick={() => {
            if (!isOpen) open();
          }}
          onKeyDown={handleKeyDown}
          className={cn(
            selectFieldClassName(size, disabled),
            size === 'md' ? 'pr-9' : 'pr-7'
          )}
        />
        <ChevronDown
          aria-hidden="true"
          className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-500"
        />
      </div>

      {isOpen && (
        <ul
          id={listboxId}
          role="listbox"
          aria-label={ariaLabel}
          // Keeps focus on the input so a row tap is a click, not a blur-then-click race.
          onMouseDown={(event) => event.preventDefault()}
          className="mt-1 max-h-64 overflow-y-auto rounded-xl border border-stone-200 bg-white py-1"
        >
          {rows.map((row, index) => {
            const isSelected = row.value === value;
            return (
              <li
                key={row.value}
                id={`${listboxId}-option-${index}`}
                role="option"
                aria-selected={isSelected}
                aria-disabled={row.disabled || undefined}
              >
                {/* eslint-disable-next-line no-restricted-syntax -- role="option" row must stay a plain full-width button */}
                <button
                  type="button"
                  disabled={row.disabled}
                  onClick={() => commit(row.value)}
                  className={`flex w-full items-center gap-2 px-3 py-2 text-left filter-control-text active:bg-stone-100 disabled:opacity-40 disabled:cursor-not-allowed ${
                    index === activeIndex ? 'bg-stone-100' : ''
                  } ${isSelected ? 'font-bold text-stone-950' : 'font-medium text-stone-800'}`}
                >
                  <span className="min-w-0 flex-1 truncate">{row.label}</span>
                  {isSelected && (
                    <Check className="h-3.5 w-3.5 shrink-0 text-stone-700" aria-hidden="true" />
                  )}
                </button>
              </li>
            );
          })}
          {showEmpty && (
            <li className="flex items-center gap-2 px-3 py-2 text-[11px] font-medium text-stone-500">
              <Search className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {emptyLabel}
            </li>
          )}
        </ul>
      )}
    </div>
  );
};
