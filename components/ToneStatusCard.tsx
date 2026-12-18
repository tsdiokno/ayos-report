import React from 'react';

type ToneStatusCardSpacing = 'tight' | 'default';

interface ToneStatusCardProps {
  /**
   * The call site's own fill + border + text triple, verbatim.
   *
   * The tones are deliberately *not* unified: the fix banner writes
   * `bg-positive-50 border-positive-200 text-positive-800` while the fix-pin card writes
   * `bg-positive-50 border-positive-300 text-positive-900`, and those are two different
   * design decisions, not one that drifted. A shared `tone: 'positive'` map would have to
   * pick one of them and repaint the other site, so the shade step stays with the site that
   * argued for it. `components/filter/FilterChip.tsx` owns its own chip map for the same
   * reason: its fills are `-100` over `-300` borders, which no card uses.
   */
  toneClassName: string;
  /** The bold first line, when the card has one. */
  title?: React.ReactNode;
  /** Everything under the title: helper copy, or the caller's own rows. */
  children?: React.ReactNode;
  /** `tight` is `space-y-1` for a title plus one line; `default` is `space-y-1.5` for two. */
  space?: ToneStatusCardSpacing;
  /** Site tail, merged last: `transition-colors`, `shadow-2xs`. */
  className?: string;
}

const TONE_STATUS_CARD_SPACING: Record<ToneStatusCardSpacing, string> = {
  tight: 'space-y-1',
  default: 'space-y-1.5',
};

/**
 * The tinted status card: `p-3 rounded-modal-card squircle border text-xs` plus the site's tone triple.
 *
 * Only the shell lives here. Every site keeps its own shade step (see `toneClassName`), its own
 * rhythm (`space`), and its own tail (`className`), so adopting this card cannot change a pixel —
 * it can only stop the three shell classes from being re-typed at each call site.
 *
 * Presentational by design: no `role`, no live region. A card that announces itself is
 * `components/ModalPrimitives.tsx`'s `AlertBanner` (`role="alert"`), which stays its own seam.
 */
export const ToneStatusCard: React.FC<ToneStatusCardProps> = ({
  toneClassName,
  title,
  children,
  space = 'default',
  className = '',
}) => {
  return (
    <div
      className={[
        'p-3 rounded-modal-card squircle border text-xs',
        TONE_STATUS_CARD_SPACING[space],
        toneClassName,
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {title !== undefined && <div className="font-bold">{title}</div>}
      {children}
    </div>
  );
};
