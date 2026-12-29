-- =============================================================================
-- AyosReport · Drop legacy readable identity columns (post-backfill)
-- Migration: 0019_drop_legacy_identity_columns
--
-- Apply ONLY after `scripts/backfill-identity-hash.mjs` has run and been confirmed: the
-- plaintext handles are already scrubbed and the `handle_states` rows already moved to the
-- account-keyed table. This drops the legacy readable columns and the legacy table.
--
-- `device_identities.legacy_alias_hash` is intentionally KEPT here — the temporary bridge
-- still needs it until `LEGACY_MIGRATION_SUNSET_AT` (a later migration drops it).
-- =============================================================================

INSERT INTO public.schema_migrations (version, name)
VALUES (19, '0019_drop_legacy_identity_columns')
ON CONFLICT (version) DO NOTHING;

ALTER TABLE public.device_identities DROP COLUMN IF EXISTS username;
ALTER TABLE public.device_identities DROP COLUMN IF EXISTS username_normalized;
ALTER TABLE public.device_identities DROP COLUMN IF EXISTS locked_at;

DROP INDEX IF EXISTS public.idx_device_identities_username_norm;

DROP TABLE IF EXISTS public.handle_states_legacy;
