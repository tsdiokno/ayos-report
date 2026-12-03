-- =============================================================================
-- AyosReport · Handle-Scoped Session State (account-less accounts)
-- Migration: 0010_handle_state
--
-- One row per derived pseudonym handle (`word-nnnnnn`). It carries only the
-- low-sensitivity objects a session generates — saved filter presets, activity
-- titles, and interaction id lists — so a device that lost its storage can
-- restore its identity and history by typing its handle. No device keys, no
-- moderation records, and no CSAM artifacts are stored here.
-- =============================================================================

INSERT INTO public.schema_migrations (version, name)
VALUES (10, '0010_handle_state')
ON CONFLICT (version) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.handle_states (
  handle_normalized TEXT PRIMARY KEY,
  handle TEXT NOT NULL,
  device_id TEXT,
  filter_presets JSONB NOT NULL DEFAULT '[]'::jsonb,
  activity_events JSONB NOT NULL DEFAULT '[]'::jsonb,
  verified_report_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  fixed_vote_report_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  saved_report_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  authored_report_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  restore_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_handle_states_device
  ON public.handle_states (device_id);

ALTER TABLE public.handle_states ENABLE ROW LEVEL SECURITY;
