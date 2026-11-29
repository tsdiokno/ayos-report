-- =============================================================================
-- Ayusin · Expand Issue Categories (15) & Nationwide Agency Buckets (10)
-- Schema Version: 5 (Migration 0007)
-- Run this in the Supabase SQL Editor (or via `supabase db push`).
-- =============================================================================

INSERT INTO public.schema_migrations (version, name)
VALUES (7, '007_expand_categories_and_agencies')
ON CONFLICT (version) DO NOTHING;

DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.reports'::regclass
      AND contype = 'c'
      AND (
        pg_get_constraintdef(oid) ILIKE '%category%'
        OR pg_get_constraintdef(oid) ILIKE '%primary_agency%'
      )
  LOOP
    EXECUTE format('ALTER TABLE public.reports DROP CONSTRAINT IF EXISTS %I', r.conname);
  END LOOP;
END $$;

ALTER TABLE public.reports
  ADD CONSTRAINT reports_category_check CHECK (
    category IN (
      'roads_potholes',
      'spaghetti_wires',
      'flooding_drainage',
      'garbage_sanitation',
      'streetlights_power',
      'public_transit',
      'water_leaks',
      'sidewalk_hazards',
      'illegal_parking_obstruction',
      'encroachment_easement',
      'traffic_signals_signs',
      'bridges_structures',
      'fallen_trees_vegetation',
      'environmental_pollution',
      'other'
    )
  ),
  ADD CONSTRAINT reports_primary_agency_check CHECK (
    primary_agency IN (
      'DPWH',
      'MMDA',
      'LGU_BARANGAY',
      'PROVINCIAL_LGU',
      'DENR_EMB',
      'MERALCO_COOP',
      'MWSS_WATER',
      'DOTR_LTFRB',
      'TELCO_DICT',
      'BFP_PNP'
    )
  );
