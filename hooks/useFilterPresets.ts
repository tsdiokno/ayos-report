'use client';

import { useCallback, useSyncExternalStore } from 'react';
import {
  findMatchingFilterPreset,
  getFilterPresetsServerSnapshot,
  getFilterPresetsSnapshot,
  removeFilterPreset,
  saveFilterPreset,
  subscribeFilterPresets,
  type FilterPreset,
  type FilterPresetFilters,
} from '@/lib/filterPresets';

export function useFilterPresets() {
  const presets = useSyncExternalStore(
    subscribeFilterPresets,
    getFilterPresetsSnapshot,
    getFilterPresetsServerSnapshot
  );

  const savePreset = useCallback(
    (filters: FilterPresetFilters, label: string): FilterPreset => saveFilterPreset(filters, label),
    []
  );

  const removePreset = useCallback((presetId: string) => removeFilterPreset(presetId), []);

  const findPresetForFilters = useCallback(
    (filters: FilterPresetFilters) => findMatchingFilterPreset(presets, filters),
    [presets]
  );

  return { presets, savePreset, removePreset, findPresetForFilters };
}
