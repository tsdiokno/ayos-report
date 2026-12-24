import type * as LeafletType from 'leaflet';
import type { IssueCategory, UrbanReport } from '@/lib/types';

/**
 * Braun Accent Civic Icon System — map-pin registry.
 *
 * Presentational only, consumed solely by `components/ExploreMapView.tsx` (the default map
 * view). Every other map surface keeps the shared `createAccentPinIcon` from
 * `hooks/useLeafletMap.ts`; nothing here is a general map seam.
 *
 * Each SVG is a static `viewBox="0 0 24 24"` outline: structure strokes use `currentColor`
 * (the pin shell sets `#1C1C1B`), and the single functional accent uses
 * `var(--icon-accent, #EA580C)` — the pin wrapper sets `--icon-accent` from its status, so the
 * status colour changes without swapping the icon geometry. Keys are the 14 `IssueCategory`
 * values verbatim.
 */
const CIVIC_ICON_SVG: Record<IssueCategory, string> = {
  roads_potholes: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M3 16h3.5l1.8-2.2 2.9 3.2 2.6-2.8 2.2 1.8H21"/><path d="M6.5 16c1 2.4 3.1 3.5 5.5 3.5s4.5-1.1 5.5-3.5" fill="var(--icon-accent, #EA580C)" stroke="currentColor"/><path d="M5 7h14"/><path d="M9.5 10.5l-1.5 3.3M14.5 10.5l1.2 3.5"/></svg>`,
  spaghetti_wires: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v18M8 21h8M6 6.5h12"/><path d="M6.5 6.5c1 4.5 5 3 5.5 5.5s-3.5 3.5-5 1.5"/><path d="M17.5 6.5c-1.5 5-5.5 2-5.5 5.5s4.5 4.2 6.5 1.5"/><circle cx="15.5" cy="11.5" r="2" fill="var(--icon-accent, #EA580C)" stroke="var(--icon-accent, #EA580C)"/></svg>`,
  flooding_drainage: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M4 11h16M4 11V6h16v5M8 6v5M12 6v5M16 6v5"/><path d="M3 15.5c2 0 2.5-1.5 4.5-1.5s2.5 1.5 4.5 1.5 2.5-1.5 4.5-1.5 2.5 1.5 4.5 1.5" stroke="var(--icon-accent, #EA580C)"/><path d="M3 19.5c2 0 2.5-1.5 4.5-1.5s2.5 1.5 4.5 1.5 2.5-1.5 4.5-1.5 2.5 1.5 4.5 1.5" stroke="var(--icon-accent, #EA580C)"/></svg>`,
  garbage_sanitation: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M5 10h14l-1.2 10.2a1 1 0 0 1-1 .8H7.2a1 1 0 0 1-1-.8L5 10z"/><path d="M10 13.5v4.5M14 13.5v4.5"/><path d="M4 8.5c0-1 1-1.5 2-1.5h12c1 0 2 .5 2 1.5V10H4V8.5z" fill="var(--icon-accent, #EA580C)" stroke="currentColor"/><path d="M9 7l1.5-3h3L15 7"/></svg>`,
  streetlights_power: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M6 21V7.5C6 5.5 7.5 4 9.5 4H15c1.1 0 2 .9 2 2v1.5M3.5 21h5"/><path d="M13 7.5h7l-1.2 2.8h-4.6L13 7.5z"/><circle cx="16.5" cy="12" r="1.8" fill="var(--icon-accent, #EA580C)" stroke="var(--icon-accent, #EA580C)"/><path d="M14 15.5l-1.5 3M16.5 16v3.2M19 15.5l1.5 3" stroke="var(--icon-accent, #EA580C)"/></svg>`,
  public_transit: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect x="4.5" y="4" width="15" height="14.5" rx="2.5"/><path d="M4.5 11.5h15"/><rect x="7.5" y="6.2" width="9" height="2.4" rx="1" fill="var(--icon-accent, #EA580C)" stroke="none"/><circle cx="8" cy="15" r="1.3" fill="var(--icon-accent, #EA580C)" stroke="none"/><circle cx="16" cy="15" r="1.3" fill="var(--icon-accent, #EA580C)" stroke="none"/><path d="M7.5 18.5v2M16.5 18.5v2"/></svg>`,
  water_leaks: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7h7v5H3M21 7h-7v5h7"/><path d="M10 6v7M14 6v7"/><path d="M12 13.5c0 0-3.2 3.4-3.2 5.4a3.2 3.2 0 0 0 6.4 0c0-2-3.2-5.4-3.2-5.4z" fill="var(--icon-accent, #EA580C)" stroke="currentColor"/></svg>`,
  sidewalk_hazards: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M3 17h7l1.5-5.5L21 14.5V17"/><path d="M3 17v2.5h18V17"/><polygon points="10.2,17 11.6,12 15.2,17" fill="var(--icon-accent, #EA580C)" stroke="none"/><path d="M12.5 6.5l-1 2.8M16 5.5l-.8 3"/></svg>`,
  illegal_parking_obstruction: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 14l1.7-4.5A2 2 0 0 1 8.1 8.2h7.8a2 2 0 0 1 1.9 1.3l1.7 4.5"/><rect x="3.5" y="14" width="17" height="4.2" rx="1.2"/><path d="M6.5 18.2v1.8M17.5 18.2v1.8"/><path d="M4.5 4.5l15 15" stroke="var(--icon-accent, #EA580C)" stroke-width="2.2"/></svg>`,
  encroachment_easement: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h16"/><path d="M4 13.5h11.5V6H4"/><path d="M15.5 8.5H19v5h-3.5" fill="var(--icon-accent, #EA580C)" fill-opacity="0.28" stroke="currentColor"/><path d="M12 3v17" stroke="var(--icon-accent, #EA580C)" stroke-dasharray="2.5 2.5" stroke-width="2"/></svg>`,
  traffic_signals_signs: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect x="7.5" y="2.8" width="9" height="15.8" rx="4.5"/><path d="M12 18.6v3.2M9.2 21.8h5.6"/><circle cx="12" cy="7.2" r="2" fill="var(--icon-accent, #EA580C)" stroke="var(--icon-accent, #EA580C)"/><circle cx="12" cy="11.2" r="1.4"/><circle cx="12" cy="14.8" r="1.4"/></svg>`,
  bridges_structures: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 10h19"/><path d="M4 10v8M20 10v8"/><path d="M4 18c0-4.4 3.6-8 8-8s8 3.6 8 8"/><path d="M12 10v-3.5M8.5 10l3.5-3.5L15.5 10"/><circle cx="12" cy="10" r="2" fill="var(--icon-accent, #EA580C)" stroke="var(--icon-accent, #EA580C)"/></svg>`,
  fallen_trees_vegetation: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M3 19.5h18"/><path d="M6.5 19.5l4-9.5"/><path d="M8.5 19.5l3.5-8.5"/><circle cx="14.5" cy="9.5" r="4.5"/><path d="M5 19.5h5.2" stroke="var(--icon-accent, #EA580C)" stroke-width="2.4"/><circle cx="7.5" cy="16.5" r="1.4" fill="var(--icon-accent, #EA580C)" stroke="none"/></svg>`,
  environmental_pollution: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M5 20h14M6.5 20l1.2-9h4.6l1.2 9"/><path d="M10 8c0-2 1.8-3 3.5-3 1.3 0 2.5.6 3.1 1.6 1.6.1 2.9 1.2 2.9 2.7S18.2 12 16.5 12h-2"/><circle cx="16.2" cy="8.5" r="1.2" fill="var(--icon-accent, #EA580C)" stroke="none"/><circle cx="19.5" cy="4.8" r="1.5" fill="var(--icon-accent, #EA580C)" stroke="none"/></svg>`,
};


type CivicPinStatus = 'open' | 'in_progress' | 'fixed';

/** The Braun Accent status accents (`--icon-accent`). */
const CIVIC_PIN_ACCENTS: Record<CivicPinStatus, string> = {
  open: '#EA580C', // Braun Orange
  in_progress: '#2563EB', // Industrial Steel Blue
  fixed: '#16A34A', // Signal Green
};

/**
 * The single status→accent decision for a map pin. `isLikelyFixed` is the final resolution
 * verdict (`status === 'resolved'`); `in_progress` (and an acknowledged report) are the only
 * confirmation states; everything else — `reported`, `viral_neglect`, unacknowledged — is open.
 */
function resolveCivicPinStatus(
  report: Pick<UrbanReport, 'isLikelyFixed' | 'status'>
): CivicPinStatus {
  if (report.isLikelyFixed || report.status === 'resolved') return 'fixed';
  if (report.status === 'in_progress' || report.status === 'acknowledged') return 'in_progress';
  return 'open';
}

const pinIconCache = new Map<string, LeafletType.DivIcon>();

/**
 * Builds the circular-badge pin shell for one report: a cream `#FAF9F6` circle with a hairline
 * ink border and soft shadow, the category's civic icon centred inside, and a 6px accent anchor
 * dot below on the pinned point. The status travels on the wrapper as `--icon-accent`, which the
 * SVG's accent strokes and the anchor dot read — no icon is swapped when status changes.
 *
 * Icons are cached per `category|status` (at most 42 variants), so a large feed does not
 * rebuild identical `divIcon`s on every marker sync. One `divIcon` per marker still lets
 * `leaflet.markercluster` aggregate them exactly as it did with the flat pin.
 */
export function createCivicPinIcon(
  L: typeof LeafletType,
  report: Pick<UrbanReport, 'category' | 'isLikelyFixed' | 'status'>
): LeafletType.DivIcon {
  const status = resolveCivicPinStatus(report);
  const cacheKey = `${report.category}|${status}`;
  const cached = pinIconCache.get(cacheKey);
  if (cached) return cached;

  const accent = CIVIC_PIN_ACCENTS[status];
  const svg = CIVIC_ICON_SVG[report.category] ?? CIVIC_ICON_SVG.roads_potholes;
  const icon = L.divIcon({
    className: 'civic-pin-icon',
    html: `
      <div class="civic-pin" style="--icon-accent: ${accent};">
        <div class="civic-pin__shell">
          <span class="civic-pin__icon">${svg}</span>
        </div>
        <span class="civic-pin__dot"></span>
      </div>
    `,
    iconSize: [36, 45],
    // The accent anchor dot centre is the pinned location, not the circle's bottom edge.
    iconAnchor: [18, 42],
  });
  pinIconCache.set(cacheKey, icon);
  return icon;
}

