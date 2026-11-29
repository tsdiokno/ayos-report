-- =============================================================================
-- Migration 0008: Developer-Only CSAM 451 Incidents & Legal Preservation Log
-- Supports RA 11930, RA 10175 Sec. 13 (6-month retention), and RA 9775.
-- RLS enabled with ZERO public policies (accessible strictly via service_role).
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.csam_incidents (
  incident_id TEXT PRIMARY KEY,
  trigger_source TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'quarantined_and_preserved',
  detected_at_utc TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  detected_at_pht TEXT NOT NULL,
  preservation_expires_at_utc TIMESTAMPTZ NOT NULL,
  report_id TEXT,
  proof_id TEXT,
  r2_public_key TEXT,
  quarantine_key TEXT,
  sha256_digest TEXT,
  sha512_digest TEXT,
  content_length_bytes INTEGER NOT NULL DEFAULT 0,
  mime_type TEXT NOT NULL DEFAULT 'image/webp',
  uploader_device_id TEXT,
  uploader_alias TEXT,
  ip_hash TEXT,
  network_metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  chain_of_custody JSONB NOT NULL DEFAULT '[]'::jsonb,
  legal_manifest_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  incident_report_markdown TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_csam_incidents_detected_at
  ON public.csam_incidents (detected_at_utc DESC);

CREATE INDEX IF NOT EXISTS idx_csam_incidents_r2_key
  ON public.csam_incidents (r2_public_key);

ALTER TABLE public.csam_incidents ENABLE ROW LEVEL SECURITY;

INSERT INTO public.schema_migrations (version, name)
VALUES (8, '0008_csam_incidents')
ON CONFLICT (version) DO NOTHING;
