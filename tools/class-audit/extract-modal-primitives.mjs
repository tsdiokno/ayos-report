/**
 * Codemod: extract `ModalBody` / `ModalFooter` (TRIAGE Tier A #3, PROPOSALS-2 §1 note).
 *
 * Converts the eight scrolling body rows and the three footer rows that carry one of the
 * audited class strings into the two shared rows in `components/ModalPrimitives.tsx`.
 * Each site keeps its own padding / rhythm / tint / alignment / gap as props, so these
 * rows emit the same tokens the call sites wrote by hand — only the attribute order can
 * differ, which no stylesheet can see.
 *
 * Run from the repo root: `node tools/class-audit/extract-modal-primitives.mjs`
 *
 * ts-morph is used to *locate and verify* each site — a site that has drifted from the
 * expected string aborts the run instead of being "fixed" heuristically. The edits are
 * spliced into the raw file text by offset, because ts-morph's own text manipulation
 * re-indents inserted JSX and would silently rewrite the children of every sheet.
 *
 * Only baselined sites are listed. `ReportDetailsModal` (body + footer),
 * `AgencyContactModal` (body + footer) and `upload/UploadSuccessView` (body) have no
 * screenshot watch yet, so they are deliberately absent — their `bg-stone-100/70` tint,
 * `space-y-3.5`, `gap-2` / `py-3` footer and `ref` on the scroller arrive with their
 * own tests.
 */
import fs from 'node:fs';
import { Project, SyntaxKind, ts } from 'ts-morph';

const body = (className, props = '') => ({ tag: 'ModalBody', className, props });
const footer = (className, props = '') => ({ tag: 'ModalFooter', className, props });

const SITES = [
  {
    file: 'components/AgencyInquiryModal.tsx',
    edits: [body('overflow-y-auto p-3 sm:p-5 flex-1', 'padding="compact"')],
  },
  {
    file: 'components/AgencyLeaderboardModal.tsx',
    edits: [body('overflow-y-auto p-3 sm:p-5 flex-1', 'padding="compact"')],
  },
  {
    file: 'components/FromDevelopersModal.tsx',
    edits: [body('overflow-y-auto p-3 sm:p-5 flex-1', 'padding="compact"')],
  },
  {
    file: 'components/FaqModal.tsx',
    edits: [
      body(
        'overflow-y-auto p-3 sm:p-5 flex-1 space-y-2.5 sm:space-y-3',
        'padding="compact" space="xs"'
      ),
    ],
  },
  {
    file: 'components/InstallAppModal.tsx',
    edits: [
      body('overflow-y-auto p-4 sm:p-5 flex-1 space-y-3', 'space="sm"'),
      footer(
        'border-t border-stone-200 bg-stone-50 px-4 sm:px-5 py-3 flex items-center justify-between gap-3 shrink-0',
        'padding="compact"'
      ),
    ],
  },
  {
    file: 'components/DropPinFilterModal.tsx',
    edits: [
      body('p-4 sm:p-5 overflow-y-auto flex-1 space-y-3 bg-stone-100/60', 'space="sm" tint="muted"'),
      footer(
        'px-5 py-3.5 bg-stone-50 border-t border-stone-200 flex items-center justify-end gap-2.5 shrink-0',
        'align="end" gap="tight"'
      ),
    ],
  },
  {
    file: 'components/filter/FilterDrawerModal.tsx',
    edits: [
      body('p-4 sm:p-5 overflow-y-auto flex-1 space-y-5 bg-stone-100/60', 'space="lg" tint="muted"'),
      footer(
        'px-5 py-3.5 bg-stone-50 border-t border-stone-200 flex items-center justify-between gap-3 shrink-0'
      ),
    ],
  },
  {
    file: 'components/MarkFixedModal.tsx',
    edits: [body('p-4 sm:p-5 space-y-4 flex-1 overflow-y-auto', 'space="md"')],
  },
];

const fail = (message) => {
  throw new Error(`[modal-primitives] ${message}`);
};

const unquote = (node) => {
  const text = node.getText();
  const quoted = text.match(/^(['"])([\s\S]*)\1$/);
  return quoted ? quoted[2] : text;
};

const classNameOf = (element) => {
  const initializer = element.getAttribute('className')?.getInitializer();
  return initializer ? unquote(initializer) : null;
};

const project = new Project({
  compilerOptions: { jsx: ts.JsxEmit.Preserve, allowJs: false, noEmit: true },
});

let converted = 0;

for (const { file, edits } of SITES) {
  const source = project.addSourceFileAtPath(file);
  const original = source.getFullText();

  /** `[start, end, text]` splices applied from the end of the file backwards. */
  const splices = [];
  const needed = new Set();

  for (const { tag, className, props } of edits) {
    const matches = source
      .getDescendantsOfKind(SyntaxKind.JsxElement)
      .filter(
        (element) =>
          element.getOpeningElement().getTagNameNode().getText() === 'div' &&
          classNameOf(element.getOpeningElement()) === className
      );

    if (matches.length !== 1) {
      fail(`${file}: expected exactly one <div className="${className}">, found ${matches.length}`);
    }

    const [element] = matches;
    const opening = element.getOpeningElement();
    if (opening.getText().includes('\n')) fail(`${file}: <div> for "${className}" spans lines`);
    if (element.getClosingElement().getText() !== '</div>') {
      fail(`${file}: <div> for "${className}" does not close with </div>`);
    }

    splices.push([opening.getStart(), opening.getEnd(), props ? `<${tag} ${props}>` : `<${tag}>`]);
    splices.push([
      element.getClosingElement().getStart(),
      element.getClosingElement().getEnd(),
      `</${tag}>`,
    ]);
    needed.add(tag);
  }

  // Import the new rows from the module that already exports `ModalHeader`.
  const primitivesImport = source
    .getImportDeclarations()
    .find((declaration) => declaration.getModuleSpecifierValue().endsWith('ModalPrimitives'));
  if (!primitivesImport) fail(`${file}: no ModalPrimitives import`);

  const namedImports = primitivesImport.getNamedImports();
  const modalHeaderImport = namedImports.find((named) => named.getName() === 'ModalHeader');
  if (!modalHeaderImport) fail(`${file}: no ModalHeader import to sit next to`);

  const added = [...needed].filter(
    (name) => !namedImports.some((named) => named.getName() === name)
  );
  if (added.length > 0) {
    splices.push([modalHeaderImport.getEnd(), modalHeaderImport.getEnd(), `, ${added.join(', ')}`]);
  }

  let next = original;
  for (const [start, end, text] of splices.sort((a, b) => b[0] - a[0])) {
    next = next.slice(0, start) + text + next.slice(end);
  }
  fs.writeFileSync(file, next);

  converted += edits.length;
  console.log(
    `[modal-primitives] ${file}: ${edits
      .map((edit) => `${edit.tag}(${edit.props || 'defaults'})`)
      .join(', ')}`
  );
}

console.log(`[modal-primitives] converted ${converted} rows across ${SITES.length} files`);
