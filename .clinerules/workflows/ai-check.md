Run the AI guardrails for any change that touches the AI surface. The AI surface is:
lib/moderation/** (image vision, text moderation, client photo gate), lib/upstreamRetry.ts,
lib/constants.ts, lib/photoCheckBudget.ts, lib/uploadFormHelpers.ts, lib/csam/tokens.ts,
hooks/usePhotoSubmissionFlow.ts, app/api/gemini/**, and the AI test files.

PLAN MODE (no edits):
1. Run `git status --short` and `git diff --name-only` (plus any file I name). List every
   changed file that matches the AI surface above. If none match, say so and stop.
2. For each matching file, name the AI invariant it can affect: the vision ladder /
   budgets (VISION_TOTAL_BUDGET_MS, VISION_STEP_TIMEOUTS_MS, VISION_MIN_ATTEMPT_MS,
   ANALYZE_PHOTO_CLIENT_TIMEOUT_MS), the provider registry (one IMAGE_VISION_PROVIDER,
   no cross-provider fallback), the shared prompt / JSON contract / finalizer
   (visionContract.ts), the one-combined-call rule, or the clearance token / photo-check
   budget.
3. Name the tests that cover those invariants (lib/moderation/__tests__/
   aiGuardrails.test.ts + the specific suite). List any invariant with no assertion.
   Wait for my approval.

ACT MODE (after approval):
4. Run `pnpm test:ai` and `pnpm check`. Fix the CODE on any failure.
   Never weaken, skip or delete a guardrail assertion or edit a test to make it pass.
   If a deliberate constant or contract change is intended, update the comment in
   lib/constants.ts (the tuning rationale lives there) and AGENTS.md §6/§7 in the same edit.
5. Do not run pnpm test:visual for an AI-only change.
6. Report `git diff --stat` and the exact analyzer/test output. Confirm no AI test
   expectation was loosened.
