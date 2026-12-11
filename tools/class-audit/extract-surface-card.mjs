/**
 * Codemod: extract `SurfaceCard` (PROPOSALS-2.md §2.1, TRIAGE.md Tier B #1).
 *
 * Converts the eight card shells whose class string is the standard one plus a known tail
 * into `<SurfaceCard>`. Two of the nine audited sites are deliberately NOT touched:
 *
 * - `components/EmptyStateCard.tsx` — its string omits `overflow-hidden`, so adopting the
 *   shell would add a token. Excluded until that is decided separately.
 * - `components/PermalinkReportView.tsx` — its string omits `w-full` and has no baseline.
 *
 * `components/BlameDashboard.tsx:253` is a different surface (`bg-yellow-50`, `border-0`)
 * and belongs to `ToneStatusCard`, never here.
 *
 * Run from the repo root: `node tools/class-audit/extract-surface-card.mjs`
 *
 * ts-morph is used to *locate and verify* each site — a card whose class set has drifted,
 * whose tag changed, or whose extra attributes (`aria-label`, `ref`) are missing aborts the
 * run instead of being "fixed" heuristically. The edits are spliced into the raw file text
 * by offset, because ts-morph's own text manipulation re-indents inserted JSX.
 */
import fs from 'node:fs';
import { Project, SyntaxKind, ts } from 'ts-morph';

const BASE_TOKENS = [
  'w-full',
  'bg-stone-50',
  'rounded-none',
  'sm:rounded-xl',
  'overflow-hidden',
  'shadow-2xs',
  'border-y',
  'sm:border',
  'border-stone-200',
];

/** The padding prop each shell's padding tokens map to. */
const PADDING_TOKENS = {
  'p-3.5 sm:p-4': 'sm',
  'p-4 sm:p-5': 'md',
  'p-4 sm:p-6': 'lg',
};

/**
 * The approved sites, in document order. `tail` is the class text the component receives
 * through `className`; `keep` lists the non-class attributes that must survive verbatim.
 */
const SITES = [
  {
    file: 'components/FilterBar.tsx',
    cards: [
      {
        tag: 'section',
        tail: 'transition-all space-y-3',
        padding: 'sm',
        keep: ['aria-label'],
      },
    ],
  },
  {
    file: 'components/ReportCard.tsx',
    cards: [
      {
        tag: 'article',
        tail: 'transition-all flex flex-col justify-between',
        padding: 'none',
        keep: [],
        // The one site that merges a caller override; `cn` stays exactly as it was.
        cnExpression: true,
      },
    ],
  },
  {
    file: 'components/ActivityHub.tsx',
    cards: [{ tag: 'div', tail: 'divide-y divide-stone-200/80', padding: 'none', keep: [] }],
  },
  {
    file: 'components/ExploreMapView.tsx',
    cards: [{ tag: 'div', tail: 'relative', padding: 'none', keep: ['ref'] }],
  },
  {
    file: 'components/BlameDashboard.tsx',
    cards: [
      { tag: 'div', tail: '', padding: 'lg', keep: [] },
      { tag: 'div', tail: '', padding: 'none', keep: [] },
      {
        tag: 'div',
        tail: 'flex flex-col justify-between transition-all',
        padding: 'md',
        keep: ['key'],
      },
    ],
  },
];

const fail = (message) => {
  throw new Error(`[surface-card] ${message}`);
};

const tokens = (value) => value.split(/\s+/).filter(Boolean);

const sortedKey = (value) => tokens(value).sort().join(' ');

