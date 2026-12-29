-- =============================================================================
-- AyosReport · Account identity keys + legacy handle migration bridge (additive)
-- Migration: 0018_identity_keys
--
-- Adds the account-identity schema and a temporary bridge for existing beta identities.
-- This migration is ADDITIVE on purpose: it must not drop or scrub the readable legacy
-- handles yet, because `scripts/backfill-identity-hash.mjs` reads them once to populate
-- `legacy_alias_hash` / `account_id`, links existing reports, and only then scrubs the
-- plaintext. A later migration drops the legacy columns once the backfill is confirmed.
--
-- `handle_states` is moved aside as `handle_states_legacy` (the backfill copies its rows
-- into the new account-keyed table and deletes them); the app only reads the new table.
-- =============================================================================

INSERT INTO public.schema_migrations (version, name)
VALUES (18, '0018_identity_keys')
ON CONFLICT (version) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.accounts (
  account_id TEXT PRIMARY KEY,
  key_x TEXT NOT NULL,
  key_y TEXT NOT NULL,
  public_key_jwk JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_accounts_key_xy
  ON public.accounts (key_x, key_y);

ALTER TABLE public.accounts ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.device_identities
  ADD COLUMN IF NOT EXISTS account_id TEXT;

-- Temporary bridge column: HMAC(DEVICE_AUTH_SECRET, SHA-256(normalized legacy handle)).
-- Nulled by the bridge on a successful migration; dropped after the sunset date.
ALTER TABLE public.device_identities
  ADD COLUMN IF NOT EXISTS legacy_alias_hash TEXT;

CREATE INDEX IF NOT EXISTS idx_device_identities_legacy_alias_hash
  ON public.device_identities (legacy_alias_hash)
  WHERE legacy_alias_hash IS NOT NULL;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'handle_states'
  ) AND NOT EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'handle_states_legacy'
  ) THEN
    ALTER TABLE public.handle_states RENAME TO handle_states_legacy;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.handle_states (
  account_id TEXT PRIMARY KEY,
  device_id TEXT,
  filter_presets JSONB NOT NULL DEFAULT '[]'::jsonb,
  activity_events JSONB NOT NULL DEFAULT '[]'::jsonb,
  verified_report_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  fixed_vote_report_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  saved_report_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  authored_report_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  authored_proof_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  restore_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_handle_states_device
  ON public.handle_states (device_id);

ALTER TABLE public.handle_states ENABLE ROW LEVEL SECURITY;
