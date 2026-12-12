-- =============================================================================
-- Migration 0012: Photo-check ledger (per-device vision budget + result reuse)
-- One row per (device, validated image). The stored result is the paid vision answer,
-- so re-picking a photo the device already checked costs no provider call; settled_at
-- records that a report/fix submission consumed the check (the refund).
-- Holds no image bytes and no coordinates: a device id, the analysis-frame hash, the
-- public-safe analysis fields, and timestamps.
-- =============================================================================

INSERT INTO public.schema_migrations (version, name)
VALUES (12, '012_photo_check_ledger')
ON CONFLICT (version) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.photo_check_ledger (
  id BIGSERIAL PRIMARY KEY,
  device_id TEXT NOT NULL,
  image_sha256 TEXT NOT NULL,
  result JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  settled_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_photo_check_ledger_device_created
  ON public.photo_check_ledger (device_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_photo_check_ledger_device_image
  ON public.photo_check_ledger (device_id, image_sha256);

ALTER TABLE public.photo_check_ledger ENABLE ROW LEVEL SECURITY;
