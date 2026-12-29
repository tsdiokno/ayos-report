-- =============================================================================
-- AyosReport · Drop the temporary legacy-alias bridge column (post-sunset)
-- Migration: 0020_drop_legacy_alias_hash
--
-- Applied after `LEGACY_MIGRATION_SUNSET_AT`: the legacy-handle bridge endpoint and UI are
-- removed in the same release, so the temporary `legacy_alias_hash` column can go.
-- =============================================================================

INSERT INTO public.schema_migrations (version, name)
VALUES (20, '0020_drop_legacy_alias_hash')
ON CONFLICT (version) DO NOTHING;

DROP INDEX IF EXISTS public.idx_device_identities_legacy_alias_hash;

ALTER TABLE public.device_identities DROP COLUMN IF EXISTS legacy_alias_hash;
