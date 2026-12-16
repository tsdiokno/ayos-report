-- =============================================================================
-- Migration 0014: Agency-dispatch ledger (once-per-report lock + delivery caps)
-- One row per claimed dispatch. `report_id` is UNIQUE: the insert itself is the
-- atomic once-per-report lock across Workers isolates. Rows are pruned to the
-- resolution window and counted per agency (hourly/daily) and app-wide (daily).
-- Holds no card bytes and no author/device identifiers: a report id, the resolved
-- recipient address, an optional tier label, and a timestamp.
-- =============================================================================

INSERT INTO public.schema_migrations (version, name)
VALUES (14, '014_dispatch_ledger')
ON CONFLICT (version) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.dispatch_ledger (
  id BIGSERIAL PRIMARY KEY,
  report_id TEXT NOT NULL UNIQUE,
  agency_email TEXT NOT NULL,
  tier TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_dispatch_ledger_agency_created
  ON public.dispatch_ledger (agency_email, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_dispatch_ledger_created
  ON public.dispatch_ledger (created_at DESC);

ALTER TABLE public.dispatch_ledger ENABLE ROW LEVEL SECURITY;