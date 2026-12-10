Extract the component named: (I will tell you which)

Rules: one component, one change. No unrelated cleanup or formatting.
Never update screenshots. If a visual test fails, fix the code.

PLAN MODE (no edits):
1. Read tools/class-audit/PROPOSALS.md for this component. Verify its
   claims against the real source. List every file:line you will change.
   Exclude any site that differs from the standard markup, and say why.
2. Check how the modal shell currently handles the title id and
   ariaLabelledBy. Propose the smallest API (the shell generates the
   id, so call sites don't pass one).
3. Show me the props and the file list. Wait for my approval.

ACT MODE (after I approve):
4. Write a codemod (ts-morph) that converts the approved sites. Run it.
5. Run: pnpm check && pnpm test:visual (my dev server is already running).
6. Do not convert LocationPermissionModal. It has no visual test.
7. Report git diff --stat. Stop.