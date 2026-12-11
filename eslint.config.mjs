import { defineConfig } from "eslint/config";
import next from "eslint-config-next";

/** Source roots that render JSX. `lib/` holds no JSX, so it is out of scope. */
const JSX_FILES = ["app/**/*.{ts,tsx}", "components/**/*.tsx", "hooks/**/*.{ts,tsx}"];

export default defineConfig([
  {
    ignores: [".next/**", ".next-dev/**", ".open-next/**", ".civicreporter-db/**"],
  },
  {
    extends: [...next],
  },
  {
    // Nudges, not gates: every rule here is `warn` while the sites are migrated.
    // One `no-restricted-syntax` entry, not one per rule — flat config merges `rules`
    // per rule name (last wins), so four entries would leave only the last selector live.
    files: JSX_FILES,
    // `Button.tsx` owns the one `<button>` in the app; flagging it would be circular.
    // `ModalPrimitives.tsx` needs no entry: its `<h2>` is the component, and the h2
    // selector only matches an h2 *inside* a `ModalShell` call site.
    ignores: ["components/Button.tsx"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: "JSXElement[openingElement.name.name='button']",
          message: "Use <Button> from components/Button",
        },
        {
          // Anchored on purpose: an unanchored substring also hits `text-sm sm:text-base …`,
          // where `text-base` is the tail of the `sm:` variant, not the title's own class.
          // Scoped to a `ModalShell` subtree: a page-level section heading is not a modal title.
          selector:
            "JSXElement[openingElement.name.name='ModalShell'] JSXElement[openingElement.name.name='h2'] > JSXOpeningElement > JSXAttribute[name.name='className'][value.value=/^text-base font-bold text-stone-950/]",
          message: "Use <ModalTitle>",
        },
        {
          // `ModalTitle` registers its own id with `ModalShell`, so a call site cannot
          // keep an explicit label in sync with a title it also renders.
          selector:
            "JSXElement[openingElement.name.name='ModalShell']:has(JSXIdentifier[name='ModalTitle']) JSXAttribute[name.name='ariaLabelledBy']",
          message: "ModalTitle wires the label itself",
        },
      ],
    },
  },
]);
