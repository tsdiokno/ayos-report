/**
 * Codemod: extract `StatusPill` (PROPOSALS-2.md §6.3, TRIAGE.md Tier B #3).
 *
 * Converts the six read-only tonal labels whose whole box is `px-2 py-0.5` + one tone, size,
 * radius and weight. Everything the audit listed as "unsure" stays out of this change:
 *
 * - `components/FilterBar.tsx` active-filter counter — a fixed `h-5`/`px-1`/`min-w-[20px]`
 *   centred count on `.filter-control-text`, not a tonal label; adopting it would need
 *   overrides that erase the shared API.
 * - `components/LocationMapPicker.tsx` guidance bar and `components/map/MapGestureHint.tsx`
 *   — pointer-events hint chips with a different role.
 * - `components/filter/FilterChip.tsx` — the interactive sibling; it owns a remove button.
 *
 * The three sizes and two radii in use are **not** normalised: `size`, `radius` and `weight`
 * are props, and each site keeps its own value. `FixedStatusPill` stays a wrapper so none of its
 * four call sites moves in this change.
 *
 * Run from the repo root: `node tools/class-audit/extract-status-pill.mjs`
 *
 * ts-morph locates and *verifies* every site — the tag, the whole literal class token set, the
 * single `${...}` hole and the icon child. A site whose markup drifted aborts the run instead of
 * being rewritten heuristically. Edits are spliced into the raw file text by offset, because
 * ts-morph's own text manipulation re-indents inserted JSX.
 */
import fs from 'node:fs';
import { Project, SyntaxKind, ts } from 'ts-morph';

const fail = (message) => {
  throw new Error(`[status-pill] ${message}`);
};

const tokens = (value) => value.split(/\s+/).filter(Boolean);
const sortedKey = (value) => tokens(value).sort().join(' ');

/** The `className` initializer, static or template, with every `${...}` hole blanked. */
const classInfo = (opening) => {
  const attribute = opening.getAttribute('className');
  const initializer = attribute?.getInitializer();
  if (!initializer) return null;
  if (initializer.getKind() === SyntaxKind.StringLiteral) {
    return { literal: initializer.getLiteralText(), hole: null };
  }
  if (initializer.getKind() !== SyntaxKind.JsxExpression) return null;
  const expression = initializer.getExpression();
  if (!expression) return null;
  if (expression.getKind() === SyntaxKind.NoSubstitutionTemplateLiteral) {
    return { literal: expression.getLiteralText(), hole: null };
  }
  if (expression.getKind() !== SyntaxKind.TemplateExpression) return null;
  const inner = expression.getText().slice(1, -1);
  const start = inner.indexOf('${');
  if (start < 0) fail('className template has no ${...} hole');
  const end = inner.lastIndexOf('}');
  if (end <= start) fail('className template hole is unterminated');
  return {
    literal: inner.replace(/\$\{[^}]*\}/g, ' '),
    hole: inner.slice(start + 2, end).trim(),
  };
};

const SITES = [
  {
    file: 'components/fix/FixLikelihoodBanner.tsx',
    importPath: '../StatusPill',
    tokens: 'px-2 py-0.5 rounded-md text-[11px] font-black shrink-0 tabular-nums',
    hole: 'likelihoodTone.badge',
    props: ['tone={likelihoodTone.pillTone}', 'size="sm"', 'radius="md"', 'weight="black"'],
    className: 'shrink-0 tabular-nums',
    icon: null,
    /** The badge's fill becomes the tone name, so no class string outlives the pill. */
    replacements: [
      ["badge: 'bg-positive text-white',", "pillTone: 'positive' as const,"],
      ["badge: 'bg-yellow-400 text-white',", "pillTone: 'attention' as const,"],
      ["badge: 'bg-danger text-white',", "pillTone: 'danger' as const,"],
    ],
  },
  {
    file: 'components/LocationMapPicker.tsx',
    importPath: './StatusPill',
    tokens:
      'text-[11px] font-black text-white bg-danger px-2 py-0.5 rounded-md flex items-center gap-1',
    hole: null,
    props: ['tone="danger"', 'size="sm"', 'radius="md"', 'weight="black"'],
    className: 'flex items-center gap-1',
    icon: { tag: 'AlertTriangle', className: 'w-3 h-3' },
  },
  {
    file: 'components/LocationMapPicker.tsx',
    importPath: './StatusPill',
    tokens:
      'text-[11px] font-bold text-yellow-900 bg-yellow-100 border border-yellow-300 px-2 py-0.5 rounded-md',
    hole: null,
    props: ['tone="warning"', 'size="sm"', 'radius="md"', 'weight="bold"'],
    className: '',
    icon: null,
  },
  {
    file: 'components/LocationMapPicker.tsx',
    importPath: './StatusPill',
    tokens:
      'text-[11px] font-black text-white bg-positive px-2 py-0.5 rounded-md flex items-center gap-1 animate-in fade-in duration-150',
    hole: null,
    props: ['tone="positive"', 'size="sm"', 'radius="md"', 'weight="black"'],
    className: 'flex items-center gap-1 animate-in fade-in duration-150',
    icon: { tag: 'Check', className: 'w-3 h-3 stroke-[3]' },
  },
  {
    file: 'components/UploadModal.tsx',
    importPath: './StatusPill',
    tokens:
      'inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-yellow-100 text-yellow-900 border border-yellow-300',
    hole: null,
    props: ['tone="warning"', 'size="xs"', 'radius="md"', 'weight="bold"'],
    className: 'inline-flex items-center gap-1',
    icon: { tag: 'ArrowLeftRight', className: 'w-3 h-3 shrink-0' },
  },
  {
    file: 'components/BlameDashboard.tsx',
    importPath: './StatusPill',
    tokens: 'font-black bg-danger text-white px-2 py-0.5 rounded-md text-[11px]',
    hole: null,
    props: ['tone="danger"', 'size="sm"', 'radius="md"', 'weight="black"'],
    className: '',
    icon: null,
  },
];
/**
 * `FixedStatusPill` is rewritten whole: it is the pill's own definition, and its tone has to be
 * carried through to the new component rather than converted into a fill map of its own.
 */
