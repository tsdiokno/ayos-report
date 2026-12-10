/**
 * Codemod: extract `ModalTitle` (PROPOSALS.md §3, paired with §2).
 *
 * Converts the seven modals whose `ModalHeader` renders the byte-identical
 * `<div class="flex items-center gap-2">` + icon + `<h2 class="text-base font-bold
 * text-stone-950">` row into one `<ModalTitle icon={...}>` element, and drops the
 * `ariaLabelledBy` prop: `ModalShell` now takes the id from the title it renders.
 *
 * Run from the repo root: `node tools/class-audit/extract-modal-title.mjs`
 *
 * ts-morph is used to *locate and verify* each site — a site that has drifted from the
 * standard markup aborts the run instead of being "fixed" heuristically. The edits are
 * then spliced into the raw file text by offset, because ts-morph's own text
 * manipulation re-indents inserted JSX and would silently rewrite the title copy.
 */
import fs from 'node:fs';
import { Project, SyntaxKind, ts } from 'ts-morph';

const SITES = [
  'components/AgencyInquiryModal.tsx',
  'components/AgencyLeaderboardModal.tsx',
  'components/DropPinFilterModal.tsx',
  'components/FaqModal.tsx',
  'components/FromDevelopersModal.tsx',
  'components/InstallAppModal.tsx',
  'components/filter/FilterDrawerModal.tsx',
];

const TITLE_CLASS = 'text-base font-bold text-stone-950';
const ROW_CLASS = 'flex items-center gap-2';
const DEFAULT_ICON_TONE = 'text-yellow-600';
const ICON_BASE_CLASS = 'w-4 h-4 ';
const MAX_ONE_LINE = 100;

