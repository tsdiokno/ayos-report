/**
 * Public report serialization must never carry an author's handle.
 *
 * The stored report/proof records keep `anonymousAlias` / `contributorAlias` for audit,
 * moderation and CSAM preservation, but every unauthenticated read (the `/api/reports`
 * snapshot, the edge-cached `/cdn/reports.json` document, `/api/reports/[id]` and the
 * permalink RSC payload) is served through this seam. A reader therefore learns only
 * "someone" — never which device wrote a record — and a client cannot correlate two
 * reports back to one handle.
 *
 * Ownership is decided client-side from the handle-scoped `authoredReportIds` /
 * `authoredProofIds` sets, not from a handle in the payload, so "You" survives while the
 * real alias never leaves the server.
 */
import type { FixProofRecord, ReportRecord } from './types';

/** Neutral stand-in written into public payloads in place of a real handle. */
export const PRIVATE_AUTHOR_LABEL = 'Anonymous Citizen';

/** Strips the author handle from a report before it is published. */
export function redactReportAuthor(record: ReportRecord): ReportRecord {
  if (record.anonymousAlias === PRIVATE_AUTHOR_LABEL) return record;
  return { ...record, anonymousAlias: PRIVATE_AUTHOR_LABEL };
}

/** Strips the uploader handle from a fix proof before it is published. */
export function redactProofAuthor(proof: FixProofRecord): FixProofRecord {
  if (proof.contributorAlias === PRIVATE_AUTHOR_LABEL) return proof;
  return { ...proof, contributorAlias: PRIVATE_AUTHOR_LABEL };
}
