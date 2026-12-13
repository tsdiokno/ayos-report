-- =============================================================================
-- Migration 0013: PSGC city/municipality code on reports
-- The code is the routing key for the future jurisdiction -> agency inbox CSV.
-- It is the authoritative PSGC adm3 code resolved from the pin (`PH0102801`),
-- not a display name, so two "San Fernando" entries can never collide.
-- Nullable: an unresolved pin stays blank instead of borrowing a neighbour.
-- =============================================================================

INSERT INTO public.schema_migrations (version, name)
VALUES (13, '013_report_city_code')
ON CONFLICT (version) DO NOTHING;

ALTER TABLE public.reports
  ADD COLUMN IF NOT EXISTS city_code TEXT;
