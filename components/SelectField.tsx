import React from 'react';

/**
 * The filter drawer's select control.
 *
 * `size="md"` is the 44 px control every drawer select renders: `h-11`, the unlayered
 * `.filter-control-text` size, and the shared `yellow-400` focus ring. The option list is
 * not owned here — Region / City / Barangay / Category / Agency each map their own data.
 *
 * `disabled` is a prop rather than a second class string because the drawer has exactly
 * one conditional select (Barangay, gated on a chosen city): the attribute and its tone
 * move together, so a control can never look disabled while accepting input.
 *
 * `size` and native `size` collide (`HTMLSelectElement.size` is the visible option count),
 * so the native attribute is omitted; no call site passes it. `md` is the drawer control;
 * `sm` is the compact `UploadModal` control (h-9, `font-medium`, `rounded-lg`).
 * `selectFieldClassName` is exported so `SearchableSelect` renders its combobox trigger
 * from the same string — the drawer's pinned class contract has one home. There is
 * deliberately no `className`, `label` or `error` slot — the drawer's labels are
 * `FieldLabel` siblings and no drawer control has an id yet.
 */
const SIZE_CLASS = {
  md: 'w-full h-11 px-3 filter-control-text bg-stone-50 border border-stone-200 rounded-xl text-stone-950 focus:outline-none focus:border-yellow-400 transition-colors',
  sm: 'w-full h-9 px-2 text-xs bg-stone-50 border border-stone-200 rounded-lg text-stone-950 font-medium focus:outline-none focus:border-yellow-400 transition-colors',
} as const;

const DISABLED_CLASS = 'disabled:opacity-40 disabled:bg-stone-100';

export type SelectFieldSize = keyof typeof SIZE_CLASS;

/** The select control's class string, shared by the native select and the searchable trigger. */
export function selectFieldClassName(size: SelectFieldSize = 'md', disabled = false): string {
  return disabled ? `${SIZE_CLASS[size]} ${DISABLED_CLASS}` : SIZE_CLASS[size];
}

interface SelectFieldProps extends Omit<React.SelectHTMLAttributes<HTMLSelectElement>, 'size'> {
  size?: SelectFieldSize;
  children: React.ReactNode;
}

export const SelectField: React.FC<SelectFieldProps> = ({
  size = 'md',
  disabled,
  children,
  ...rest
}) => {
  return (
    <select
      {...rest}
      disabled={disabled}
      className={selectFieldClassName(size, disabled)}
    >
      {children}
    </select>
  );
};
