-- =============================================================================
-- Migration 0015: Confirmation-milestone follow-ups
-- 1. `report_verifications.ip_prefix_hash` stores a salted hash of the voter's
--    network prefix (never a raw IP); existing rows stay NULL and share one
--    capped legacy bucket in the server-only effective-score model.
-- 2. `dispatch_ledger` becomes one claim per (report, milestone): 0 = initial
--    dispatch, 5 / 15 / 45 = follow-ups. Rows are never pruned: the unique pair
--    is the permanent once-per-milestone lock, while the caps only count the
--    last 24 h / 1 h.
-- =============================================================================

INSERT INTO public.schema_migrations (version, name)
VALUES (15, '015_followup_dispatch')
ON CONFLICT (version) DO NOTHING;

ALTER TABLE public.report_verifications
  ADD COLUMN IF NOT EXISTS ip_prefix_hash TEXT;

ALTER TABLE public.dispatch_ledger
  ADD COLUMN IF NOT EXISTS milestone SMALLINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'initial';

ALTER TABLE public.dispatch_ledger
  DROP CONSTRAINT IF EXISTS dispatch_ledger_report_id_key;

CREATE UNIQUE INDEX IF NOT EXISTS dispatch_ledger_report_milestone
  ON public.dispatch_ledger (report_id, milestone);
