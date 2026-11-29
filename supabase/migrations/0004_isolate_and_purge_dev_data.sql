-- =============================================================================
-- Ayusin · Production Hardening: Isolate & Purge Dev/Demo Rows & Aliases
-- Migration: 0004_isolate_and_purge_dev_data
-- =============================================================================

INSERT INTO public.schema_migrations (version, name)
VALUES (6, '006_isolate_and_purge_dev_data')
ON CONFLICT (version) DO NOTHING;

-- 1. Tag every persisted table with an environment provenance flag (`is_demo`)
--    so production builds strictly isolate and purge dev/demo artifacts without
--    affecting genuine production citizen data.
ALTER TABLE public.reports
  ADD COLUMN IF NOT EXISTS is_demo BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE public.fix_proofs
  ADD COLUMN IF NOT EXISTS is_demo BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE public.report_verifications
  ADD COLUMN IF NOT EXISTS is_demo BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE public.report_fix_votes
  ADD COLUMN IF NOT EXISTS is_demo BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE public.device_identities
  ADD COLUMN IF NOT EXISTS is_demo BOOLEAN NOT NULL DEFAULT FALSE;

CREATE INDEX IF NOT EXISTS idx_reports_prod_active
  ON public.reports (created_at DESC)
  WHERE archived_at IS NULL AND is_demo = FALSE;

CREATE INDEX IF NOT EXISTS idx_device_identities_is_demo
  ON public.device_identities (is_demo)
  WHERE is_demo = TRUE;

-- 2. Purge starter dummy records AND any manually entered dev-tagged rows/aliases
DELETE FROM public.fix_proofs
WHERE is_demo = TRUE
   OR id LIKE 'proof-rep-%'
   OR report_id IN ('rep-001', 'rep-002', 'rep-003', 'rep-004', 'rep-005', 'rep-006')
   OR report_id IN (SELECT id FROM public.reports WHERE is_demo = TRUE);

DELETE FROM public.report_verifications
WHERE is_demo = TRUE
   OR report_id IN ('rep-001', 'rep-002', 'rep-003', 'rep-004', 'rep-005', 'rep-006')
   OR report_id IN (SELECT id FROM public.reports WHERE is_demo = TRUE);

DELETE FROM public.report_fix_votes
WHERE is_demo = TRUE
   OR report_id IN ('rep-001', 'rep-002', 'rep-003', 'rep-004', 'rep-005', 'rep-006')
   OR report_id IN (SELECT id FROM public.reports WHERE is_demo = TRUE);

DELETE FROM public.reports
WHERE is_demo = TRUE
   OR id IN ('rep-001', 'rep-002', 'rep-003', 'rep-004', 'rep-005', 'rep-006');

DELETE FROM public.device_identities
WHERE is_demo = TRUE;
