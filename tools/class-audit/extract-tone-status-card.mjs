/**
 * Codemod: extract `ToneStatusCard` (PROPOSALS-2.md §3.1, TRIAGE.md Tier B #2).
 *
 * Converts the two status cards whose whole shell is the standard one — `p-3 rounded-xl border
 * text-xs` + one `space-y-*` + the site's own tone triple. Everything else in the audit stays
 * where it is:
 *
 * - `components/upload/LocationSummaryCard.tsx` and `components/UploadModal.tsx` (the description
 *   card) — their root carries `shadow-2xs` and **no** `text-xs` (their children own their sizes),
 *   so folding them in would need a second prop whose only proof would be a site no test can
 *   photograph.
 * - `components/upload/DuplicateMatchBanner.tsx` — a heavier frame (`border-2 border-yellow-400`,
 *   `p-3 sm:p-3.5`, `space-y-2.5`) around a whole `ReportCard`.
 * - `components/BlameDashboard.tsx` (escalation note) — a hint callout (`border-0`,
 *   `rounded-none sm:rounded-xl`, `p-4`, flex row), not a status card.
 *
 * The tone triples are **not** normalised: `toneClassName` receives each site's own string
 * verbatim, so the `-200`/`-800` fix banner and the `-300`/`-900` fix-pin card both survive.
 *
 * Run from the repo root: `node tools/class-audit/extract-tone-status-card.mjs`
 *
 * ts-morph locates and *verifies* each site — a card whose class set has drifted, whose tag
 * changed, whose extra attributes appeared or whose title row is no longer a single `font-bold`
 * div aborts the run instead of being "fixed" heuristically. The edits are spliced into the raw
 * file text by offset, because ts-morph's own text manipulation re-indents inserted JSX.
 */
import fs from 'node:fs';
import { Project, SyntaxKind, ts } from 'ts-morph';

const SITES = [
  {
    file: 'components/fix/FixLikelihoodBanner.tsx',
    importPath: '../ToneStatusCard',
    /** The literal class tokens of the shell, minus the `${...}` hole. */
    tokens: ['p-3', 'rounded-xl', 'border', 'text-xs', 'space-y-1.5'],
    /** Trailing tokens the site passes through `className`. */
    tail: 'transition-colors',
    /** `null` leaves the component's `space-y-1.5` default in place. */
    spaceProp: null,
    /** The banner's header row and reasons row are children, not a `title`. */
    titleFromChild: false,
  },
  {
    file: 'components/MarkFixedModal.tsx',
    importPath: './ToneStatusCard',
    tokens: ['p-3', 'rounded-xl', 'border', 'text-xs', 'space-y-1'],
    tail: '',
    spaceProp: 'tight',
    /** One bold line + one helper paragraph. */
    titleFromChild: true,
  },
];

const fail = (message) => {
  throw new Error(`[tone-status-card] ${message}`);
};

const tokens = (value) => value.split(/\s+/).filter(Boolean);

const sortedKey = (value) => tokens(value).sort().join(' ');

/** The `className` template with every `${...}` hole blanked, so its literal tokens can be pinned. */
const literalClassOf = (opening) => {
  const attribute = opening.getAttribute('className');
  const initializer = attribute?.getInitializer();
  if (!initializer || initializer.getKind() !== SyntaxKind.JsxExpression) return null;
  const expression = initializer.getExpression();
  if (!expression || expression.getKind() !== SyntaxKind.TemplateExpression) return null;
  const raw = initializer.getText();
  const quoted = raw.slice(1, -1);
  if (!quoted.startsWith('`') || !quoted.endsWith('`')) return null;
  const inner = quoted.slice(1, -1);
  return { literal: inner.replace(/\$\{[^}]*\}/g, ' '), inner };
};

/** The single `${...}` hole of a two-part template literal. */
const holeOf = (inner) => {
  const start = inner.indexOf('${');
  if (start < 0) fail('className template has no ${...} hole');
  const end = inner.lastIndexOf('}');
  if (end <= start) fail('className template hole is unterminated');
  return inner.slice(start + 2, end);
};

/**
 * Emits `name={expr}` on one line, or `name={` / `<first line>` / `<rest verbatim>` / `}` when the
 * expression is already multi-line. The rest keeps its own indentation, which is what makes the
 * relocated ternary read as if it had been written there.
 */
const prop = (name, expressionText, indent) => {
  const lines = expressionText
    .split('\n')
    .map((line) => line.trimEnd())
    .filter((line, index, all) => !(line.trim() === '' && (index === 0 || index === all.length - 1)));
  if (lines.length === 1) return `${indent}${name}={${lines[0].trim()}}`;
  return [`${indent}${name}={`, `${indent}  ${lines[0].trim()}`, ...lines.slice(1), `${indent}}`].join(
    '\n'
  );
};


const project = new Project({
  compilerOptions: { jsx: ts.JsxEmit.Preserve, allowJs: false, noEmit: true },
});

let converted = 0;

