-- =============================================================================
-- Migration 0016: Agency-dispatch bounce ledger (Resend webhook → contact refresh)
-- One row per recipient address Resend reported as bounced or complained about.
-- `message_id` is the Svix message id, which Resend keeps across retries, so the
-- unique pair is the idempotency lock for a re-delivered event. Holds no report
-- body, card bytes or citizen identifiers: an agency address, the event type, the
-- provider's bounce classification and a timestamp. The weekly agency-contact
-- refresh reads this table to flag the matching registry entry for a re-check.
-- =============================================================================

INSERT INTO public.schema_migrations (version, name)
VALUES (16, '016_dispatch_bounce')
ON CONFLICT (version) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.dispatch_bounces (
  id BIGSERIAL PRIMARY KEY,
  message_id TEXT NOT NULL,
  agency_email TEXT NOT NULL,
  event_type TEXT NOT NULL,
  bounce_type TEXT,
  bounce_subtype TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS dispatch_bounces_message_email
  ON public.dispatch_bounces (message_id, agency_email);

CREATE INDEX IF NOT EXISTS idx_dispatch_bounces_created
  ON public.dispatch_bounces (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_dispatch_bounces_email
  ON public.dispatch_bounces (agency_email);

ALTER TABLE public.dispatch_bounces ENABLE ROW LEVEL SECURITY;
