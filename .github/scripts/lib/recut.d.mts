/**
 * Types for the re-cut: choosing rows, not scoring them.
 *
 * **Why a `.d.mts` and not `@ts-ignore`.** `.github/scripts/lib/*.mjs` is plain JavaScript and `tsconfig.tests.json`
 * typechecks the suites that import it; without a declaration every import resolves to `any`, which the ratchet reports
 * as TS7016 on a suite whose whole point is that the arithmetic is checked.
 */

/** Why a re-cut refused. */
export declare const RECUT_REFUSALS: {
  readonly NO_LEDGER: 'no-ledger';
  readonly UNREADABLE_LEDGER: 'unreadable-ledger';
  readonly NEEDS_FIELD: 'needs-field';
  readonly UNKNOWN_RULE: 'unknown-rule';
  readonly NEEDS_CLASSIFIER: 'needs-classifier';
  readonly INVALID_ARGUMENT: 'invalid-argument';
};

/** A refusal with a code, so a caller can decide rather than parse a message. */
export declare class RetableRefusal extends Error {
  readonly code: string;
  constructor(code: string, message: string);
}

/** One row the corpus's walk reads: a coordinate, the rule's verdict, and nothing else. */
export interface RecutRow {
  path: string;
  startLine?: number;
  endLine?: number;
  inDiff?: boolean;
  category?: string;
  kept?: boolean;
}

/** One pull request, as the ledger and the emission record describe it. */
export interface RecutPull {
  pr: string | null;
  labelled: boolean;
  findings: RecutRow[];
  goldens: { path: string }[];
  matches: number[][];
}

/** The rules this file implements. Named for discoverability; the runtime refuses anything else by name (see below). */
export type KnownRecutRule =
  'all-emission' | 'identity' | 'only-in-diff' | 'cap' | 'drop-path-class';

/**
 * A selection rule.
 *
 * **`id` is `string`, not the union**, because the runtime's answer to an unknown id is a refusal with a code and a
 * message - a behaviour a caller has to be able to exercise, and a caller cannot construct an invalid value against a
 * closed union. The union above is what the implementation supports; the open type is what the API accepts.
 */
export interface RecutRule {
  readonly id: string;
  readonly k?: number;
  readonly pathClass?: string;
}

/** The four rates the corpus's protocol reports, plus its counts. */
export interface RecutScore {
  readonly rule: string;
  readonly protocol: string;
  readonly judge: string;
  readonly findings: number;
  readonly goldens: number;
  readonly hitNewGt: number;
  readonly duplicateHits: number;
  readonly coveredGoldens: number;
  readonly crossFileVerdicts: number;
  readonly unlocatedGoldens: number;
  readonly precision: number;
  readonly recall: number;
  readonly f1: number;
}

/** Read the artifact's rows. Refuses an artifact with no ledger. */
export declare function retable(artifact: unknown): RecutPull[];

/** Score one rule over the artifact's own rows. */
export declare function recut(
  artifact: unknown,
  rule: RecutRule,
  options?: { readonly pathClass?: (path: string) => string },
): RecutScore;

/** Every rule this artifact can score, and a named refusal for each one it cannot. */
export declare function priceEveryRule(
  artifact: unknown,
  options?: { readonly pathClass?: (path: string) => string },
): {
  scored: RecutScore[];
  refused: { rule: string; code: string; message: string }[];
};

/** The fields a record must carry for every rule above to be scorable. */
export declare const REQUIRED_ROW_FIELDS: readonly string[];
