-- =============================================================================
-- Migration 0009: Shared Abuse-Rejection Ledger (cross-isolate spike signal)
-- Mirrors rate-limit/Turnstile/identity rejections so the elevated-abuse spike
-- condition (SPIKE_REJECTION_THRESHOLD) counts across Workers isolates.
-- Stores timestamps only: no IPs, no device identifiers.
-- =============================================================================

INSERT INTO public.schema_migrations (version, name)
VALUES (9, '009_abuse_rejection_ledger')
ON CONFLICT (version) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.abuse_rejection_ledger (
  id BIGSERIAL PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_abuse_rejection_ledger_created
  ON public.abuse_rejection_ledger (created_at DESC);

ALTER TABLE public.abuse_rejection_ledger ENABLE ROW LEVEL SECURITY;
