// Resolve TypeScript import/re-export renames to the declarations they bind to, so a name-count oracle can credit a
// call written under an alias to the declaration that alias names.
//
// The problem this solves is concrete. On `redis/ioredis@5.4.2`, `lib/utils/debug.ts` declares
// `export default function genDebugFunction`, `lib/utils/index.ts` writes `import Debug from "./debug"`, and eleven
// shipped files call `Debug(...)`. A name-count oracle that sees only the string `genDebugFunction` counts one
// occurrence — its definition — and calls the symbol dead. The product correctly keeps it alive; the oracle's false
// "dead" was recorded in `dead-code-gate.js` as a debt to be closed by reporting the symbol dead, which would have
// injected a false positive. The defect is in the instrument, not the product.
//
// This module is deliberately pure: it takes the syntax collected by `deadcode-oracle-ts.mjs` as plain data and a
// specifier `resolve(specifier, fromModule)` callback, and returns `Map<"file::name", Set<alias>>`. It follows:
//
//   * default imports      `import D from "./debug"`            -> D binds to ./debug's default declaration
//   * named imports        `import { x as y } from "./m"`       -> y binds to m's exported x
//   * named re-exports     `export { a as b } from "./x"`       -> b binds to x's exported a
//   * local re-exports     `export { a as b }` / `export default X`
//   * star re-exports      `export * from "./x"`                -> handled by the oracle's own published surface;
//                                                                 an import through a star still resolves here via
//                                                                 the exported name found in the target module.
//
// Two safety rules make this conservative in the oracle's chosen direction (under-report dead, never over-report):
//
//   1. Resolution is cycle-guarded; a cycle contributes no alias rather than looping or guessing.
//   2. `countAliasedOccurrences` only ever returns a non-negative number that is ADDED to the declaration's own
//      occurrence count. It can turn a "dead" verdict into "live", never the reverse — so no genuine finding is
//      manufactured by this fix.

/** @typedef {{ from: string, imported: string }} Binding */
/** @typedef {Map<string, string>} NameMap */

/**
 * Build `declaration key -> aliases that bind to it`.
 *
 * @param {{ defaultExports: Map<string,string>, namedExports: Map<string, NameMap>,
 *          reExports: Map<string, Map<string, Binding>>, imports: Map<string, Map<string, Binding>> }} input
 * @param {(specifier: string, fromModule: string) => string|null} resolve
 * @returns {Map<string, Set<string>>}
 */
export function buildAliasSymbols(input, resolve) {
  const { defaultExports, namedExports, reExports, imports } = input;
  /** @type {Map<string, Set<string>>} */
  const aliasByDecl = new Map();

  const add = (declKey, alias) => {
    if (
      declKey === null ||
      declKey === undefined ||
      typeof alias !== 'string' ||
      alias.length === 0
    )
      return;
    let set = aliasByDecl.get(declKey);
    if (set === undefined) {
      set = new Set();
      aliasByDecl.set(declKey, set);
    }
    set.add(alias);
  };

  // Given `name` exported from `module`, return the declaration keys it ultimately binds to. Function declarations
  // are hoisted so the two resolvers can recurse into each other.
  function resolveExport(module, name, seen) {
    if (module === null || module === undefined) return [];
    const key = `${module}#${name}`;
    if (seen.has(key)) return [];
    const next = new Set(seen);
    next.add(key);

    const re = reExports.get(module)?.get(name);
    if (re !== undefined) {
      return resolveExport(resolve(re.from, module), re.imported, next);
    }

    const local = namedExports.get(module)?.get(name);
    if (local !== undefined) return resolveLocal(module, local, next);

    if (name === 'default') {
      const def = defaultExports.get(module);
      if (def !== undefined) return resolveLocal(module, def, next);
    }

    // Not in any export table: the exported name is itself a declaration in this module.
    return [`${module}::${name}`];
  }

  // Given `localName` as used inside `module`, return the declaration keys it binds to. A local name that is an
  // import is followed into its source module; anything else is a declaration in this module.
  function resolveLocal(module, localName, seen) {
    const key = `${module}@${localName}`;
    if (seen.has(key)) return [];
    const next = new Set(seen);
    next.add(key);

    const imp = imports.get(module)?.get(localName);
    if (imp !== undefined) {
      return resolveExport(resolve(imp.from, module), imp.imported, next);
    }
    return [`${module}::${localName}`];
  }

  for (const [module, bindings] of imports) {
    for (const [localName, binding] of bindings) {
      const targets = resolveExport(resolve(binding.from, module), binding.imported, new Set());
      for (const target of targets) add(target, localName);
    }
  }
  return aliasByDecl;
}

/**
 * The number of liveness occurrences to add for a declaration, from the alias names bound to it. Each alias contributes
 * its own textual occurrences minus its own declarations (so the alias's definition is not double counted), floored at
 * zero. The declaration's own spelling is skipped — it is already counted by the oracle.
 *
 * @param {string} name
 * @param {string} file
 * @param {Map<string, Set<string>>} aliasSymbols
 * @param {Map<string, number>} occurrences
 * @param {Map<string, number>} declared
 * @returns {number} a non-negative credit, only ever added to the declaration's own occurrences
 */
export function countAliasedOccurrences(name, file, aliasSymbols, occurrences, declared) {
  const aliases = aliasSymbols.get(`${file}::${name}`);
  if (aliases === undefined || aliases.size === 0) return 0;
  let total = 0;
  for (const alias of aliases) {
    if (alias === name) continue;
    const count = occurrences.get(alias) ?? 0;
    const ownDeclarations = declared.get(alias) ?? 0;
    total += Math.max(0, count - ownDeclarations);
  }
  return total;
}
