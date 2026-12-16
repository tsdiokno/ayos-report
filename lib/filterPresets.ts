import { z } from 'zod';
import { AGENCIES, CATEGORY_LABELS } from '@/lib/agencies';
import {
  getLoadedPsgcCatalog,
  provinceNameFromKey,
} from '@/lib/geo/psgcCatalog';
import { HANDLE_STATE_MAX_PRESETS } from '@/lib/constants';
import { STORAGE_KEY_FILTER_PRESETS_V1 } from '@/lib/storage/localCache';
import {
  isNamespacedKeyFor,
  readNamespacedItem,
  writeNamespacedItem,
} from '@/lib/storage/stateNamespace';

export const FILTER_PRESET_LABEL_MAX_LENGTH = 120;
const FILTER_PRESET_STORE_VERSION = 1;

export const filterPresetFiltersSchema = z.object({
  selectedRegion: z.string().max(120),
  /** Composite province key (`REGION_4A:Rizal`); `'all'` when the cascade is at region level. */
  selectedProvince: z.string().max(120).default('all'),
  selectedCity: z.string().max(120),
  selectedBarangay: z.string().max(120),
  selectedCategory: z.string().max(120),
  selectedAgency: z.string().max(120),
  statusFilter: z.enum(['all', 'active', 'resolved']),
  datePreset: z.enum(['all', 'week', 'month', 'custom']),
  customDateFrom: z.string().max(10),
  customDateTo: z.string().max(10),
  sortMode: z.enum(['most_upvotes', 'recent', 'critical', 'nearest']),
});

export type FilterPresetFilters = z.infer<typeof filterPresetFiltersSchema>;

export const filterPresetSchema = z.object({
  id: z.string().min(1).max(100),
  label: z.string().min(1).max(FILTER_PRESET_LABEL_MAX_LENGTH),
  createdAt: z.string().min(1),
  filters: filterPresetFiltersSchema,
});

export type FilterPreset = z.infer<typeof filterPresetSchema>;

const filterPresetStoreSchema = z.object({
  schemaVersion: z.literal(FILTER_PRESET_STORE_VERSION),
  presets: z.array(z.unknown()),
});

const FILTER_PRESET_KEYS = Object.keys(filterPresetFiltersSchema.shape) as Array<
  keyof FilterPresetFilters
>;

/** Custom dates only matter when the date preset is `custom`. */
function normalizeForCompare(filters: FilterPresetFilters): FilterPresetFilters {
  if (filters.datePreset === 'custom') return filters;
  return { ...filters, customDateFrom: '', customDateTo: '' };
}

export function areFilterPresetFiltersEqual(
  a: FilterPresetFilters,
  b: FilterPresetFilters
): boolean {
  const normalizedA = normalizeForCompare(a);
  const normalizedB = normalizeForCompare(b);
  return FILTER_PRESET_KEYS.every((key) => normalizedA[key] === normalizedB[key]);
}

export function findMatchingFilterPreset(
  presets: FilterPreset[],
  filters: FilterPresetFilters
): FilterPreset | undefined {
  return presets.find((preset) => areFilterPresetFiltersEqual(preset.filters, filters));
}

const STATUS_LABELS: Record<'active' | 'resolved', string> = {
  active: 'Active',
  resolved: 'Fixed',
};

const SORT_LABELS: Partial<Record<FilterPresetFilters['sortMode'], string>> = {
  most_upvotes: 'Top Voted',
  nearest: 'Nearest',
  critical: 'Dangerous',
};

function buildDateRangeLabel(filters: FilterPresetFilters): string | null {
  if (filters.datePreset === 'week') return 'This week';
  if (filters.datePreset === 'month') return 'This month';
  if (filters.datePreset === 'custom') {
    const { customDateFrom: from, customDateTo: to } = filters;
    if (from && to) return `${from} → ${to}`;
    if (from) return `From ${from}`;
    if (to) return `Until ${to}`;
  }
  return null;
}

/**
 * Builds a deterministic, human-readable label in chip order:
 * area, status, category, agency, date, sort.
 */
export function buildFilterPresetLabel(filters: FilterPresetFilters): string {
  const parts: string[] = [];

  if (filters.selectedBarangay !== 'all') {
    parts.push(`Brgy. ${filters.selectedBarangay}`);
  } else if (filters.selectedCity !== 'all') {
    const cityLabel =
      getLoadedPsgcCatalog()?.cityByCode[filters.selectedCity]?.name ?? filters.selectedCity;
    parts.push(cityLabel);
  } else if (filters.selectedProvince !== 'all') {
    parts.push(provinceNameFromKey(filters.selectedProvince));
  } else if (filters.selectedRegion !== 'all') {
    const regionLabel =
      getLoadedPsgcCatalog()?.regionById[filters.selectedRegion]?.name ?? filters.selectedRegion;
    parts.push(regionLabel);
  }

  if (filters.statusFilter !== 'all') {
    parts.push(STATUS_LABELS[filters.statusFilter]);
  }

  if (filters.selectedCategory !== 'all') {
    const categoryLabel = (CATEGORY_LABELS as Record<string, { label: string }>)[
      filters.selectedCategory
    ]?.label;
    parts.push(categoryLabel || filters.selectedCategory);
  }

  if (filters.selectedAgency !== 'all') {
    const agencyCode = (AGENCIES as Record<string, { code: string }>)[filters.selectedAgency]?.code;
    parts.push(agencyCode || filters.selectedAgency);
  }

  const dateLabel = buildDateRangeLabel(filters);
  if (dateLabel) parts.push(dateLabel);

  const sortLabel = SORT_LABELS[filters.sortMode];
  if (sortLabel) parts.push(sortLabel);

  return parts.length > 0 ? parts.join(' · ') : 'All reports';
}


