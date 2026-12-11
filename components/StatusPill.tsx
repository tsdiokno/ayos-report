import React from 'react';

/**
 * The tones each site argued for, kept verbatim.
 *
 * These are *not* one shade ladder: `muted` / `surface` are the `Fixed` pill's stone fill with
 * green text, `warning` is the soft yellow chip with a border, and `attention` is the solid
 * yellow badge the likelihood score uses. Each is the fill one call site already rendered, so a
 * `tone` never repaints a site — it only names the string it was writing by hand.
 */
type StatusPillTone = 'muted' | 'surface' | 'positive' | 'warning' | 'attention' | 'danger';

/** The three label sizes the audit found: `text-[10px]`, `text-[11px]` and `text-xs`. */
type StatusPillSize = 'xs' | 'sm' | 'md';

/** The two radii the pill sites use: `rounded-md` badges and the `rounded-full` Fixed pill. */
type StatusPillRadius = 'md' | 'full';

/** `font-bold` on the soft chips, `font-black` on the solid badges. */
type StatusPillWeight = 'bold' | 'black';

interface StatusPillProps {
  tone?: StatusPillTone;
  size?: StatusPillSize;
  radius?: StatusPillRadius;
  weight?: StatusPillWeight;
  /**
   * Rendered verbatim before the label, so each site keeps its own icon size and stroke
   * (`Check` carries `stroke-[3]`, `ArrowLeftRight` carries `shrink-0`). The wrapper itself
   * owns no icon.
   */
  icon?: React.ReactNode;
  /**
   * Site tail, merged last: the layout that is genuinely local to the call site (`flex` vs
   * `inline-flex`, `align-middle`, `shrink-0`, `animate-in`).
   */
  className?: string;
  children: React.ReactNode;
}

const TONE_CLASS: Record<StatusPillTone, string> = {
  muted: 'bg-stone-100 border border-stone-200 text-positive-600',
  surface: 'bg-stone-50 border border-stone-200 text-positive-600',
  positive: 'bg-positive text-white',
  warning: 'bg-yellow-100 border border-yellow-300 text-yellow-900',
  attention: 'bg-yellow-400 text-white',
  danger: 'bg-danger text-white',
};

const SIZE_CLASS: Record<StatusPillSize, string> = {
  xs: 'text-[10px]',
  sm: 'text-[11px]',
  md: 'text-xs',
};

const RADIUS_CLASS: Record<StatusPillRadius, string> = {
  md: 'rounded-md',
  full: 'rounded-full',
};

const WEIGHT_CLASS: Record<StatusPillWeight, string> = {
  bold: 'font-bold',
  black: 'font-black',
};

/**
 * A small, read-only, tone-coloured label: `px-2 py-0.5` plus the site's tone, size, radius and
 * weight.
 *
 * Only the label's own box lives here. The four radii and three sizes the audit found stay
 * separate props instead of collapsing to one, because each is a real site decision: the `Fixed`
 * pill is a full-round `text-xs` chip on a stone fill, the likelihood badge is a `rounded-md`
 * `text-[11px]` solid badge, and the upload chip is one step smaller again. Display and layout
 * utilities stay with the call site through `className`; in particular the pin chips are `flex`
 * while the upload chip is `inline-flex`, and turning either into a component-owned default
 * would change the class string a baseline pins.
 *
 * The interactive sibling stays `components/filter/FilterChip.tsx` (it owns a remove button).
 * Presentational by design: no `role`, no live region, no handler — a pill that needs to be
 * pressed is a `Button`.
 */
export const StatusPill: React.FC<StatusPillProps> = ({
  tone = 'muted',
  size = 'md',
  radius = 'full',
  weight = 'bold',
  icon,
  className = '',
  children,
}) => {
  return (
    <span
      className={[
        'px-2 py-0.5',
        SIZE_CLASS[size],
        RADIUS_CLASS[radius],
        WEIGHT_CLASS[weight],
        TONE_CLASS[tone],
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {icon}
      {children}
    </span>
  );
};