const FIXED_PILL_FILE = 'components/FixedStatusPill.tsx';
const FIXED_PILL_TOKENS =
  'inline-flex items-center align-middle relative -top-px px-2 py-0.5 mr-2 rounded-full border border-stone-200 text-positive-600 font-bold text-xs leading-none';
const FIXED_PILL_BODY = `import React from 'react';
import { StatusPill } from './StatusPill';

interface FixedStatusPillProps {
  tone?: 'muted' | 'surface';
}

/**
 * The "Fixed" label. Its four call sites (feed card, details sheet, permalink page, map panel)
 * all want the same word beside a heading, so the pill's *alignment* — inline, nudged up a
 * pixel, trailing margin — stays here as the tail rather than inside \`StatusPill\`, which knows
 * nothing about where a label sits.
 */
export const FixedStatusPill: React.FC<FixedStatusPillProps> = ({ tone = 'muted' }) => {
  return (
    <StatusPill
      tone={tone}
      className="inline-flex items-center align-middle relative -top-px mr-2 leading-none"
    >
      Fixed
    </StatusPill>
  );
};
`;

const project = new Project({
  compilerOptions: { jsx: ts.JsxEmit.Preserve, allowJs: false, noEmit: true },
});

let converted = 0;

/** Every `span` in the file whose literal class set is exactly the site's. */
const findPill = (source, site) => {
  const matches = source.getDescendantsOfKind(SyntaxKind.JsxElement).filter((element) => {
    const opening = element.getOpeningElement();
    if (opening.getTagNameNode().getText() !== 'span') return false;
    const info = classInfo(opening);
    if (!info) return false;
    return sortedKey(info.literal) === sortedKey(site.tokens);
  });
  if (matches.length !== 1) {
    fail(`${site.file}: ${matches.length} pills with "${sortedKey(site.tokens)}", expected 1`);
  }
  return matches[0];
};

const rewritePill = (source, site, element, original) => {
  const opening = element.getOpeningElement();
  const closing = element.getClosingElement();
  if (!closing) fail(`${site.file}: pill is self-closing`);
  for (const attribute of opening.getAttributes()) {
    if (attribute.getNameNode().getText() !== 'className') {
      fail(
        `${site.file}: unlisted attribute "${attribute.getNameNode().getText()}" would be dropped`
      );
    }
  }

  const info = classInfo(opening);
  if (site.hole && info.hole !== site.hole) {
    fail(`${site.file}: expected the ${site.hole} hole, found "${info.hole}"`);
  }
  if (!site.hole && info.hole) {
    fail(`${site.file}: unexpected template hole "${info.hole}"`);
  }

  const inner = element
    .getText()
    .slice(opening.getEnd() - element.getStart(), closing.getStart() - element.getStart());

  let iconAttr = '';
  let children = inner;
  if (site.icon) {
    const first = element
      .getJsxChildren()
      .find((child) => child.getKind() === SyntaxKind.JsxSelfClosingElement);
    if (!first || first.getTagNameNode().getText() !== site.icon.tag) {
      fail(`${site.file}: expected a <${site.icon.tag} /> icon as the first child`);
    }
    const iconClass = classInfo(first)?.literal ?? '';
    if (iconClass !== site.icon.className) {
      fail(`${site.file}: icon class "${iconClass}", expected "${site.icon.className}"`);
    }
    iconAttr = first.getText();
    children = inner.slice(first.getEnd() - opening.getEnd());
  }

  const trimmed = children.trim();
  if (trimmed.includes('\n')) {
    fail(`${site.file}: the label spans several lines; format it by hand`);
  }

  const lineStart = original.lastIndexOf('\n', opening.getStart()) + 1;
  const indent = ' '.repeat(opening.getStart() - lineStart);
  const propsIndent = `${indent}  `;
  const attributes = [...site.props];
  if (iconAttr) attributes.push(`icon={${iconAttr}}`);
  if (site.className) attributes.push(`className="${site.className}"`);

  return [
    '<StatusPill',
    ...attributes.map((attribute) => `${propsIndent}${attribute}`),
    `${indent}>`,
    `${propsIndent}${trimmed}`,
    `${indent}</StatusPill>`,
  ].join('\n');
};

