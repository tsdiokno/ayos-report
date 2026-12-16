-- 0013_fix_evidence.sql
-- Extends the per-client fix confirmation ledger into the deterministic evidence ledger.
-- Tier definitions, weights and radii live in server-only code; these columns are never
-- serialized into public API payloads or feeds.

ALTER TABLE public.report_fix_votes
  ADD COLUMN IF NOT EXISTS tier SMALLINT,
  ADD COLUMN IF NOT EXISTS weight_points INTEGER,
  ADD COLUMN IF NOT EXISTS distance_m INTEGER,
  ADD COLUMN IF NOT EXISTS proof_id TEXT REFERENCES public.fix_proofs(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

-- Historical no-photo votes: T6 (remote) at 0.02 -> 2 centipoints.
UPDATE public.report_fix_votes
SET tier = 6, weight_points = 2
WHERE tier IS NULL OR weight_points IS NULL;

-- Historical photo proofs have no device key. Give each its own deterministic legacy row at
-- T2 (0.75 -> 75 centipoints) so existing in-progress reports keep photo evidence weight.
INSERT INTO public.report_fix_votes (
  report_id,
  client_id,
  has_photo,
  tier,
  weight_points,
  proof_id,
  created_at,
  updated_at
)
SELECT
  fp.report_id,
  'legacy-proof:' || fp.id,
  TRUE,
  2,
  75,
  fp.id,
  fp.submitted_at,
  fp.submitted_at
FROM public.fix_proofs fp
WHERE fp.archived_at IS NULL
ON CONFLICT (report_id, client_id) DO NOTHING;
