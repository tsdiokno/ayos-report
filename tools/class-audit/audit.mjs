#!/usr/bin/env node
/**
 * tools/class-audit/audit.mjs
 *
 * READ-ONLY audit of hand-written Tailwind className values.
 * Parses every .tsx/.jsx file with ts-morph (real AST, not regex), collects the
 * className sites whose value is statically resolvable, records the rest as
 * "unparsed" with file:line, then groups them:
 *   - exact   : identical normalized token set, on the same host element
 *   - near    : Jaccard(token sets) >= 0.8, on the same host element
 *
 * Writes out/audit.json and prints a ranked top-N table.
 * This script never writes to the application source tree.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Project, Node, SyntaxKind } from 'ts-morph';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '..', '..');
const OUT_DIR = path.join(HERE, 'out');

/** Source roots to scan. hooks/ and lib/ hold no JSX today; kept so the scan
 *  stays correct if JSX appears there later. */
const SCAN_DIRS = ['app', 'components', 'hooks', 'lib'];
const EXTS = new Set(['.tsx', '.jsx']);
const IGNORED_DIRS = new Set([
  'node_modules', '.git', '.next', '.next-dev', '.open-next',
  '.wrangler', '__tests__', 'coverage',
]);

/** Helpers that only concatenate class strings. */
const CN_CALLEES = new Set(['cn', 'clsx', 'classnames', 'classNames', 'cx', 'twMerge', 'twJoin']);
/** Helpers that expand a variant contract into classes; not class *strings*. */
const VARIANT_CALLEE_RE = /[Vv]ariants$/;

const NEAR_JACCARD = 0.8;
const NEAR_MIN_TOKENS = 3;
const MAX_DEPTH = 6;
const TOP_N = 20;

// ---------------------------------------------------------------------------
// File discovery
// ---------------------------------------------------------------------------

function walk(dir, acc = []) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return acc;
  }
  for (const entry of entries) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!IGNORED_DIRS.has(entry.name)) walk(abs, acc);
      continue;
    }
    if (EXTS.has(path.extname(entry.name))) acc.push(abs);
  }
  return acc;
}

const toRel = (abs) => path.relative(REPO_ROOT, abs).split(path.sep).join('/');

// ---------------------------------------------------------------------------
// Token normalization
// ---------------------------------------------------------------------------

const splitTokens = (text) => text.split(/\s+/).filter(Boolean);
const dedupeOrdered = (tokens) => [...new Set(tokens)];

/** Original word order, duplicates collapsed - what the table shows. */
const displayOf = (tokens) => dedupeOrdered(tokens).join(' ');

/** Sorted + deduped - the grouping key. "px-4 py-2" === "py-2 px-4". */
const keyOf = (tokens) => [...new Set(tokens)].sort().join(' ');

// ---------------------------------------------------------------------------
// Static resolution of one className value
// ---------------------------------------------------------------------------

const isFalsyLiteral = (n) =>
  Node.isFalseLiteral(n) ||
  Node.isNullLiteral(n) ||
  (Node.isNumericLiteral(n) && Number(n.getLiteralValue()) === 0) ||
  (Node.isIdentifier(n) && n.getText() === 'undefined');

function calleeName(call) {
  const callee = call.getExpression();
  if (Node.isIdentifier(callee)) return callee.getText();
  if (Node.isPropertyAccessExpression(callee)) return callee.getName();
  return null;
}

/**
 * @returns {{ok: true, text: string, mode: string} | {ok: false, reason: string}}
 */
