-- =============================================================================
-- Ayusin · Canonical Entry ID Cutover (6-Char Crockford Base32 `id`)
-- Migration: 0005_canonical_entry_ids
-- =============================================================================

INSERT INTO public.schema_migrations (version, name)
VALUES (7, '007_canonical_entry_ids')
ON CONFLICT (version) DO NOTHING;

-- Relax legacy `report_number` and `title` NOT NULL constraints now that
-- canonical entry identity lives solely in `reports.id` and display titles
-- are derived dynamically from report attributes.
ALTER TABLE public.reports
  ALTER COLUMN report_number DROP NOT NULL,
  ALTER COLUMN title DROP NOT NULL;

-- Ensure legacy demo/dev IDs (both old rep-00* and canonical seed IDs) are purged
-- cleanly during production deployment maintenance if needed.
DELETE FROM public.fix_proofs
WHERE is_demo = TRUE
   OR report_id IN ('rep-001', 'rep-002', 'rep-003', 'rep-004', 'rep-005', 'rep-006');

DELETE FROM public.report_verifications
WHERE is_demo = TRUE
   OR report_id IN ('rep-001', 'rep-002', 'rep-003', 'rep-004', 'rep-005', 'rep-006');

DELETE FROM public.report_fix_votes
WHERE is_demo = TRUE
   OR report_id IN ('rep-001', 'rep-002', 'rep-003', 'rep-004', 'rep-005', 'rep-006');

DELETE FROM public.reports
WHERE is_demo = TRUE
   OR id IN ('rep-001', 'rep-002', 'rep-003', 'rep-004', 'rep-005', 'rep-006');