for (const site of SITES) {
  const source = project.addSourceFileAtPath(site.file);
  const original = source.getFullText();
  const EOL = original.includes('\r\n') ? '\r\n' : '\n';
  const eol = (value) => value.replace(/\n/g, EOL);

  if (original.includes(`from '${site.importPath}'`)) {
    fail(`${site.file}: already imports ToneStatusCard — run the codemod on the original only`);
  }

  const elements = source.getDescendantsOfKind(SyntaxKind.JsxElement).filter((element) => {
    const opening = element.getOpeningElement();
    if (opening.getTagNameNode().getText() !== 'div') return false;
    const info = literalClassOf(opening);
    if (!info) return false;
    const present = new Set(tokens(info.literal));
    return present.has('p-3') && present.has('rounded-xl') && present.has('border');
  });

  if (elements.length !== 1) {
    fail(`${site.file}: ${elements.length} tone cards, expected 1 — the file drifted`);
  }

  const element = elements[0];
  const opening = element.getOpeningElement();
  const closing = element.getClosingElement();
  if (!closing) fail(`${site.file}: card is self-closing`);

  // Every attribute this codemod does not carry over explicitly would be dropped.
  for (const attribute of opening.getAttributes()) {
    const name = attribute.getNameNode().getText();
    if (name !== 'className') fail(`${site.file}: unlisted attribute "${name}" would be dropped`);
  }

  const info = literalClassOf(opening);
  const expected = [...site.tokens, ...tokens(site.tail)];
  if (sortedKey(info.literal) !== sortedKey(expected.join(' '))) {
    fail(
      `${site.file}: shell is "${sortedKey(info.literal)}", expected "${sortedKey(expected.join(' '))}"`
    );
  }

  const jsxChildren = element
    .getJsxChildren()
    .filter((child) => child.getKind() === SyntaxKind.JsxElement);

  if (site.titleFromChild) {
    if (jsxChildren.length !== 2) {
      fail(`${site.file}: expected a title row plus one helper row, found ${jsxChildren.length}`);
    }
    const titleOpening = jsxChildren[0].getOpeningElement();
    if (
      titleOpening.getTagNameNode().getText() !== 'div' ||
      titleOpening.getAttributes().length !== 1 ||
      titleOpening.getAttribute('className')?.getInitializer()?.getText() !== '"font-bold"'
    ) {
      fail(`${site.file}: the title row is no longer a single <div className="font-bold">`);
    }
  } else if (jsxChildren.length !== 1) {
    fail(`${site.file}: expected one child row, found ${jsxChildren.length}`);
  }

  const lineStart = original.lastIndexOf(EOL, opening.getStart()) + EOL.length;
  const indent = ' '.repeat(opening.getStart() - lineStart);
  const propsIndent = `${indent}  `;

  const attributes = [
    prop('toneClassName', holeOf(info.inner), propsIndent),
    site.spaceProp ? `${propsIndent}space="${site.spaceProp}"` : null,
    site.tail ? `${propsIndent}className="${site.tail}"` : null,
  ].filter(Boolean);

  /** `[start, end, text]` splices applied from the end of the file backwards. */
  const edits = [];

  if (site.titleFromChild) {
    const titleRow = jsxChildren[0];
    const titleText = titleRow.getText();
    const inner = titleText.slice(
      titleRow.getOpeningElement().getEnd() - titleRow.getStart(),
      titleRow.getClosingElement().getStart() - titleRow.getStart()
    );
    const trimmed = inner.trim();
    if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) {
      fail(`${site.file}: the title row is not a single expression`);
    }
    attributes.push(prop('title', trimmed.slice(1, -1), propsIndent));

    // Drop the whole `<div className="font-bold">…</div>` line, indentation and newline included.
    const rowStart = original.lastIndexOf(EOL, titleRow.getStart()) + EOL.length;
    const rowEnd = original.indexOf(EOL, titleRow.getEnd()) + EOL.length;
    const removed = original.slice(rowStart, rowEnd);
    if (
      !removed.trimStart().startsWith('<div className="font-bold">') ||
      !removed.trimEnd().endsWith('</div>')
    ) {
      fail(`${site.file}: the title row does not occupy a whole line`);
    }
    edits.push([rowStart, rowEnd, '']);
  }

  edits.push([
    opening.getStart(),
    opening.getEnd(),
    eol(`<ToneStatusCard\n${attributes.join('\n')}\n${indent}>`),
  ]);
  edits.push([closing.getStart(), closing.getEnd(), '</ToneStatusCard>']);

  const imports = source.getImportDeclarations();
  const lastImport = imports[imports.length - 1];
  if (!lastImport) fail(`${site.file}: no imports to anchor the ToneStatusCard import`);
  edits.push([
    lastImport.getEnd(),
    lastImport.getEnd(),
    `${EOL}import { ToneStatusCard } from '${site.importPath}';`,
  ]);

  let next = original;
  for (const [start, end, text] of edits.sort((a, b) => b[0] - a[0])) {
    next = next.slice(0, start) + text + next.slice(end);
  }
  fs.writeFileSync(site.file, next);

  converted += 1;
  console.log(
    `[tone-status-card] ${site.file}: <div> → <ToneStatusCard>` +
      `${site.spaceProp ? ` space=${site.spaceProp}` : ''}` +
      `${site.tail ? ` className="${site.tail}"` : ''}` +
      `${site.titleFromChild ? ' + title' : ''}`
  );
}

console.log(`[tone-status-card] converted ${converted} sites`);
