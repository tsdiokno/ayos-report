/**
 * The one build identity this deployment can be told apart by.
 *
 * A copied failure report without it cannot answer the question that cost a full round trip on an
 * iPhone: *which code produced this?* A manifest missing every diagnostic a fix added reads exactly
 * like the bug surviving the fix, so a repaired client gets re-diagnosed as a broken one.
 *
 * The value is the commit short-SHA, injected at build time by CI (`NEXT_PUBLIC_BUILD_ID`, set from
 * `github.sha` in `.github/workflows/ci-deploy.yml`). Two consumers only: the `<environment build>`
 * attribute serialized by `lib/failureManifest.ts`, and `/api/health`, which CI reads after a
 * deploy. It is a version label, never an identifier of the citizen, so it is safe in both.
 *
 * The substitution has to happen in the bundler: `next.config.ts` declares the value under `env`,
 * because OpenNext's Worker never sees a build-time `process.env` at runtime — reading it live there
 * would report `dev` for every deployed build and defeat the point.
 */
export const BUILD_ID = (process.env.NEXT_PUBLIC_BUILD_ID || 'dev').trim().slice(0, 12) || 'dev';
