-- =============================================================================
-- Ayusin · Viral-Spike Hardening, Multi-Photo Byte Tracking & Compaction
-- Schema Version: 4 (Migration 0006)
-- Run this in the Supabase SQL Editor (or via `supabase db push`).
-- =============================================================================

INSERT INTO public.schema_migrations (version, name)
VALUES (6, '006_viral_hardening')
ON CONFLICT (version) DO NOTHING;

ALTER TABLE public.reports
  ADD COLUMN IF NOT EXISTS secondary_image_url TEXT,
  ADD COLUMN IF NOT EXISTS image_bytes INTEGER NOT NULL DEFAULT 0 CHECK (image_bytes >= 0),
  ADD COLUMN IF NOT EXISTS resolved_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS compacted_at TIMESTAMPTZ;

ALTER TABLE public.fix_proofs
  ADD COLUMN IF NOT EXISTS image_bytes INTEGER NOT NULL DEFAULT 0 CHECK (image_bytes >= 0),
  ADD COLUMN IF NOT EXISTS compacted_at TIMESTAMPTZ;

-- Backfill resolved_at for any already-resolved reports so 90-day archival compaction is accurate
UPDATE public.reports
SET resolved_at = COALESCE(resolved_at, updated_at, created_at)
WHERE status = 'resolved'
  AND resolved_at IS NULL;

-- Backfill approximate image_bytes from legacy image_size_kb when image_bytes = 0
UPDATE public.reports
SET image_bytes = image_size_kb * 1024
WHERE image_bytes = 0
  AND image_size_kb > 0;

CREATE INDEX IF NOT EXISTS idx_reports_compaction_pending
  ON public.reports (resolved_at ASC)
  WHERE status = 'resolved'
    AND compacted_at IS NULL
    AND archived_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_fix_proofs_compaction_pending
  ON public.fix_proofs (submitted_at ASC)
  WHERE compacted_at IS NULL
    AND archived_at IS NULL;

-- Runtime quota overrides (instant scaling without code edits or redeployment)
CREATE TABLE IF NOT EXISTS public.system_config (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.system_config ENABLE ROW LEVEL SECURITY;

-- Persistent 24-hour IP submission ledger (salted SHA-256 hashes only, zero raw IP PII)
CREATE TABLE IF NOT EXISTS public.ip_submission_ledger (
  id BIGSERIAL PRIMARY KEY,
  ip_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ip_submission_ledger_hash_created
  ON public.ip_submission_ledger (ip_hash, created_at DESC);

ALTER TABLE public.ip_submission_ledger ENABLE ROW LEVEL SECURITY;
