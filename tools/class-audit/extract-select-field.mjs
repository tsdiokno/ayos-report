/**
 * Codemod: extract `SelectField` (PROPOSALS-2.md §1.2, TRIAGE.md Tier A #1).
 *
 * Converts the five filter-drawer selects whose class string is byte-identical to one of the
 * component's two variants into a `<SelectField>` element. Nothing else in the audit is
 * touched: the two compact `UploadModal` selects (h-9, `font-medium`, no focus ring) and the
 * two leading-icon selects (`FilterBar`, `ActivityHub`) are a different control and stay
 * hand-written by design.
 *
 * Run from the repo root: `node tools/class-audit/extract-select-field.mjs`
 *
 * ts-morph is used to *locate and verify* each site — a site that has drifted from the
 * standard markup, a select whose `value` binding is not the one the audit reviewed, or an
 * option list that would be dropped aborts the run instead of being "fixed" heuristically.
 * The edits are then spliced into the raw file text by offset, because ts-morph's own text
 * manipulation re-indents inserted JSX and would silently rewrite the option list.
 */
import fs from 'node:fs';
import { Project, SyntaxKind, ts } from 'ts-morph';

const BASE_CLASS =
  'w-full h-11 px-3 filter-control-text bg-stone-50 border border-stone-200 rounded-xl text-stone-950 focus:outline-none focus:border-yellow-400 transition-colors';
const DISABLED_CLASS = 'disabled:opacity-40 disabled:bg-stone-100';

/**
 * The approved sites, in document order. `selects` is the whole `<select>` inventory of the
 * file: any extra one means the file grew a site the audit did not review.
 */
const SITES = [
  {
    file: 'components/filter/FilterDrawerLocationSection.tsx',
    selects: [
      { value: 'selectedRegion', className: BASE_CLASS },
      { value: 'selectedCity', className: BASE_CLASS },
      { value: 'selectedBarangay', className: `${BASE_CLASS} ${DISABLED_CLASS}` },
    ],
  },
  {
    file: 'components/filter/FilterDrawerModal.tsx',
    selects: [
      { value: 'selectedCategory', className: BASE_CLASS },
      { value: 'selectedAgency', className: BASE_CLASS },
    ],
  },
];

const fail = (message) => {
  throw new Error(`[select-field] ${message}`);
};

const unquote = (node) => {
  const text = node.getText();
  const quoted = text.match(/^(['"])([\s\S]*)\1$/);
  return quoted ? quoted[2] : text;
};

/** `{selectedRegion}` → `selectedRegion`; a bare string initializer keeps its text. */
const initializerText = (attribute) => {
  const initializer = attribute.getInitializer();
  if (!initializer) return null;
  return unquote(initializer).replace(/^\{([\s\S]*)\}$/, '$1').trim();
};

const project = new Project({
  compilerOptions: { jsx: ts.JsxEmit.Preserve, allowJs: false, noEmit: true },
});

let converted = 0;

for (const site of SITES) {
  const source = project.addSourceFileAtPath(site.file);
  const original = source.getFullText();
  const EOL = original.includes('\r\n') ? '\r\n' : '\n';

  if (
    source
      .getDescendantsOfKind(SyntaxKind.JsxSelfClosingElement)
      .some((element) => element.getTagNameNode().getText() === 'select')
  ) {
    fail(`${site.file}: self-closing <select> elements are not the markup this codemod knows`);
  }

  const selects = source
    .getDescendantsOfKind(SyntaxKind.JsxElement)
    .filter((element) => element.getOpeningElement().getTagNameNode().getText() === 'select');

  if (selects.length !== site.selects.length) {
    fail(`${site.file}: ${selects.length} <select> elements, expected ${site.selects.length}`);
  }

  /** `[start, end, text]` splices applied from the end of the file backwards. */
  const edits = [];

  selects.forEach((element, index) => {
    const expected = site.selects[index];
    const opening = element.getOpeningElement();
    const attributes = opening.getAttributes();

    const classNameAttribute = opening.getAttribute('className');
    if (!classNameAttribute) fail(`${site.file}#${index}: select has no className`);
    const className = unquote(classNameAttribute.getInitializer());
    if (className !== expected.className) {
      fail(`${site.file}#${index}: className drifted from the audited string:\n  ${className}`);
    }

    const valueAttribute = opening.getAttribute('value');
    if (!valueAttribute) fail(`${site.file}#${index}: select has no value`);
    if (initializerText(valueAttribute) !== expected.value) {
      fail(
        `${site.file}#${index}: value bound to ${initializerText(valueAttribute)}, expected ${expected.value}`
      );
    }

    // Only `value`, `onChange`, `disabled` and `className` are allowed: anything else (an
    // id, an aria-* hook, a ref) would be dropped by the rewrite below.
    const known = new Set(['value', 'onChange', 'disabled', 'className']);
    for (const attribute of attributes) {
      const name = attribute.getNameNode().getText();
      if (!known.has(name)) fail(`${site.file}#${index}: unexpected attribute "${name}"`);
    }

    if (element.getClosingElement().getTagNameNode().getText() !== 'select') {
      fail(`${site.file}#${index}: closing tag does not match the opening tag`);
    }

    // Both tag names.
    edits.push([
      opening.getTagNameNode().getStart(),
      opening.getTagNameNode().getEnd(),
      'SelectField',
    ]);
    edits.push([
      element.getClosingElement().getTagNameNode().getStart(),
      element.getClosingElement().getTagNameNode().getEnd(),
      'SelectField',
    ]);

    // The `className` attribute plus the whitespace that separated it, so no blank line or
    // stray indent is left behind. Every approved site declares it last.
    const attributeIndex = attributes.indexOf(classNameAttribute);
    let start = classNameAttribute.getStart();
    let end = classNameAttribute.getEnd();
    if (attributeIndex === attributes.length - 1) {
      while (start > 0 && /\s/.test(original[start - 1])) start -= 1;
    } else {
      while (end < original.length && /\s/.test(original[end])) end += 1;
    }
    edits.push([start, end, '']);

    console.log(`[select-field] ${site.file}#${index}: ${expected.value} → <SelectField>`);
  });

  // Import the component at the end of the import block, above the component body.
  if (
    source.getImportDeclaration(
      (declaration) => declaration.getModuleSpecifierValue() === '../SelectField'
    )
  ) {
    fail(`${site.file}: already imports SelectField`);
  }
  const imports = source.getImportDeclarations();
  const lastImport = imports[imports.length - 1];
  if (!lastImport) fail(`${site.file}: no imports to anchor the SelectField import`);
  edits.push([
    lastImport.getEnd(),
    lastImport.getEnd(),
    `${EOL}import { SelectField } from '../SelectField';`,
  ]);

  let next = original;
  for (const [start, end, text] of edits.sort((a, b) => b[0] - a[0])) {
    next = next.slice(0, start) + text + next.slice(end);
  }
  fs.writeFileSync(site.file, next);

  converted += selects.length;
  console.log(`[select-field] ${site.file}: adopted ${selects.length}`);
}

console.log(`[select-field] converted ${converted} sites`);