// ---------- Local storage (client only) ----------

const EMPTY_PRESETS: FilterPreset[] = [];
const presetListeners = new Set<() => void>();
let cachedPresetsRaw: string | null | undefined = undefined;
let cachedPresets: FilterPreset[] = EMPTY_PRESETS;

function readPresetsRaw(): string | null {
  if (typeof window === 'undefined') return null;
  return readNamespacedItem(STORAGE_KEY_FILTER_PRESETS_V1);
}

/** Validates the envelope, then each preset on its own so one corrupt entry is dropped alone. */
function parsePresetsRaw(raw: string | null): FilterPreset[] {
  if (!raw) return EMPTY_PRESETS;
  try {
    const envelope = filterPresetStoreSchema.safeParse(JSON.parse(raw));
    if (!envelope.success) return EMPTY_PRESETS;
    return envelope.data.presets.flatMap((entry) => {
      const parsed = filterPresetSchema.safeParse(entry);
      return parsed.success ? [parsed.data] : [];
    });
  } catch {
    return EMPTY_PRESETS;
  }
}

function notifyPresetListeners(): void {
  presetListeners.forEach((listener) => listener());
}

export function subscribeFilterPresets(callback: () => void): () => void {
  presetListeners.add(callback);
  const handleStorageEvent = (event: StorageEvent) => {
    if (
      event.key === null ||
      event.key === STORAGE_KEY_FILTER_PRESETS_V1 ||
      isNamespacedKeyFor(event.key, STORAGE_KEY_FILTER_PRESETS_V1)
    ) {
      callback();
    }
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('storage', handleStorageEvent);
  }
  return () => {
    presetListeners.delete(callback);
    if (typeof window !== 'undefined') {
      window.removeEventListener('storage', handleStorageEvent);
    }
  };
}

/** Returns a referentially stable array until the stored raw string changes. */
export function getFilterPresetsSnapshot(): FilterPreset[] {
  const raw = readPresetsRaw();
  if (raw !== cachedPresetsRaw) {
    cachedPresetsRaw = raw;
    cachedPresets = parsePresetsRaw(raw);
  }
  return cachedPresets;
}

export function getFilterPresetsServerSnapshot(): FilterPreset[] {
  return EMPTY_PRESETS;
}

function writeFilterPresets(presets: FilterPreset[]): void {
  if (typeof window === 'undefined') return;
  try {
    writeNamespacedItem(
      STORAGE_KEY_FILTER_PRESETS_V1,
      JSON.stringify({
        schemaVersion: FILTER_PRESET_STORE_VERSION,
        presets: presets.slice(0, HANDLE_STATE_MAX_PRESETS),
      })
    );
  } catch (err) {
    console.error('Error saving filter presets to localStorage:', err);
  }
  notifyPresetListeners();
}

/**
 * Applies a snapshot merged from the server (handle restore) or a carried-over bucket.
 * Entries are validated individually so one corrupt preset cannot drop the rest.
 */
export function applyFilterPresetSnapshot(presets: unknown): FilterPreset[] {
  if (!Array.isArray(presets)) return getFilterPresetsSnapshot();
  const validated = presets.flatMap((entry) => {
    const parsed = filterPresetSchema.safeParse(entry);
    return parsed.success ? [parsed.data] : [];
  });
  const deduped = validated.filter(
    (preset, index) => validated.findIndex((candidate) => candidate.id === preset.id) === index
  );
  const capped = deduped.slice(0, HANDLE_STATE_MAX_PRESETS);
  writeFilterPresets(capped);
  return capped;
}

function createPresetId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `preset-${crypto.randomUUID()}`;
  }
  return `preset-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/** Saves a view. An identical filter set returns the existing preset instead of duplicating it. */
export function saveFilterPreset(filters: FilterPresetFilters, label: string): FilterPreset {
  const presets = getFilterPresetsSnapshot();
  const existing = findMatchingFilterPreset(presets, filters);
  if (existing) return existing;

  const trimmedLabel = label.trim().slice(0, FILTER_PRESET_LABEL_MAX_LENGTH);
  const preset: FilterPreset = {
    id: createPresetId(),
    label: trimmedLabel || buildFilterPresetLabel(filters),
    createdAt: new Date().toISOString(),
    filters,
  };
  writeFilterPresets([...presets, preset]);
  return preset;
}

export function removeFilterPreset(presetId: string): void {
  writeFilterPresets(getFilterPresetsSnapshot().filter((preset) => preset.id !== presetId));
}
