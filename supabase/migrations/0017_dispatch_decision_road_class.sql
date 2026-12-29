-- =============================================================================
-- Migration 0017: Saved dispatch decision + inferred road class
-- 1. `dispatch_ledger.cc_emails` / `dispatch_rule` keep the exact recipient,
--    Cc list and resolver rule chosen for the initial dispatch, so milestone
--    follow-ups reuse that decision instead of re-resolving the report.
--    Existing rows stay valid with defaults (`{}` and NULL).
-- 2. `reports.road_class` stores the OSM/road-name inferred road class with
--    the pin. It is saved for audit/review but is not authoritative today:
--    the resolver only lets a verified road class override the LGU contact.
-- =============================================================================

INSERT INTO public.schema_migrations (version, name)
VALUES (17, '017_dispatch_decision_road_class')
ON CONFLICT (version) DO NOTHING;

ALTER TABLE public.dispatch_ledger
  ADD COLUMN IF NOT EXISTS cc_emails TEXT[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS dispatch_rule TEXT;

ALTER TABLE public.reports
  ADD COLUMN IF NOT EXISTS road_class TEXT;