function resolveStatic(node, depth = 0) {
  if (!node || depth > MAX_DEPTH) return { ok: false, reason: 'depth-exceeded' };

  let n = node;
  while (Node.isParenthesizedExpression(n)) n = n.getExpression();

  if (Node.isStringLiteral(n) || Node.isNoSubstitutionTemplateLiteral(n)) {
    return { ok: true, text: n.getLiteralText(), mode: 'literal' };
  }

  if (Node.isJsxExpression(n)) {
    const expr = n.getExpression();
    if (!expr) return { ok: false, reason: 'empty-expression' };
    return resolveStatic(expr, depth + 1);
  }

  if (Node.isTemplateExpression(n)) {
    let text = n.getHead().getLiteralText();
    for (const span of n.getTemplateSpans()) {
      // Only static when EVERY interpolation resolves to one literal:
      // `${inter.className}` is dynamic, not "partially known".
      const inner = resolveStatic(span.getExpression(), depth + 1);
      if (!inner.ok || inner.mode === 'cn-call') return { ok: false, reason: 'unresolved-interpolation' };
      text += inner.text + span.getLiteral().getLiteralText();
    }
    return { ok: true, text, mode: 'template' };
  }

  if (Node.isIdentifier(n)) {
    const decl = n.getSourceFile().getVariableDeclaration(n.getText());
    const init = decl ? decl.getInitializer() : undefined;
    if (init) return resolveStatic(init, depth + 1);
    return { ok: false, reason: 'identifier' };
  }

  if (Node.isCallExpression(n)) {
    const name = calleeName(n);
    if (name && CN_CALLEES.has(name)) {
      const parts = [];
      for (const arg of n.getArguments()) {
        let a = arg;
        while (Node.isParenthesizedExpression(a)) a = a.getExpression();
        if (isFalsyLiteral(a)) continue;
        if (Node.isStringLiteral(a) || Node.isNoSubstitutionTemplateLiteral(a)) {
          parts.push(a.getLiteralText());
          continue;
        }
        if (Node.isTemplateExpression(a) || Node.isIdentifier(a)) {
          const inner = resolveStatic(a, depth + 1);
          if (inner.ok) {
            parts.push(inner.text);
            continue;
          }
        }
        // Objects, ternaries, spreads, props: not statically knowable here.
        return { ok: false, reason: `dynamic-arg:${Node.isConditionalExpression(a) ? 'conditional' : Node.isObjectLiteralExpression(a) ? 'object' : 'expression'}` };
      }
      return { ok: true, text: parts.join(' '), mode: 'cn-call' };
    }
    return { ok: false, reason: 'call' };
  }

  if (Node.isConditionalExpression(n) || Node.isBinaryExpression(n)) {
    // Two different possible class lists: merging them would invent a class
    // combination present in neither branch. Reported, never tokenized.
    return { ok: false, reason: 'conditional' };
  }

  return { ok: false, reason: 'expression' };
}

const tagKind = (tag) => (/^[a-z]/.test(tag) ? 'intrinsic' : 'component');

function makeOccurrence(node, host, hostKind, extra) {
  const sf = node.getSourceFile();
  const { line, column } = sf.getLineAndColumnAtPos(node.getStart());
  return { file: toRel(sf.getFilePath()), line, column, host, hostKind, ...extra };
}

// ---------------------------------------------------------------------------
// Collection: every className site in the given files
// ---------------------------------------------------------------------------

