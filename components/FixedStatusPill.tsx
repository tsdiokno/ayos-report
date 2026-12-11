import React from 'react';
import { StatusPill } from './StatusPill';

interface FixedStatusPillProps {
  tone?: 'muted' | 'surface';
}

/**
 * The "Fixed" label. Its four call sites (feed card, details sheet, permalink page, map panel)
 * all want the same word beside a heading, so the pill's *alignment* — inline, nudged up a
 * pixel, trailing margin — stays here as the tail rather than inside `StatusPill`, which knows
 * nothing about where a label sits.
 */
export const FixedStatusPill: React.FC<FixedStatusPillProps> = ({ tone = 'muted' }) => {
  return (
    <StatusPill
      tone={tone}
      className="inline-flex items-center align-middle relative -top-px mr-2 leading-none"
    >
      Fixed
    </StatusPill>
  );
};
