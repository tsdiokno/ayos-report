/**
 * Centralized user-facing branding configuration.
 * All internal technical identifiers (cookies, storage keys, headers, DB paths)
 * remain brand-agnostic under `civicreporter`.
 */
export const APP_NAME =
  (typeof process !== 'undefined' && process.env.NEXT_PUBLIC_APP_NAME?.trim()) ||
  'AyosReport';

export const APP_TAGLINE = 'Philippine Urban Watchdog & Agency Scoreboard';

/**
 * The surface the app boots on: the PWA manifest's `background_color`, the generated iOS launch
 * images under `public/splash/`, and the in-document splash (`components/AppSplash.tsx`).
 *
 * It must equal the app's own `bg-stone-100` body fill (`#E5E1D8`, `app/globals.css`), because the
 * OS launch image, the splash and the first app frame are then one uninterrupted cream. A shade
 * apart is visible as a flash at exactly the moment the citizen is deciding whether the app
 * opened. `scripts/build-splash-images.mjs` reads this constant out of this file, so it stays the
 * one home.
 */
export const APP_SURFACE_HEX = '#E5E1D8';

/**
 * The one-sentence feed onboarding line, split so the two action labels render bold
 * (`components/FeedActionTip.tsx`). Used by the dismissible note under the filters panel
 * (`components/FeedTipNote.tsx` — text-only in list view, its own card over the map) and
 * repeated inside the no-list placeholder card (`components/ExploreEmptyState.tsx`). One home
 * so the surfaces cannot drift.
 */
export const FEED_ACTION_TIP = {
  lead: 'Tap ',
  sawThisToo: '"I saw this too"',
  middle: ' for issues still there, or ',
  report: '+ Report',
  tail: ' to add one.',
} as const;

/**
 * The one-line note at the top of `AgencyContactActions` ("Report Now" / "Contact Now"),
 * shown before the primary call button: the app already e-mailed the agency, and reaching
 * them directly is the faster path. Built from `APP_NAME` so it stays brand-consistent.
 */
export const REPORT_NOW_CONTACT_NOTE = `${APP_NAME} automatically contacts the agency for you. Contact them directly to fix it sooner.`;

/**
 * Pull-to-refresh copy, shown under the filters panel by `components/PullToRefreshIndicator.tsx`.
 * `idle` has no copy: the indicator is collapsed and unmounted at rest, so the Explore baselines
 * are unchanged. Keyed by `PullToRefreshPhase`.
 */
export const PULL_TO_REFRESH_COPY = {
  idle: '',
  pulling: 'Pull down to refresh',
  armed: 'Release to refresh',
  refreshing: 'Refreshing…',
  done: 'Updated',
  failed: 'Couldn’t refresh',
} as const;
