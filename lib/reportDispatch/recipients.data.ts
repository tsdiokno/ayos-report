import type { AgencyId } from '../types';

/**
 * Jurisdiction -> inbox rows, fed by the agency-email CSV.
 *
 * The CSV pairs an address with a geography (`regionId`, `province`, `cityCode`/`city`) and an
 * office scope, and every address is pre-validated before it reaches this table. It is loaded
 * at build time into this module — the Worker never parses a CSV — so adding an office is a
 * data-only change. Empty until the full list is ready; the resolver then falls back to the
 * existing agency addresses and finally to the national 8888 dispatch default.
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
