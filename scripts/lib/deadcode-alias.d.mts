/**
 * **The declaration for `deadcode-alias.mjs`.**
 *
 * Resolves TypeScript import/re-export renames to the declarations they bind to, so the name-count dead-code oracle can
 * credit a call written under an alias to the declaration that alias names. Pure: it takes syntax collected by the
 * oracle as plain data and a specifier resolver, and returns declaration keys mapped to the aliases that bind to them.
 */

/** A binding written in an import or re-export clause. */
export interface AliasBinding {
  readonly from: string;
  readonly imported: string;
}

/** The import/export clauses collected from a corpus, keyed by module path relative to the oracle root. */
export interface AliasInput {
  readonly defaultExports: ReadonlyMap<string, string>;
  readonly namedExports: ReadonlyMap<string, ReadonlyMap<string, string>>;
  readonly reExports: ReadonlyMap<string, ReadonlyMap<string, AliasBinding>>;
  readonly imports: ReadonlyMap<string, ReadonlyMap<string, AliasBinding>>;
}

/** Resolve a module specifier relative to the module that writes it, to a path in the oracle's coordinates. */
export type SpecifierResolver = (specifier: string, fromModule: string) => string | null;

/** `declaration key ("file::name") -> the alias names bound to that declaration`. */
export type AliasSymbols = Map<string, Set<string>>;

export function buildAliasSymbols(input: AliasInput, resolve: SpecifierResolver): AliasSymbols;

/**
 * Non-negative liveness credit to add for a declaration: alias occurrences minus the aliases' own declarations, with
 * the declaration's own spelling skipped. Never removes a liveness occurrence the oracle already counted.
 */
export function countAliasedOccurrences(
  name: string,
  file: string,
  aliasSymbols: AliasSymbols,
  occurrences: ReadonlyMap<string, number>,
  declared: ReadonlyMap<string, number>,
): number;
