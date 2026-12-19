/**
 * Pure logic behind `components/SearchableSelect.tsx`. No JSX here.
 *
 * Matching is case- and diacritic-insensitive so `rizal` finds `Rizal` and `puno` still finds
 * `Puño`. `keywords` lets a row match text it does not display (an agency code, for example).
 * The `'all'` sentinel is not an option in this contract — the component pins it as its own
 * `allOption` prop, which is also why the threshold counts real options only.
 */
export interface SearchableSelectOption {
  value: string;
  label: string;
  /** Extra match text that is never rendered. */
  keywords?: string;
  /** Rendered but not selectable (a cascade parent excluded this option). */
  disabled?: boolean;
}

function normalizeMatchText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

/** Filters options by a typed query; an empty query returns the list unchanged. */
export function filterSelectOptions(
  options: SearchableSelectOption[],
  query: string
): SearchableSelectOption[] {
  const needle = normalizeMatchText(query);
  if (!needle) return options;
  return options.filter((option) => {
    const haystack = normalizeMatchText(
      option.keywords ? `${option.label} ${option.keywords}` : option.label
    );
    return haystack.includes(needle);
  });
}

/**
 * Next active row index for ArrowUp/ArrowDown, wrapping at both ends and skipping disabled
 * rows. `current < 0` means no row is active yet: moving forward lands on the first selectable
 * row, moving back on the last one. Returns `-1` when every row is disabled.
 */
export function moveActiveIndex(
  rows: readonly SearchableSelectOption[],
  current: number,
  delta: number
): number {
  const length = rows.length;
  if (length <= 0) return -1;
  const step = delta > 0 ? 1 : -1;
  let index = current < 0 ? (step > 0 ? 0 : length - 1) : (current + step + length) % length;
  for (let visited = 0; visited < length; visited++) {
    if (!rows[index]?.disabled) return index;
    index = (index + step + length) % length;
  }
  return -1;
}
