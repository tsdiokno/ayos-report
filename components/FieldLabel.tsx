import React from 'react';

/**
 * The filter drawer's two label ranks.
 *
 * `field` is the 11 px `stone-700` label that sits directly above one control (Region,
 * City / Municipality, Barangay, Issue Category, Concerned Agency); `group` is the 12 px
 * `stone-900` heading that names a group of controls (Status, Sort Order, Date Range).
 * They are one role at two ranks, so each tone owns its whole class string: the size,
 * weight, tone and spacing move together and cannot drift between call sites.
 *
 * There is deliberately no `className`, `hint` or `htmlFor`. No drawer control has an id
 * today, so every one of these labels is an unassociated `<label>` sibling — wiring
 * `htmlFor` is a separate accessibility fix, not a styling one. The `(Optional)` /
 * `(1 max, WebP)` hint spans in the form modals are their own unextracted decision: they
 * ship two hint tones (`stone-500 font-semibold` and `stone-400 font-normal`), so folding
 * them in here would change what a citizen sees.
 */
const TONE_CLASS = {
  field: 'block text-[11px] font-bold text-stone-700 mb-1',
  group: 'block text-xs font-bold text-stone-900',
} as const;

type FieldLabelTone = keyof typeof TONE_CLASS;

interface FieldLabelProps {
  tone?: FieldLabelTone;
  children: React.ReactNode;
}

export const FieldLabel: React.FC<FieldLabelProps> = ({ tone = 'field', children }) => {
  return <label className={TONE_CLASS[tone]}>{children}</label>;
};