const fail = (message) => {
  throw new Error(`[modal-title] ${message}`);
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

for (const filePath of SITES) {
  const source = project.addSourceFileAtPath(filePath);
  const original = source.getFullText();
  const EOL = original.includes('\r\n') ? '\r\n' : '\n';

  // 1. The shell prop that becomes derived from the title.
  const shellOpening = source
    .getDescendantsOfKind(SyntaxKind.JsxOpeningElement)
    .find((element) => element.getTagNameNode().getText() === 'ModalShell');
  if (!shellOpening) fail(`${filePath}: no <ModalShell>`);

  const labelledBy = shellOpening.getAttribute('ariaLabelledBy');
  if (!labelledBy) fail(`${filePath}: <ModalShell> has no ariaLabelledBy to remove`);
  const labelledById = unquote(labelledBy.getInitializer());

  // 2. The icon + title row inside the header.
  const row = source
    .getDescendantsOfKind(SyntaxKind.JsxElement)
    .find(
      (element) =>
        element.getOpeningElement().getTagNameNode().getText() === 'div' &&
        classNameOf(element.getOpeningElement()) === ROW_CLASS
    );
  if (!row) fail(`${filePath}: no <div className="${ROW_CLASS}">`);

  const rowChildren = row.getJsxChildren().filter((child) => {
    const childText = child.getText().trim();
    return childText !== '' && !childText.startsWith('{/*');
  });
  if (rowChildren.length !== 2) fail(`${filePath}: title row has ${rowChildren.length} children, expected 2`);

  const [iconElement, titleElement] = rowChildren;
  if (!iconElement.isKind(SyntaxKind.JsxSelfClosingElement)) fail(`${filePath}: first child is not a self-closing icon`);
  if (!titleElement.isKind(SyntaxKind.JsxElement)) fail(`${filePath}: second child is not an element`);
  if (titleElement.getOpeningElement().getTagNameNode().getText() !== 'h2') {
    fail(`${filePath}: second child is not an <h2>`);
  }

  const titleOpening = titleElement.getOpeningElement();
  const titleClass = classNameOf(titleOpening);
  if (titleClass !== TITLE_CLASS) fail(`${filePath}: title className is "${titleClass}"`);

  const idAttribute = titleOpening.getAttribute('id');
  if (!idAttribute) fail(`${filePath}: <h2> has no id`);
  const titleId = unquote(idAttribute.getInitializer());
  if (titleId !== labelledById) {
    fail(`${filePath}: ariaLabelledBy "${labelledById}" and <h2 id> "${titleId}" have already drifted`);
  }

  // A self-closing element is its own opening element.
  const iconOpening = iconElement;
  const iconClass = classNameOf(iconOpening);
  if (!iconClass?.startsWith(ICON_BASE_CLASS)) fail(`${filePath}: icon className is "${iconClass}"`);
  const iconTone = iconClass.slice(ICON_BASE_CLASS.length);
  const iconName = iconOpening.getTagNameNode().getText();

  // 3. Children come from the raw source text, not the JSX text nodes: ts-morph
  //    normalises those and would eat the space in `Install {APP_NAME} as an App`.
  //    JSX renders a line break plus its indentation as one space, everything else
  //    is content, so collapse only whitespace runs that contain a newline.
  const innerText = original
    .slice(titleOpening.getEnd(), titleElement.getClosingElement().getStart())
    .replace(/[ \t]*\r?\n[ \t]*/g, ' ')
    .trim();
  if (!innerText) fail(`${filePath}: title has no text`);

  // 4. Indentation of the row being replaced (the `<div` that ModalTitle now owns).
  const rowStart = row.getStart();
  const indent = original.slice(original.lastIndexOf('\n', rowStart - 1) + 1, rowStart);

  const props = [`icon={${iconName}}`];
  if (iconTone !== DEFAULT_ICON_TONE) props.push(`iconClassName="${iconTone}"`);

  const oneLine = `<ModalTitle ${props.join(' ')}>${innerText}</ModalTitle>`;
  const replacement =
    indent.length + oneLine.length <= MAX_ONE_LINE
      ? oneLine
      : [
          '<ModalTitle',
          ...props.map((prop) => `${indent}  ${prop}`),
          `${indent}>`,
          `${indent}  ${innerText}`,
          `${indent}</ModalTitle>`,
        ].join(EOL);

  /** `[start, end, text]` splices applied from the end of the file backwards. */
  const edits = [[rowStart, row.getEnd(), replacement]];

  // 5. Drop the now-derived prop together with the line it sat on.
  const attributes = shellOpening.getAttributes();
  const labelledByIndex = attributes.findIndex((attribute) =>
    attribute.getText().startsWith('ariaLabelledBy')
  );
  if (labelledByIndex < 0) fail(`${filePath}: ariaLabelledBy disappeared before removal`);
  const previousAttribute = attributes[labelledByIndex - 1];
  edits.push([
    previousAttribute ? previousAttribute.getEnd() : attributes[labelledByIndex].getStart(),
    attributes[labelledByIndex].getEnd(),
    '',
  ]);

  // 6. Import the component from the module that already exports ModalHeader.
  const primitivesImport = source
    .getImportDeclarations()
    .find((declaration) => declaration.getModuleSpecifierValue().endsWith('ModalPrimitives'));
  if (!primitivesImport) fail(`${filePath}: no ModalPrimitives import`);
  const namedImports = primitivesImport.getNamedImports();
  if (!namedImports.some((named) => named.getName() === 'ModalTitle')) {
    const modalHeaderImport = namedImports.find((named) => named.getName() === 'ModalHeader');
    if (!modalHeaderImport) fail(`${filePath}: no ModalHeader import to sit next to`);
    edits.push([modalHeaderImport.getEnd(), modalHeaderImport.getEnd(), ', ModalTitle']);
  }

  let next = original;
  for (const [start, end, text] of edits.sort((a, b) => b[0] - a[0])) {
    next = next.slice(0, start) + text + next.slice(end);
  }
  fs.writeFileSync(filePath, next);

  console.log(
    `[modal-title] ${filePath}: icon=${iconName} tone=${iconTone} dropped ariaLabelledBy=${labelledById}` +
      ` (${replacement.includes(EOL) ? 'multiline' : 'one line'})`
  );
}

console.log(`[modal-title] converted ${SITES.length}/${SITES.length} sites`);
