-- =============================================================================
-- AyosReport · Authored Fix-Proof Ids
-- Migration: 0011_authored_proof_ids
--
-- Reports already carry `authored_report_ids` so a restored handle can still say
-- "You" for its own submissions without the public record naming the author.
-- Fix proofs need the same list: the UI shows "You" for a proof this device
-- uploaded and "Someone" for everyone else's, while the proof payload itself never
-- carries a handle (`lib/reportAuthorPrivacy.ts`). Low-sensitivity id list only —
-- no handles, no device keys, no moderation or CSAM data.
-- =============================================================================

INSERT INTO public.schema_migrations (version, name)
VALUES (11, '0011_authored_proof_ids')
ON CONFLICT (version) DO NOTHING;

ALTER TABLE public.handle_states
  ADD COLUMN IF NOT EXISTS authored_proof_ids JSONB NOT NULL DEFAULT '[]'::jsonb;
