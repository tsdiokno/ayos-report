import type { AgencyId } from '../types';

/**
 * Jurisdiction -> inbox rows, generated from `data/agency-contacts.json` by
 * `scripts/build-dispatch-recipients.mjs` (`pnpm contacts:build`). Do not edit by hand.
 *
 * Each row pairs an address with a geography (`regionId`, `province`, `cityCode`/`city`) and an
 * office scope. Only registry entries marked active are emitted, so an unverified
 * discovery never reaches live routing; the verification trail lives in the registry. The Worker
 * never parses a data file at runtime — adding an office is a data-only change plus a rebuild.
 */
export type DispatchRecipientScope = 'city' | 'province' | 'region' | 'national' | 'utility';

export interface DispatchRecipientRow {
  email: string;
  /** The office level this inbox serves. */
  scope: DispatchRecipientScope;
  regionId?: string;
  province?: string;
  /** PSGC adm3 code of the city/municipality; the strongest match key. */
  cityCode?: string;
  city?: string;
  /** Restricts the row to these report agencies; omitted means any agency of this scope. */
  agencyIds?: AgencyId[];
  officeName?: string;
}

export const DISPATCH_RECIPIENTS: DispatchRecipientRow[] = [];
