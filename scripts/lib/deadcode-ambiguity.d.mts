/**
 * **The declaration for `deadcode-ambiguity.mjs`.**
 *
 * Classifies symbols in a dead-code oracle's universe, separating names the per-name oracle can arbitrate from names
 * defined more than once (which it cannot). A duplicated name is `ambiguous`: reported, but removed from the decidable
 * denominator rather than counted as a false positive.
 */

/** One definition as the Python and TypeScript oracles emit it. */
export interface OracleSymbol {
  readonly file: string;
  readonly line: number;
  readonly name: string;
}

/** A stable identity for a definition: file, line and name, so two same-named definitions never collide. */
export function symbolId(symbol: OracleSymbol): string;

/** Group every definition by its bare name. */
export function definitionsByName(universe: readonly OracleSymbol[]): Map<string, OracleSymbol[]>;

/** Whether a name has more than one definition in a grouped universe. */
export function isAmbiguousName(name: string, byName: Map<string, OracleSymbol[]>): boolean;

/** Names defined more than once in an oracle universe, deduplicated by (file, line, name). */
export function ambiguousNamesFromUniverse(universe: readonly OracleSymbol[]): Set<string>;

export type SymbolVerdict = 'correct' | 'wrong' | 'ambiguous' | 'live';

export interface SymbolClassification {
  readonly byId: Map<string, SymbolVerdict>;
  readonly counts: { correct: number; wrong: number; ambiguous: number; live: number };
  readonly byName: Map<string, OracleSymbol[]>;
  readonly decidable: {
    readonly denominator: number;
    readonly precision: number | null;
  };
}

export function classifySymbols(input: {
  readonly universe: readonly OracleSymbol[];
  readonly oracleDead?: ReadonlySet<string>;
  readonly reported?: ReadonlySet<string>;
}): SymbolClassification;
