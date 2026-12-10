/**
 * Codemod: extract `FieldLabel` (PROPOSALS-2.md §1.1, TRIAGE.md Tier A #2).
 *
 * Converts the eight filter-drawer labels whose class string is byte-identical to one of
 * the component's two tones into a `<FieldLabel>` element. Nothing else in the audit is
 * touched: the two custom-date labels (`text-stone-600`, only rendered for
 * `datePreset === 'custom'`) and the four form-modal labels (different tone, no `block`,
 * inline `(Optional)` hint spans) stay hand-written by design.
 *
 * Run from the repo root: `node tools/class-audit/extract-field-label.mjs`
 *
 * ts-morph is used to *locate and verify* each site — a site that has drifted from the
 * standard markup, or a label that would silently pick up the wrong tone, aborts the run
 * instead of being "fixed" heuristically. The edits are then spliced into the raw file
 * text by offset, because ts-morph's own text manipulation re-indents inserted JSX.
 */
import fs from 'node:fs';
import { Project, SyntaxKind, ts } from 'ts-morph';

const FIELD_CLASS = 'block text-[11px] font-bold text-stone-700 mb-1';
const GROUP_CLASS = 'block text-xs font-bold text-stone-900';

/**
 * The approved sites, in document order. `untouchedLabels` is the number of `<label>`
 * elements the file must still contain afterwards: those are labels the codemod is NOT
 * allowed to adopt, so a mismatch means the file grew a site the audit did not review.
 */
const SITES = [
  {
    file: 'components/filter/FilterDrawerModal.tsx',
    labels: [
      { text: 'Status', tone: 'group' },
      { text: 'Sort Order', tone: 'group' },
      { text: 'Date Range', tone: 'group' },
      { text: 'Issue Category', tone: 'field' },
      { text: 'Concerned Agency', tone: 'field' },
    ],
    untouchedLabels: 2,
  },
  {
    file: 'components/filter/FilterDrawerLocationSection.tsx',
    labels: [
      { text: 'Region', tone: 'field' },
      { text: 'City / Municipality', tone: 'field' },
      { text: 'Barangay', tone: 'field' },
    ],
    untouchedLabels: 0,
  },
];

const TONE_OF_CLASS = {
  [FIELD_CLASS]: 'field',
  [GROUP_CLASS]: 'group',
};

const MAX_ONE_LINE = 100;

const fail = (message) => {
  throw new Error(`[field-label] ${message}`);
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

for (const site of SITES) {
  const source = project.addSourceFileAtPath(site.file);
  const original = source.getFullText();
  const EOL = original.includes('\r\n') ? '\r\n' : '\n';

  const allLabels = source
    .getDescendantsOfKind(SyntaxKind.JsxElement)
    .filter((element) => element.getOpeningElement().getTagNameNode().getText() === 'label');

  const candidates = allLabels.filter((element) => {
    const className = classNameOf(element.getOpeningElement());
    return className !== null && className in TONE_OF_CLASS;
  });
  const untouched = allLabels.length - candidates.length;

  if (untouched !== site.untouchedLabels) {
    fail(
      `${site.file}: ${untouched} non-standard <label> elements, expected ${site.untouchedLabels}` +
        ' — a site the audit did not review has appeared'
    );
  }
  if (candidates.length !== site.labels.length) {
    fail(`${site.file}: ${candidates.length} adoptable labels, expected ${site.labels.length}`);
  }

  /** `[start, end, text]` splices applied from the end of the file backwards. */
  const edits = [];

  candidates.forEach((element, index) => {
    const expected = site.labels[index];
    const opening = element.getOpeningElement();
    const tone = TONE_OF_CLASS[classNameOf(opening)];
    if (tone !== expected.tone) {
      fail(`${site.file}#${index}: "${expected.text}" is tone=${tone}, expected ${expected.tone}`);
    }
    // A label carrying `htmlFor`, `id` or any other attribute is not the bare markup this
    // component renders — adopting it would drop the association.
    if (opening.getAttributes().length !== 1) {
      fail(`${site.file}#${index}: label has attributes beyond className`);
    }

    // Children come from the raw source text: JSX renders a line break plus its indentation
    // as one space, so collapse only whitespace runs that contain a newline.
    const innerText = original
      .slice(opening.getEnd(), element.getClosingElement().getStart())
      .replace(/[ \t]*\r?\n[ \t]*/g, ' ')
      .trim();
    if (innerText !== expected.text) {
      fail(`${site.file}#${index}: label text is "${innerText}", expected "${expected.text}"`);
    }

    const start = element.getStart();
    const indent = original.slice(original.lastIndexOf('\n', start - 1) + 1, start);
    const oneliner = `<FieldLabel${tone === 'group' ? ` tone="${tone}"` : ''}>${innerText}</FieldLabel>`;
    const replacement =
      indent.length + oneliner.length <= MAX_ONE_LINE
        ? oneliner
        : [
            '<FieldLabel',
            ...(tone === 'group' ? [`${indent}  tone="${tone}"`] : []),
            `${indent}>`,
            `${indent}  ${innerText}`,
            `${indent}</FieldLabel>`,
          ].join(EOL);

    edits.push([start, element.getEnd(), replacement]);
    console.log(`[field-label] ${site.file}#${index}: ${expected.text} → tone=${tone}`);
  });

  // Import the component at the end of the import block, above the component body.
  const imports = source.getImportDeclarations();
  const lastImport = imports[imports.length - 1];
  if (!lastImport) fail(`${site.file}: no imports to anchor the FieldLabel import`);
  edits.push([
    lastImport.getEnd(),
    lastImport.getEnd(),
    `${EOL}import { FieldLabel } from '../FieldLabel';`,
  ]);

  let next = original;
  for (const [start, end, text] of edits.sort((a, b) => b[0] - a[0])) {
    next = next.slice(0, start) + text + next.slice(end);
  }
  fs.writeFileSync(site.file, next);

  converted += candidates.length;
  console.log(
    `[field-label] ${site.file}: adopted ${candidates.length}, left ${untouched} hand-written`
  );
}

console.log(`[field-label] converted ${converted} sites`);

