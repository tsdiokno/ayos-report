'use client';

import React, { useEffect, useState } from 'react';
import { Navigation } from 'lucide-react';
import type { NormalizedGeoFilter } from '@/lib/types';
import { describeNearMeAnchor } from '@/lib/nearMeAnchor';
import { NEAR_ME_ANCHOR_TICK_MS } from '@/lib/constants';
import { StatusPill } from './StatusPill';

interface NearMeAnchorChipProps {
  geoFilter: NormalizedGeoFilter | null;
}

/**
 * The Near Me freshness chip: `Near you · 4m ago` for a live device fix, `Last known · 22h ago`
 * for a restored cache, and nothing at all for a hand-dropped pin (`lib/nearMeAnchor.ts`).
 *
 * A minute tick re-reads the clock so the age text never freezes on a long-lived tab — it is a
 * text-only timer and never touches geolocation. It sits in `FilterBar`, which the map and list
 * views share, so both views show the same anchor state from one render site.
 */
export const NearMeAnchorChip: React.FC<NearMeAnchorChipProps> = ({ geoFilter }) => {
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), NEAR_ME_ANCHOR_TICK_MS);
    return () => window.clearInterval(timer);
  }, []);

  const anchor = describeNearMeAnchor(geoFilter, nowMs);
  if (!anchor) return null;

  return (
    <StatusPill
      tone={anchor.stale ? 'warning' : 'muted'}
      size="sm"
      icon={<Navigation aria-hidden="true" className="w-3 h-3 shrink-0" />}
      className="inline-flex items-center gap-1 shrink-0"
    >
      {anchor.text}
    </StatusPill>
  );
};