const unquote = (node) => {
  const text = node.getText();
  const quoted = text.match(/^(['"])([\s\S]*)\1$/);
  return quoted ? quoted[2] : text;
};

/** Reads a `className` attribute as either a literal string or a `cn('<string>', className)` call. */
const classInfoOf = (opening) => {
  const attribute = opening.getAttribute('className');
  const initializer = attribute?.getInitializer();
  if (!initializer) return null;
  if (initializer.getKind() === SyntaxKind.StringLiteral) {
    return { classString: unquote(initializer), cnExpression: false };
  }
  const expression = initializer.getExpression();
  if (!expression) return null;
  const match = expression.getText().match(/^cn\(\s*'([^']+)'\s*,\s*className\s*,?\s*\)$/);
  if (!match) return null;
  return { classString: match[1], cnExpression: true };
};

const project = new Project({
  compilerOptions: { jsx: ts.JsxEmit.Preserve, allowJs: false, noEmit: true },
});

let converted = 0;

for (const site of SITES) {
  const source = project.addSourceFileAtPath(site.file);
  const original = source.getFullText();
  const EOL = original.includes('\r\n') ? '\r\n' : '\n';

  const elements = source
    .getDescendantsOfKind(SyntaxKind.JsxElement)
    .filter((element) => {
      const info = classInfoOf(element.getOpeningElement());
      if (!info) return false;
      const present = new Set(tokens(info.classString));
      return BASE_TOKENS.every((token) => present.has(token));
    });

  if (elements.length !== site.cards.length) {
    fail(
      `${site.file}: ${elements.length} card shells, expected ${site.cards.length}` +
        ' — a site the audit did not review has appeared'
    );
  }

  /** `[start, end, text]` splices applied from the end of the file backwards. */
  const edits = [];

  elements.forEach((element, index) => {
    const card = site.cards[index];
    const opening = element.getOpeningElement();
    const closing = element.getClosingElement();
    if (!closing) fail(`${site.file}#${index}: card is self-closing`);
    if (opening.getTagNameNode().getText() !== card.tag) {
      fail(
        `${site.file}#${index}: tag is <${opening.getTagNameNode().getText()}>, expected <${card.tag}>`
      );
    }

    const info = classInfoOf(opening);
    if (!info) fail(`${site.file}#${index}: className is not a literal or cn(...) call`);
    const { classString, cnExpression } = info;
    if (Boolean(card.cnExpression) !== cnExpression) {
      fail(`${site.file}#${index}: className expression shape changed`);
    }

    // Every attribute this codemod does not carry over explicitly would be dropped, so an
    // unlisted one (`key`, `aria-*`, `data-*`) aborts instead of disappearing silently.
    for (const attribute of opening.getAttributes()) {
      const name = attribute.getNameNode().getText();
      if (name !== 'className' && !card.keep.includes(name)) {
        fail(`${site.file}#${index}: unlisted attribute "${name}" would be dropped`);
      }
    }

    // The tail is whatever the site adds to the standard shell, and the padding tokens must
    // resolve to exactly one padding prop — anything else means the site drifted.
    const extra = tokens(classString).filter((token) => !BASE_TOKENS.includes(token));
    const paddingKey = Object.keys(PADDING_TOKENS).find((key) =>
      tokens(key).every((token) => extra.includes(token))
    );
    const padding = paddingKey ? PADDING_TOKENS[paddingKey] : 'none';
    if (padding !== card.padding) {
      fail(`${site.file}#${index}: padding is ${padding}, expected ${card.padding}`);
    }
    const paddingTokens = paddingKey ? tokens(paddingKey) : [];
    const tailTokens = extra.filter((token) => !paddingTokens.includes(token));
    if (sortedKey(tailTokens.join(' ')) !== sortedKey(card.tail)) {
      fail(`${site.file}#${index}: tail is "${tailTokens.join(' ')}", expected "${card.tail}"`);
    }

    const attributes = [];
    if (card.tag !== 'div') attributes.push(`as="${card.tag}"`);
    if (card.padding !== 'none') attributes.push(`padding="${card.padding}"`);
    for (const name of card.keep) {
      const attribute = opening.getAttribute(name);
      if (!attribute) fail(`${site.file}#${index}: missing ${name} attribute`);
      attributes.push(attribute.getText());
    }
    if (card.cnExpression) {
      attributes.push(`className={cn('${card.tail}', className)}`);
    } else if (card.tail) {
      attributes.push(`className="${card.tail}"`);
    }

    const replacement = `<SurfaceCard${attributes.map((value) => ` ${value}`).join('')}>`;
    edits.push([opening.getStart(), opening.getEnd(), replacement]);
    edits.push([closing.getStart(), closing.getEnd(), '</SurfaceCard>']);
    console.log(
      `[surface-card] ${site.file}#${index}: <${card.tag}> → <SurfaceCard>` +
        `${card.padding !== 'none' ? ` padding=${card.padding}` : ''}` +
        `${card.tail ? ` className="${card.tail}"` : ''}`
    );
  });

  // Import the component at the end of the import block, above the component body.
  if (!original.includes(`from './SurfaceCard'`)) {
    const imports = source.getImportDeclarations();
    const lastImport = imports[imports.length - 1];
    if (!lastImport) fail(`${site.file}: no imports to anchor the SurfaceCard import`);
    edits.push([
      lastImport.getEnd(),
      lastImport.getEnd(),
      `${EOL}import { SurfaceCard } from './SurfaceCard';`,
    ]);
  }

  let next = original;
  for (const [start, end, text] of edits.sort((a, b) => b[0] - a[0])) {
    next = next.slice(0, start) + text + next.slice(end);
  }
  fs.writeFileSync(site.file, next);

  converted += elements.length;
  console.log(`[surface-card] ${site.file}: converted ${elements.length}`);
}

console.log(`[surface-card] converted ${converted} sites`);

