-- =============================================================================
-- Migration 0021: Weekly routing backfill columns
-- 1. `barangay_code` stores the authoritative PSGC adm4 barangay code resolved
--    from the pin (the adm3 city/municipality code already lives in `city_code`,
--    migration 0013). Nullable: an unresolved pin stays blank.
-- 2. `routing_version` records which routing system claimed the report: `'v1'`
--    for every report created under the consolidated resolver (stamped at
--    insert), NULL/legacy `'beta'` for the pre-v1 backlog the weekly backfill
--    job fixes.
-- 3. `routing_status` / `agency_emailed_at` are the backfill job's processing
--    marker: `sent` + a timestamp once the initial agency mail was claimed and
--    delivered, `skipped_resolved` / `triage` / `already_dispatched` for the
--    terminal skips, `deferred` / `failed` for rows the job retries next week.
--    The permanent once-per-report mail lock stays `dispatch_ledger` milestone 0.
-- =============================================================================

INSERT INTO public.schema_migrations (version, name)
VALUES (21, '021_report_routing_backfill')
ON CONFLICT (version) DO NOTHING;

ALTER TABLE public.reports
  ADD COLUMN IF NOT EXISTS barangay_code TEXT,
  ADD COLUMN IF NOT EXISTS routing_version TEXT,
  ADD COLUMN IF NOT EXISTS routing_status TEXT,
  ADD COLUMN IF NOT EXISTS agency_emailed_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_reports_routing_backfill_candidates
  ON public.reports (created_at)
  WHERE archived_at IS NULL
    AND agency_emailed_at IS NULL;
