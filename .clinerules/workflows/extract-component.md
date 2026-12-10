Extract the component named in my message. I may add notes
(sites to skip, constraints). Follow them.

Rules: one component, one change. No unrelated cleanup or formatting.
Never update EXISTING screenshots. If a visual test fails, fix the code.
Keep imports that are still used. No user-visible copy or behavior
changes: if sites differ in wording or behavior, exclude them and
list them as a separate fix.

PLAN MODE (no edits):
1. Read PROPOSALS.md / PROPOSALS-2.md / TRIAGE.md for this component.
   Verify every claim against the real source. List every file:line
   to change. Exclude sites that differ from the standard markup.
2. Coverage check: for each site, name the test in tests/ that
   screenshots it. List the sites with no coverage, and the states
   and viewports (desktop, mobile) needed to cover them.
3. Check for behavior screenshots can't see (ids, aria, focus,
   handlers). Propose assertions for it.
4. Propose the smallest API (props), preserving per-site differences.
5. Show props, file list, exclusions, new tests needed, and risks.
   Wait for my approval.

ACT MODE, PHASE 1: SAFETY NET (after approval)
6. Add the approved screenshot tests and assertions, following
   tests/modals.spec.ts. Create baselines ONLY for the new tests,
   on the unchanged code.
7. Run pnpm test:visual twice. Both runs must pass with no changes.
   Fix flakiness in the test (mask, mock, wait), never by loosening
   tolerance.
8. STOP. Tell me to commit the tests and baselines. Wait for "continue".

ACT MODE, PHASE 2: REFACTOR (after I say continue)
9. Write a ts-morph codemod in tools/class-audit/ for the approved
   sites. Run it.
10. Run: pnpm check && pnpm test:visual. Fix code until green.
    Do not update any screenshot.
11. Add or update the component's entry in AGENTS.md and
    components/README.md (name, file, props, when to use).
12. Report git diff --stat. Confirm no .png files changed in phase 2.
    Stop.