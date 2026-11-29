-- =============================================================================
-- Ayusin · Supabase / PostgreSQL Initial Schema & RLS Hardening
-- Schema Version: 2
-- Run this in the Supabase SQL Editor (or via `supabase db push`).
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.schema_migrations (
  version INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.schema_migrations (version, name)
VALUES
  (1, '001_initial_legacy_bantay_to_ayusin'),
  (2, '002_normalize_reports_and_fix_proofs'),
  (3, '003_security_validation_and_bounds')
ON CONFLICT (version) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.reports (
  id TEXT PRIMARY KEY,
  schema_version INTEGER NOT NULL DEFAULT 2,
  report_number TEXT NOT NULL UNIQUE,
  title VARCHAR(140) NOT NULL,
  description VARCHAR(280),
  category TEXT NOT NULL CHECK (
    category IN (
      'roads_potholes',
      'spaghetti_wires',
      'flooding_drainage',
      'garbage_sanitation',
      'streetlights_power',
      'public_transit',
      'water_leaks',
      'sidewalk_hazards'
    )
  ),
  primary_agency TEXT NOT NULL CHECK (
    primary_agency IN (
      'DPWH',
      'MMDA',
      'LGU_BARANGAY',
      'MERALCO_COOP',
      'MWSS_WATER',
      'DOTR_LTFRB',
      'TELCO_DICT',
      'BFP_PNP'
    )
  ),
  secondary_agencies TEXT[] NOT NULL DEFAULT '{}',
  agency_rationale TEXT NOT NULL,

  -- Normalized location fields & exact map pin coordinates
  street TEXT NOT NULL,
  barangay TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL,
  province TEXT NOT NULL DEFAULT 'Metro Manila',
  region_id TEXT,
  region TEXT,
  landmark TEXT,
  latitude DOUBLE PRECISION,
  longitude DOUBLE PRECISION,

  -- Media metadata (bundled local sample path or compressed base64 <= 350KB)
  image_url TEXT NOT NULL,
  image_thumbnail_url TEXT,
  image_size_kb INTEGER NOT NULL DEFAULT 0 CHECK (image_size_kb >= 0),

  -- Raw atomic counters (source of truth for computed resolution metrics)
  verifications_count INTEGER NOT NULL DEFAULT 1 CHECK (verifications_count >= 0),
  fix_votes_count INTEGER NOT NULL DEFAULT 0 CHECK (fix_votes_count >= 0),
  fix_photos_count INTEGER NOT NULL DEFAULT 0 CHECK (fix_photos_count >= 0),

  status TEXT NOT NULL DEFAULT 'reported' CHECK (
    status IN ('reported', 'viral_neglect', 'acknowledged', 'in_progress', 'resolved')
  ),
  severity TEXT NOT NULL DEFAULT 'moderate' CHECK (
    severity IN ('critical', 'high', 'moderate')
  ),
  anonymous_alias TEXT NOT NULL,

  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  archived_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_reports_feed_active
  ON public.reports (created_at DESC)
  WHERE archived_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_reports_agency_status
  ON public.reports (primary_agency, status)
  WHERE archived_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_reports_location_city_cat
  ON public.reports (city, category)
  WHERE archived_at IS NULL;

CREATE TABLE IF NOT EXISTS public.fix_proofs (
  id TEXT PRIMARY KEY,
  schema_version INTEGER NOT NULL DEFAULT 2,
  report_id TEXT NOT NULL REFERENCES public.reports(id) ON DELETE CASCADE,
  image_url TEXT NOT NULL,
  notes TEXT,
  contributor_alias TEXT NOT NULL DEFAULT 'Anonymous Resident',
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  archived_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_fix_proofs_report_id
  ON public.fix_proofs (report_id, submitted_at DESC)
  WHERE archived_at IS NULL;

-- Idempotent per-client verification ledger ("Been Here")
CREATE TABLE IF NOT EXISTS public.report_verifications (
  report_id TEXT NOT NULL REFERENCES public.reports(id) ON DELETE CASCADE,
  client_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (report_id, client_id)
);

-- Idempotent per-client fix confirmation ledger
CREATE TABLE IF NOT EXISTS public.report_fix_votes (
  report_id TEXT NOT NULL REFERENCES public.reports(id) ON DELETE CASCADE,
  client_id TEXT NOT NULL,
  has_photo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (report_id, client_id)
);

-- =============================================================================
-- Row Level Security (RLS)
-- All tables lock down direct browser/anon PostgREST access so writes and reads
-- pass strictly through Next.js API routes (enforcing rate limits, payload caps,
-- image XSS sanitization, and mass-assignment guards) via SUPABASE_SERVICE_ROLE_KEY.
-- =============================================================================
ALTER TABLE public.schema_migrations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fix_proofs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.report_verifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.report_fix_votes ENABLE ROW LEVEL SECURITY;
