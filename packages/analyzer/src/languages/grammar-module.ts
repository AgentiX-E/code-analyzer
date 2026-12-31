// @code-analyzer/analyzer — a grammar package loaded synchronously, ESM-only packages included
//
// `loadGrammar()` runs inside a provider's constructor and the parse path is synchronous, so a grammar published as
// an ES module with top-level await cannot be returned by `require` (ERR_REQUIRE_ASYNC_MODULE). Its native binding is
// the same prebuilt addon the ESM entry re-exports, so the fallback opens that addon directly with `process.dlopen`
// and pairs it with the package's own `src/node-types.json` — the pairing the ESM entry itself performs (the runtime
// reads `nodeTypeInfo` off the object it is handed to `setLanguage`). Every other failure returns null so the
// provider keeps its regex fallback.

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

import type { TreeSitterLanguage } from './tree-sitter-base.js';

interface GrammarExports {
  nodeTypeInfo?: unknown;
}

/** Open a package's prebuilt grammar addon synchronously; null when the package ships no usable prebuild. */
export function loadPrebuiltGrammar(packageRoot: string): TreeSitterLanguage | null {
  const prebuildDir = join(packageRoot, 'prebuilds', `${process.platform}-${process.arch}`);
  let files: string[];
  try {
    files = readdirSync(prebuildDir)
      .filter((name) => name.endsWith('.node'))
      .sort();
  } catch {
    return null;
  }
  const addon = files[0];
  if (addon === undefined) return null;
  const holder: { exports: GrammarExports } = { exports: {} };
  try {
    process.dlopen(holder, join(prebuildDir, addon));
  } catch {
    return null;
  }
  const nodeTypes = join(packageRoot, 'src', 'node-types.json');
  if (!existsSync(nodeTypes)) return null;
  try {
    holder.exports.nodeTypeInfo = JSON.parse(readFileSync(nodeTypes, 'utf8'));
  } catch {
    return null;
  }
  return holder.exports as unknown as TreeSitterLanguage;
}

/**
 * Load a grammar package by name. A CommonJS package is returned by `require` as before; a package whose entry is
 * an ES module with top-level await falls back to its prebuilt addon. A package that is not installed, or whose
 * binary is missing, answers null rather than throwing.
 */
export function loadGrammarModule(moduleName: string): TreeSitterLanguage | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require(moduleName) as TreeSitterLanguage;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ERR_REQUIRE_ASYNC_MODULE') return null;
  }
  const root = resolve(dirname(require.resolve(moduleName)), '..', '..');
  return loadPrebuiltGrammar(root);
}
