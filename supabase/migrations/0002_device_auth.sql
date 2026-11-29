-- =============================================================================
-- Ayusin · Device-Bound Silent Auth & Username Registry
-- Migration: 0002_device_auth
-- =============================================================================

INSERT INTO public.schema_migrations (version, name)
VALUES (4, '004_device_bound_username_auth')
ON CONFLICT (version) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.device_identities (
  device_id TEXT PRIMARY KEY,
  public_key_jwk JSONB,
  username VARCHAR(32),
  username_normalized TEXT,
  locked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_device_identities_username_norm
  ON public.device_identities (username_normalized)
  WHERE username_normalized IS NOT NULL;

ALTER TABLE public.device_identities ENABLE ROW LEVEL SECURITY;
