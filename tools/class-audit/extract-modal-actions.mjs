/**
 * Codemod: extract `ModalActions` (`PROPOSALS.md` §4, `PROPOSALS-2.md` §6.2).
 *
 * Converts the five body action rows that carry the audited class string into the shared
 * row in `components/ModalPrimitives.tsx`. Every call site keeps its own children — the
 * Cancel/Confirm `Button`s with their variant, size, `type`, `disabled` and per-site
 * `className` — so the emitted markup is the same `div` with the same four tokens, and
 * only the attribute order can differ, which no stylesheet can see.
 *
 * Run from the repo root: `node tools/class-audit/extract-modal-actions.mjs`
 *
 * The match is order-insensitive on purpose: `DeleteFilterPresetModal` and its three
 * siblings write `flex items-center gap-2.5 pt-1`, while `MarkFixedModal` writes
 * `pt-1 flex items-center gap-2.5`. Same token set, same computed layout.
 *
 * ts-morph is used to *locate and verify* each site — a site that has drifted (or that no
 * longer wraps exactly two `Button`s) aborts the run instead of being "fixed"
 * heuristically. The edits are spliced into the raw file text by offset, because
 * ts-morph's own text manipulation re-indents inserted JSX and would silently rewrite the
 * children of every sheet.
 *
 * `upload/LocationPermissionModal.tsx` shares the token set but is deliberately absent:
 * it has no screenshot baseline and no reachable UI path (`tests/modals.spec.ts` keeps it
 * as a `test.fixme`), so it adopts the row with its own test.
 */
import fs from 'node:fs';
import { Node, Project, SyntaxKind, ts } from 'ts-morph';

/** The row's whole class set, compared as a set: the call sites list it in two orders. */
const ROW_TOKENS = ['flex', 'items-center', 'gap-2.5', 'pt-1'];

const SITES = [
  'components/DeleteFilterPresetModal.tsx',
  'components/NearMeConsentModal.tsx',
  'components/RemoveBookmarkModal.tsx',
  'components/SaveFilterPresetModal.tsx',
  'components/MarkFixedModal.tsx',
];

const TAG = 'ModalActions';

const fail = (message) => {
  throw new Error(`[modal-actions] ${message}`);
};

const unquote = (node) => {
  const text = node.getText();
  const quoted = text.match(/^(['"])([\s\S]*)\1$/);
  return quoted ? quoted[2] : text;
};

const tokensOf = (element) => {
  const initializer = element.getOpeningElement().getAttribute('className')?.getInitializer();
  if (!initializer) return null;
  return unquote(initializer).split(/\s+/).filter(Boolean).sort();
};

const isRow = (element) =>
  tokensOf(element)?.join(' ') === [...ROW_TOKENS].sort().join(' ');

/** The `Button` elements that are *direct* children of the row, in source order. */
const buttonChildren = (element) =>
  element.getJsxChildren().filter((child) => {
    const opening = Node.isJsxElement(child)
      ? child.getOpeningElement()
      : Node.isJsxSelfClosingElement(child)
        ? child
        : null;
    return opening?.getTagNameNode().getText() === 'Button';
  });

const project = new Project({
  compilerOptions: { jsx: ts.JsxEmit.Preserve, allowJs: false, noEmit: true },
});

for (const file of SITES) {
  const source = project.addSourceFileAtPath(file);
  const original = source.getFullText();

  const matches = source
    .getDescendantsOfKind(SyntaxKind.JsxElement)
    .filter(
      (element) => element.getOpeningElement().getTagNameNode().getText() === 'div' && isRow(element)
    );

  if (matches.length !== 1) {
    fail(`${file}: expected exactly one <div className="${ROW_TOKENS.join(' ')}">, found ${matches.length}`);
  }

  const [element] = matches;
  const opening = element.getOpeningElement();
  if (opening.getText().includes('\n')) fail(`${file}: the action row's <div> spans lines`);
  if (element.getClosingElement().getText() !== '</div>') {
    fail(`${file}: the action row does not close with </div>`);
  }

  const buttons = buttonChildren(element);
  if (buttons.length !== 2) {
    fail(`${file}: expected 2 <Button> children in the action row, found ${buttons.length}`);
  }

  const primitivesImport = source
    .getImportDeclarations()
    .find((declaration) => declaration.getModuleSpecifierValue().endsWith('ModalPrimitives'));
  if (!primitivesImport) fail(`${file}: no ModalPrimitives import`);

  const namedImports = primitivesImport.getNamedImports();
  const modalHeaderImport = namedImports.find((named) => named.getName() === 'ModalHeader');
  if (!modalHeaderImport) fail(`${file}: no ModalHeader import to sit next to`);
  if (namedImports.some((named) => named.getName() === TAG)) fail(`${file}: ${TAG} already imported`);

  const splices = [
    [opening.getStart(), opening.getEnd(), `<${TAG}>`],
    [element.getClosingElement().getStart(), element.getClosingElement().getEnd(), `</${TAG}>`],
    [modalHeaderImport.getEnd(), modalHeaderImport.getEnd(), `, ${TAG}`],
  ];

  let next = original;
  for (const [start, end, text] of splices.sort((a, b) => b[0] - a[0])) {
    next = next.slice(0, start) + text + next.slice(end);
  }
  fs.writeFileSync(file, next);

  console.log(`[modal-actions] ${file}: <div className="${ROW_TOKENS.join(' ')}"> -> <${TAG}>`);
}

console.log(`[modal-actions] converted ${SITES.length} action rows`);
