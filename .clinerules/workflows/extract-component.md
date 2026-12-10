Extract the component named in my message. I may add extra notes
(sites to skip, constraints). Follow them.

Rules: one component, one change. No unrelated cleanup or formatting.
Never update screenshots. If a visual test fails, fix the code.
Keep existing imports that are still used (e.g. icons passed as props).

PLAN MODE (no edits):
1. Read tools/class-audit/PROPOSALS.md for this component. Verify each
   claim against the real source. List every file:line you will change.
   Exclude any site that differs from the standard markup, and say why.
2. Exclude any site with no visual test coverage in
   tests/modals.spec.ts (or other visual tests), unless I say otherwise.
   List them.
3. Check whether the change affects behavior that screenshots can't see
   (ids, aria attributes, focus, event handlers, props passed through).
   If so, propose a test or assertion for it, to be added and passing
   on the UNCHANGED code before refactoring.
4. Propose the smallest API (props), preserving per-site differences
   exactly so rendered output stays identical.
5. Show the props, file list, exclusions, and risks. Wait for approval.

ACT MODE (after I approve):
6. Add any approved new assertions first. Confirm they pass on
   unchanged code.
7. Write a codemod (ts-morph) in tools/class-audit/ that converts only
   the approved sites. Run it.
8. Run: pnpm check && pnpm test:visual (my dev server is already running).
9. Report git diff --stat. Confirm no .png snapshot files changed. Stop.