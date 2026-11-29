import { CANONICAL_SEED_IDS, LEGACY_TO_CANONICAL_SEED_IDS } from './reportId';

/**
 * Controls whether local dummy seed reports and sample UI helpers
 * (e.g., "Sample: Pothole (Commonwealth)" presets) are active.
 *
 * Production builds and deployments (`NODE_ENV === 'production'` or
 * `NEXT_PUBLIC_OFFLOAD_DUMMY_DATA=true`) automatically offload all dummy content
 * unless explicitly opted into with `NEXT_PUBLIC_ENABLE_DUMMY_DATA=true`.
 */
export const IS_DUMMY_MODE_ENABLED: boolean =
  process.env.NEXT_PUBLIC_ENABLE_DUMMY_DATA === 'true'
    ? true
    : process.env.NEXT_PUBLIC_OFFLOAD_DUMMY_DATA === 'true' ||
      process.env.OFFLOAD_DUMMY_DATA === 'true' ||
      process.env.NODE_ENV === 'production'
    ? false
    : true;

export type AppEnvironmentMode = 'demo' | 'production';

export const APP_ENVIRONMENT_MODE: AppEnvironmentMode = IS_DUMMY_MODE_ENABLED
  ? 'demo'
  : 'production';

/**
 * Dynamic runtime check for server routes/stores (matches `IS_DUMMY_MODE_ENABLED`
 * in builds and supports isolated env overrides during automated testing).
 */
export function isProductionModeRuntime(): boolean {
  if (process.env.NEXT_PUBLIC_ENABLE_DUMMY_DATA === 'true') {
    return false;
  }
  return (
    process.env.NEXT_PUBLIC_OFFLOAD_DUMMY_DATA === 'true' ||
    process.env.OFFLOAD_DUMMY_DATA === 'true' ||
    process.env.NODE_ENV === 'production'
  );
}

export function isProdEnv(): boolean {
  return !IS_DUMMY_MODE_ENABLED || isProductionModeRuntime();
}

export const DUMMY_REPORT_IDS = new Set([
  ...Object.keys(LEGACY_TO_CANONICAL_SEED_IDS),
  ...CANONICAL_SEED_IDS,
]);

export const DUMMY_PROOF_PREFIX = 'proof-rep-';

export const DUMMY_IMAGE_PATHS = new Set([
  '/images/ph_road_pothole_1793237331296.jpg',
  '/images/ph_spaghetti_wires_1793237330975.jpg',
  '/images/ph_flooded_street_1793237331597.jpg',
]);

export function isDummyReportId(id: string): boolean {
  return DUMMY_REPORT_IDS.has(id);
}

export function isDummyProofId(id: string): boolean {
  return id.startsWith(DUMMY_PROOF_PREFIX);
}

export function isDummyImagePath(value: unknown): boolean {
  return typeof value === 'string' && DUMMY_IMAGE_PATHS.has(value.trim());
}
