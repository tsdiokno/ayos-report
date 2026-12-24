import React from 'react';
import { cn } from '@/lib/utils';

/**
 * The card shell every surface on the feed, the map and the dashboards is cut from.
 *
 * One design decision is retyped at every call site: **edge-to-edge on a phone, a card on
 * a tablet**. Below `sm` the shell is `rounded-none` with only its top and bottom borders
 * (the two edges a full-bleed panel actually shows); from `sm` up it gains the radius and
 * the full border. `variant="floating"` opts out of the phone edge-to-edge half for the
 * omnibar that floats over the map: it keeps the radius and the full border at every
 * width. `as` is part of the contract rather than a convenience — a report card
 * is an `<article>`, the omnibar is a `<section>` — so callers pick the element, not the
 * classes, and the accessibility tree survives the refactor.
 *
 * `className` is merged **last** on purpose. Several sites hand the shell a tail
 * (`transition-all`, `flex flex-col justify-between`, `divide-y …`, `relative`) and one —
 * `DuplicateMatchBanner` — overrides the radius and border through `ReportCard`'s own
 * `className` prop. Merging last keeps that override behaving exactly as it did when the
 * base string was written inline.
 *
 * The root ref is forwarded because `ExploreMapView` hangs its cooperative-gesture wrapper
 * off the card itself; wrapping the card in another element would silently detach it.
 *
 * Not a caller, on purpose: `EmptyStateCard` is the one site whose string omits
 * `overflow-hidden` (a one-token deviation; adopting this shell would add it), and
 * `PermalinkReportView` omits `w-full`. Both are left hand-written until that is decided.
 */
const BASE_CLASS =
  'w-full bg-stone-50 rounded-none sm:rounded-xl overflow-hidden shadow-2xs border-y sm:border border-stone-200';

/**
 * The opt-in floating shell: a rounded, fully bordered card on phones too, for the one
 * omnibar that floats over the map instead of riding the page edge.
 */
const FLOATING_BASE_CLASS =
  'w-full bg-stone-50 rounded-xl overflow-hidden shadow-2xs border border-stone-200';

/**
 * Squircle corners (`@utility squircle` in `app/globals.css`), on by default: the report card
 * is the one card that keeps the plain radius and opts out with `squircle={false}`.
 */
const SQUIRCLE_CLASS = 'squircle';

const PADDING_CLASS = {
  none: '',
  sm: 'p-3.5 sm:p-4',
  md: 'p-4 sm:p-5',
  lg: 'p-4 sm:p-6',
} as const;

export type SurfaceCardTag = 'div' | 'section' | 'article';
export type SurfaceCardPadding = keyof typeof PADDING_CLASS;
export type SurfaceCardVariant = 'default' | 'floating';

export interface SurfaceCardProps extends React.HTMLAttributes<HTMLElement> {
  /** The element the shell renders. Default `div`. */
  as?: SurfaceCardTag;
  /** The shell's own padding, or `none` when the caller pads its rows. Default `none`. */
  padding?: SurfaceCardPadding;
  /** `floating` keeps the rounded, fully bordered card on phones too. Default `default`. */
  variant?: SurfaceCardVariant;
  /** Squircle corners. Default `true`; the report card passes `false` to keep the plain radius. */
  squircle?: boolean;
  /** The site's own tail, merged last so it wins over the base shell. */
  className?: string;
}

export const SurfaceCard = React.forwardRef<HTMLDivElement, SurfaceCardProps>(
  (
    { as = 'div', padding = 'none', variant = 'default', squircle = true, className, ...rest },
    ref
  ) => {
    const Tag = as as React.ElementType;
    return React.createElement(Tag, {
      ref,
      className: cn(
        variant === 'floating' ? FLOATING_BASE_CLASS : BASE_CLASS,
        squircle && SQUIRCLE_CLASS,
        PADDING_CLASS[padding],
        className
      ),
      ...rest,
    });
  }
);

SurfaceCard.displayName = 'SurfaceCard';