const addImport = (source, site, original, edits) => {
  if (original.includes(`from '${site.importPath}'`)) {
    fail(`${site.file}: already imports StatusPill — run the codemod on the original only`);
  }
  const imports = source.getImportDeclarations();
  const lastImport = imports[imports.length - 1];
  if (!lastImport) fail(`${site.file}: no imports to anchor the StatusPill import`);
  edits.push([
    lastImport.getEnd(),
    lastImport.getEnd(),
    `\nimport { StatusPill } from '${site.importPath}';`,
  ]);
};

/**
 * Every site of one file is spliced into that file's original text in a single write: a pill's
 * offsets are only valid against the text it was found in, and three of the sites share
 * `LocationMapPicker.tsx`.
 */
const files = new Map();

for (const site of SITES) {
  let entry = files.get(site.file);
  if (!entry) {
    const source = project.addSourceFileAtPath(site.file);
    entry = { source, original: source.getFullText(), edits: [], imported: false };
    files.set(site.file, entry);
  }
  const element = findPill(entry.source, site);
  entry.edits.push([
    element.getStart(),
    element.getEnd(),
    rewritePill(entry.source, site, element, entry.original),
  ]);

  for (const [from, to] of site.replacements ?? []) {
    const at = entry.original.indexOf(from);
    if (at < 0) fail(`${site.file}: "${from}" not found`);
    if (entry.original.indexOf(from, at + from.length) >= 0) {
      fail(`${site.file}: "${from}" appears more than once`);
    }
    entry.edits.push([at, at + from.length, to]);
  }

  if (!entry.imported) {
    addImport(entry.source, site, entry.original, entry.edits);
    entry.imported = true;
  }

  console.log(
    `[status-pill] ${site.file}: <span> → <StatusPill ${site.props[0]}${
      site.className ? ` className="${site.className}"` : ''
    }>`
  );
  converted += 1;
}

for (const [file, entry] of files) {
  const EOL = entry.original.includes('\r\n') ? '\r\n' : '\n';
  let next = entry.original;
  for (const [start, end, text] of entry.edits
    .filter((edit) => typeof edit[0] === 'number')
    .sort((a, b) => b[0] - a[0])) {
    next = next.slice(0, start) + text.replace(/\n/g, EOL) + next.slice(end);
  }
  fs.writeFileSync(file, next);
}


// The `Fixed` pill itself: verified, then written whole (it becomes the wrapper).
{
  const source = project.addSourceFileAtPath(FIXED_PILL_FILE);
  const original = source.getFullText();
  if (original.includes("from './StatusPill'")) {
    fail(`${FIXED_PILL_FILE}: already imports StatusPill — run the codemod on the original only`);
  }
  if (
    !original
      .replace(/\r\n/g, '\n')
      .includes("const bgClass = tone === 'surface' ? 'bg-stone-50' : 'bg-stone-100';")
  ) {
    fail(`${FIXED_PILL_FILE}: the tone ternary drifted`);
  }
  const element = findPill(source, { file: FIXED_PILL_FILE, tokens: FIXED_PILL_TOKENS });
  const info = classInfo(element.getOpeningElement());
  if (info.hole !== 'bgClass') {
    fail(`${FIXED_PILL_FILE}: expected the bgClass hole, found "${info.hole}"`);
  }
  fs.writeFileSync(
    FIXED_PILL_FILE,
    original.includes('\r\n') ? FIXED_PILL_BODY.replace(/\n/g, '\r\n') : FIXED_PILL_BODY
  );
  converted += 1;
  console.log(`[status-pill] ${FIXED_PILL_FILE}: <span> → <StatusPill> (wrapper)`);
}

console.log(`[status-pill] converted ${converted} sites`);

