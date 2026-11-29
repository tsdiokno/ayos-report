/**
 * Centralized user-facing branding configuration.
 * All internal technical identifiers (cookies, storage keys, headers, DB paths)
 * remain brand-agnostic under `civicreporter`.
 */
export const APP_NAME =
  (typeof process !== 'undefined' && process.env.NEXT_PUBLIC_APP_NAME?.trim()) ||
  'AyosReport';

export const APP_TAGLINE = 'Philippine Urban Watchdog & Agency Scoreboard';
