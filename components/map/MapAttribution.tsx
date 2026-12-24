'use client';

import React, { useEffect, useId, useRef, useState } from 'react';
import { ExternalLink, Info } from 'lucide-react';
import { Button } from '@/components/Button';
import { cn } from '@/lib/utils';

interface MapAttributionProps {
  /** The active basemap's attribution text (`ConfiguredTileLayer.attribution`). */
  attribution: string;
  /** Optional deep link (e.g. the pin's OpenStreetMap URL) rendered under the credits. */
  detailsHref?: string;
  /**
   * `corner` anchors itself bottom-left (the default for maps mounted in a card); `inline`
   * drops the corner anchor so a parent stack (the navigation dock overlay) owns the placement,
   * and opens the credits panel left-aligned so it cannot overflow the right edge.
   */
  position?: 'corner' | 'inline';
  /** Button size. `md` matches the dock's Locate me control (44 px). Default `sm`. */
  size?: 'sm' | 'md';
  /** Positioning utilities; the wrapper already owns `absolute`, a default corner and a z index. */
  className?: string;
}

/**
 * The compact map attribution every Leaflet surface shows: a tiny translucent (i) button that
 * expands the active basemap's credits on tap. MapLibre's own attribution control uses the same
 * collapsed pattern; this is the React equivalent, because the app builds every map control from
 * `/components` rather than vanilla Leaflet DOM.
 *
 * The credits are a licence obligation, so they stay one tap away and are rendered verbatim from
 * the `ConfiguredTileLayer` seam — the component never decides which provider is active. It opens
 * above the button and closes on an outside tap or Escape (the `Header` menu pattern); toggled
 * state only, never hover.
 */
export const MapAttribution: React.FC<MapAttributionProps> = ({
  attribution,
  detailsHref,
  position = 'corner',
  size = 'sm',
  className,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const panelId = useId();

  useEffect(() => {
    if (!isOpen) return;

    const handlePointerDown = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsOpen(false);
      }
    };

    document.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  return (
    <div
      ref={rootRef}
      className={cn(
        position === 'inline' ? 'relative' : 'absolute bottom-3 left-3 z-[400]',
        className
      )}
    >
      <Button
        variant="subtle"
        size={size === 'md' ? 'icon-md' : 'icon-sm'}
        active={isOpen}
        onClick={() => setIsOpen((prev) => !prev)}
        aria-label="Map attribution"
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        aria-controls={panelId}
        title="Map attribution"
        className="text-stone-700"
      >
        <Info className={size === 'md' ? 'w-5 h-5' : 'w-4 h-4'} />
      </Button>

      {isOpen && (
        <div
          id={panelId}
          role="dialog"
          aria-label="Map attribution"
          className={cn(
            'absolute bottom-full mb-2 w-max max-w-[min(18rem,calc(100vw-2rem))] bg-stone-50 border border-stone-200 rounded-modal squircle shadow-lg px-3 py-2 text-[10px] font-semibold text-stone-700 leading-snug space-y-1',
            position === 'inline' ? 'right-0' : 'left-0'
          )}
        >
          <p>{attribution}</p>
          {detailsHref && (
            <a
              href={detailsHref}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 font-bold text-stone-800 underline"
            >
              <span>View on OpenStreetMap</span>
              <ExternalLink className="w-2.5 h-2.5" />
            </a>
          )}
        </div>
      )}
    </div>
  );
};
