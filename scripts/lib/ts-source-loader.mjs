/**
 * Node loader so a plain `node scripts/*.mjs` runner can import the app's own TypeScript modules
 * verbatim (`lib/...`), exactly as Next/webpack resolves them:
 *   - resolve: `@/<path>` → `<repo root>/<path>`, and extensionless relative imports →
 *     `.ts` / `.tsx` / `.js` / `index.ts` (including dot-in-name files like `recipients.data`).
 *   - load: `.ts`/`.tsx` are transpiled with the repo's own `typescript` compiler
 *     (`transpileModule`), which also elides value-syntax imports that only reference types —
 *     Node's built-in type stripping cannot know those are types.
 *
 * Usage: `node --import ./scripts/lib/ts-source-loader.mjs scripts/<runner>.mjs`
 */
import { registerHooks } from 'node:module';
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const ROOT = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));

function isFile(candidate) {
  try {
    return statSync(candidate).isFile();
  } catch {
    return false;
  }
}

function resolveCandidate(basePath) {
  const candidates = [
    basePath,
    `${basePath}.ts`,
    `${basePath}.tsx`,
    `${basePath}.mjs`,
    `${basePath}.js`,
    path.join(basePath, 'index.ts'),
    path.join(basePath, 'index.tsx'),
  ];
  for (const candidate of candidates) {
    if (isFile(candidate)) return candidate;
  }
  return null;
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith('@/')) {
      const hit = resolveCandidate(path.join(ROOT, specifier.slice(2)));
      if (hit) return { url: pathToFileURL(hit).href, shortCircuit: true };
    }
    if (
      (specifier.startsWith('./') || specifier.startsWith('../')) &&
      context.parentURL &&
      context.parentURL.startsWith('file:') &&
      // Only extensionless (or dot-in-name like `recipients.data`) specifiers are candidates:
      // a real module extension is left to Node's own resolver.
      !/\.(?:ts|tsx|js|mjs|cjs|json|node)$/i.test(specifier)
    ) {
      const parentDir = path.dirname(fileURLToPath(context.parentURL));
      const hit = resolveCandidate(path.resolve(parentDir, specifier));
      if (hit) return { url: pathToFileURL(hit).href, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith('file:') && /\.tsx?$/.test(url)) {
      const source = readFileSync(fileURLToPath(url), 'utf8');
      const output = ts.transpileModule(source, {
        fileName: fileURLToPath(url),
        compilerOptions: {
          module: ts.ModuleKind.ESNext,
          target: ts.ScriptTarget.ES2022,
          jsx: ts.JsxEmit.ReactJSX,
          esModuleInterop: true,
        },
      }).outputText;
      return { format: 'module', source: output, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});
