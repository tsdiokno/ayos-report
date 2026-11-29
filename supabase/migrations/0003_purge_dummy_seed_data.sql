-- =============================================================================
-- Ayusin · Deployment Cleanup: Purge Starter Dummy Seed Content
-- Migration: 0003_purge_dummy_seed_data
-- =============================================================================

INSERT INTO public.schema_migrations (version, name)
VALUES (5, '005_purge_dummy_seed_data')
ON CONFLICT (version) DO NOTHING;

DELETE FROM public.fix_proofs
WHERE id LIKE 'proof-rep-%'
   OR report_id IN ('rep-001', 'rep-002', 'rep-003', 'rep-004', 'rep-005', 'rep-006');

DELETE FROM public.report_verifications
WHERE report_id IN ('rep-001', 'rep-002', 'rep-003', 'rep-004', 'rep-005', 'rep-006');

DELETE FROM public.report_fix_votes
WHERE report_id IN ('rep-001', 'rep-002', 'rep-003', 'rep-004', 'rep-005', 'rep-006');

DELETE FROM public.reports
WHERE id IN ('rep-001', 'rep-002', 'rep-003', 'rep-004', 'rep-005', 'rep-006');