export function collect(sources) {
  const project = new Project({
    compilerOptions: { jsx: 4 /* ts.JsxEmit.Preserve */, allowJs: true, target: 99 },
    skipAddingFilesFromTsConfig: true,
    skipFileDependencyResolution: true,
    skipLoadingLibFiles: true,
  });
  for (const abs of sources) project.addSourceFileAtPath(abs);

  const staticSites = [];
  const unparsed = [];
  const variantCalls = [];

  const record = (init, host, hostKind, kind) => {
    const resolved = resolveStatic(init);
    if (!resolved.ok) {
      unparsed.push(
        makeOccurrence(init, host, hostKind, {
          kind,
          reason: resolved.reason,
          code: init.getText().replace(/\s+/g, ' ').slice(0, 160),
        })
      );
      return;
    }
    const tokens = splitTokens(resolved.text);
    if (!tokens.length) return;
    staticSites.push(
      makeOccurrence(init, host, hostKind, {
        kind,
        mode: resolved.mode,
        tokens: dedupeOrdered(tokens),
        display: displayOf(tokens),
        raw: resolved.text,
      })
    );
  };

  for (const sf of project.getSourceFiles()) {
    // (1) JSX attribute: className="..." / className={...}
    for (const attr of sf.getDescendantsOfKind(SyntaxKind.JsxAttribute)) {
      if (attr.getNameNode().getText() !== 'className') continue;
      const el = attr.getFirstAncestor(
        (a) => Node.isJsxOpeningElement(a) || Node.isJsxSelfClosingElement(a)
      );
      const tag = el ? el.getTagNameNode().getText() : 'unknown';
      const init = attr.getInitializer();
      if (!init) continue;

      const expr = Node.isJsxExpression(init) ? init.getExpression() : init;
      if (expr && Node.isCallExpression(expr)) {
        const name = calleeName(expr);
        if (name && VARIANT_CALLEE_RE.test(name)) {
          variantCalls.push(
            makeOccurrence(expr, name, 'variant-helper', { kind: 'jsx-attribute', callee: name })
          );
          continue;
        }
      }
      record(init, tag, tagKind(tag), 'jsx-attribute');
    }

    // (2) Object property: { className: '...' } - e.g. buttonVariants({ className })
    for (const prop of sf.getDescendantsOfKind(SyntaxKind.PropertyAssignment)) {
      const name = prop.getNameNode().getText().replace(/^['"]|['"]$/g, '');
      if (name !== 'className') continue;
      const init = prop.getInitializer();
      if (!init) continue;

      const call = prop.getFirstAncestor(Node.isCallExpression);
      const callee = call ? calleeName(call) : null;
      const host = callee || 'object-literal';
      const hostKind = callee ? (VARIANT_CALLEE_RE.test(callee) ? 'variant-helper' : 'call') : 'object-literal';
      record(init, host, hostKind, 'object-property');
    }
  }

  return { staticSites, unparsed, variantCalls };
}


// ---------------------------------------------------------------------------
// Grouping
// ---------------------------------------------------------------------------

const jaccard = (a, b) => {
  let intersection = 0;
  for (const t of a) if (b.has(t)) intersection += 1;
  return intersection / (a.size + b.size - intersection);
};

export function groupExact(sites) {
  const map = new Map();
  for (const site of sites) {
    const key = `${site.host}\u0000${keyOf(site.tokens)}`;
    let group = map.get(key);
    if (!group) {
      group = {
        host: site.host,
        hostKind: site.hostKind,
        tokens: [...new Set(site.tokens)].sort(),
        display: site.display,
        occurrences: [],
      };
      map.set(key, group);
    }
    group.occurrences.push({
      file: site.file, line: site.line, column: site.column,
      kind: site.kind, mode: site.mode, raw: site.raw,
    });
  }
  const groups = [...map.values()]
    .map((g) => ({
      ...g,
      count: g.occurrences.length,
      fileCount: new Set(g.occurrences.map((o) => o.file)).size,
    }))
    .sort((a, b) => b.count - a.count || a.display.localeCompare(b.display));
  groups.forEach((g, i) => { g.id = `g${String(i + 1).padStart(3, '0')}`; });
  return groups;
}

/**
 * Near matches: same host element, Jaccard >= 0.8.
 * Greedy seed clustering (seed = highest occurrence count) instead of
 * transitive union, so A~B~C never collapses into a group where A !~ C.
 */
export function groupNear(exactGroups) {
  const candidates = exactGroups.filter((g) => g.tokens.length >= NEAR_MIN_TOKENS);
  const tokenIndex = new Map();
  candidates.forEach((g, i) => {
    for (const t of g.tokens) {
      if (!tokenIndex.has(t)) tokenIndex.set(t, []);
      tokenIndex.get(t).push(i);
    }
  });

  const assigned = new Set();
  const nearGroups = [];
  for (let i = 0; i < candidates.length; i += 1) {
    if (assigned.has(i)) continue;
    const seed = candidates[i];
    assigned.add(i);

    const seen = new Set();
    const members = [];
    for (const t of seed.tokens) {
      for (const j of tokenIndex.get(t) ?? []) {
        if (j === i || assigned.has(j) || seen.has(j)) continue;
        seen.add(j);
        const cand = candidates[j];
        if (cand.host !== seed.host) continue;
        const sim = jaccard(new Set(seed.tokens), new Set(cand.tokens));
        if (sim < NEAR_JACCARD) continue;
        assigned.add(j);
        const memberSet = new Set(cand.tokens);
        const seedSet = new Set(seed.tokens);
        members.push({
          id: cand.id,
          display: cand.display,
          count: cand.count,
          fileCount: cand.fileCount,
          similarity: Number(sim.toFixed(3)),
          onlyInSeed: seed.tokens.filter((x) => !memberSet.has(x)),
          onlyInMember: cand.tokens.filter((x) => !seedSet.has(x)),
          occurrences: cand.occurrences,
        });
      }
    }
    if (!members.length) continue;
    members.sort((a, b) => b.similarity - a.similarity || b.count - a.count);
    nearGroups.push({
      id: `n${String(nearGroups.length + 1).padStart(3, '0')}`,
      host: seed.host,
      hostKind: seed.hostKind,
      threshold: NEAR_JACCARD,
      seed: {
        id: seed.id, display: seed.display, count: seed.count,
        fileCount: seed.fileCount, tokens: seed.tokens, occurrences: seed.occurrences,
      },
      members,
      size: members.length + 1,
    });
  }
  return nearGroups.sort((a, b) => b.size - a.size || b.seed.count - a.seed.count);
}

// ---------------------------------------------------------------------------
// Output
// ---------------------------------------------------------------------------

const truncate = (s, n) => (s.length <= n ? s : `${s.slice(0, n - 1)}…`);

function printTable(groups, topN) {
  const rows = groups.slice(0, topN);
  const head = ['#', 'count', 'element', 'class string', 'files'];
  const widths = [
    Math.max(2, String(rows.length).length, head[0].length),
    Math.max(5, ...rows.map((g) => String(g.count).length), head[1].length),
    Math.min(10, Math.max(7, ...rows.map((g) => g.host.length), head[2].length)),
    42,
    4,
  ];
  const line = (cells) => cells.map((c, i) => String(c).padEnd(widths[i])).join('  ');
  console.log(line(head));
  console.log(widths.map((w) => '-'.repeat(w)).join('  '));
  rows.forEach((g, idx) => {
    console.log(line([idx + 1, g.count, g.host.slice(0, widths[2]), truncate(g.display, 41), g.fileCount]));
  });
}

function groupStats(unparsed) {
  const counts = {};
  for (const u of unparsed) {
    const key = u.reason.split(':')[0];
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return Object.entries(counts)
    .sort((a, b) => b[1] - a[1])
    .map(([k, v]) => `${k}=${v}`)
    .join(', ');
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

function main() {
  const files = SCAN_DIRS.flatMap((d) => walk(path.join(REPO_ROOT, d))).sort();
  const { staticSites, unparsed, variantCalls } = collect(files);
  const exactGroups = groupExact(staticSites);
  const nearGroups = groupNear(exactGroups);

  const meta = {
    generatedAt: new Date().toISOString(),
    repoRoot: '.',
    scanDirs: SCAN_DIRS,
    filesScanned: files.length,
    classNameSites: staticSites.length + unparsed.length,
    staticSites: staticSites.length,
    unparsedSites: unparsed.length,
    variantCallSites: variantCalls.length,
    exactGroups: exactGroups.length,
    nearGroups: nearGroups.length,
    minTokensForNear: NEAR_MIN_TOKENS,
    jaccardThreshold: NEAR_JACCARD,
  };

  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(
    path.join(OUT_DIR, 'audit.json'),
    `${JSON.stringify({ meta, exactGroups, nearGroups, unparsed, variantCalls }, null, 2)}\n`,
    'utf8'
  );

  console.log('\nTop %d exact class groups (same host element)\n', TOP_N);
  printTable(exactGroups, TOP_N);

  console.log('\nNear-match groups: %d', nearGroups.length);
  for (const ng of nearGroups.slice(0, 10)) {
    console.log(`  ${ng.id} <${ng.host}> x${ng.seed.count}: ${truncate(ng.seed.display, 56)}`);
    for (const m of ng.members) {
      const diff = [
        m.onlyInMember.length ? `+${m.onlyInMember.join(' ')}` : '',
        m.onlyInSeed.length ? `-${m.onlyInSeed.join(' ')}` : '',
      ].filter(Boolean).join('  ');
      console.log(`    ~${m.similarity} ${diff}`);
    }
  }

  console.log('\nUnparsed (dynamic) className sites: %d  [%s]', unparsed.length, groupStats(unparsed));
  console.log('\nScanned %d files | %d className sites | %d static | %d variant-call', meta.filesScanned, meta.classNameSites, meta.staticSites, meta.variantCallSites);
  console.log('%d exact groups | %d near groups | wrote %s\n', meta.exactGroups, meta.nearGroups, toRel(path.join(OUT_DIR, 'audit.json')));
}

main();

