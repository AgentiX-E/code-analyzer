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
  readonly NEEDS_POLICY: 'needs-policy';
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
  'all-emission' | 'identity' | 'only-in-diff' | 'cap' | 'drop-path-class' | 'chain';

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
  /**
   * **The steps a `chain` should replay, when the caller is pricing a hypothesis rather than the run's own rule.**
   *
   * Typed `unknown` rather than as the product's step list, for the same reason `applyPolicy` is typed structurally: the
   * step type belongs to another module. And it must stay open, because a value that is present and **not** an array is
   * refused with `invalid-argument` rather than ignored - a caller has to be able to construct the bad value to see the
   * refusal, exactly as with `id`.
   */
  readonly steps?: unknown;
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

/**
 * The product's policy, as the script reaches it through the build.
 *
 * **`applyPolicy` is the shipped `applyEmissionPolicy`**, typed structurally here rather than imported, because this
 * declaration file exists so a test can import a `.mjs` module and the product's types are not visible from it.
 */
export interface RecutOptions {
  readonly pathClass?: (path: string) => string;
  /**
   * **The product's `applyEmissionPolicy`, typed so the real function is assignable without a cast at the call site.**
   * `steps` is `readonly never[]` because the step type belongs to the product module and this file is a declaration for
   * a `.mjs`; `never` accepts every step list and nothing here constructs one.
   */
  readonly applyPolicy?: (
    items: readonly RecutSubject[],
    steps: readonly never[],
  ) => { readonly kept: readonly unknown[] };
}

/** One item handed to the product's policy: a row's position and the three facts the steps read. */
export interface RecutSubject {
  entry: number;
  path: string;
  category?: string;
  pr: string;
}

/** Score one rule over the artifact's own rows. */
export declare function recut(
  artifact: unknown,
  rule: RecutRule,
  options?: RecutOptions,
): RecutScore;

/** Every rule this artifact can score, and a named refusal for each one it cannot. */
export declare function priceEveryRule(
  artifact: unknown,
  options?: RecutOptions,
): {
  scored: RecutScore[];
  refused: { rule: string; code: string; message: string }[];
};

/** One field's disagreement between two statements about the same rows. */
export interface RecordDrift {
  readonly against: 'bitmap-vs-replay' | 'bitmap-vs-published';
  readonly field: string;
  readonly recorded: number;
  readonly computed: number;
}

/**
 * The figure the artifact publishes for our arm (`scoring.fileSemantic.our`).
 *
 * **Named fields for the two counts a comparison reads, and an index signature for the rest.** The published block is
 * written by the harness rather than by this module, so it carries the corpus's own protocol fields beside the counts -
 * and a reader checking `published.coveredGoldens` should not have to index a bag of `unknown`.
 */
export interface PublishedFigure {
  readonly findings?: number;
  readonly goldens?: number;
  readonly hitNewGt?: number;
  readonly coveredGoldens?: number;
  readonly crossFileVerdicts?: number;
  readonly precision?: number;
  readonly recall?: number;
  readonly f1?: number;
  readonly [field: string]: unknown;
}

/** The artifact read against itself: what the run kept, what its rule keeps, and what it published. */
export declare function recordAgrees(
  artifact: unknown,
  options?: RecutOptions,
): {
  bitmap: RecutScore | null;
  replay: RecutScore | null;
  published: PublishedFigure | null;
  agreements: string[];
  drift: RecordDrift[];
  refused: { rule: string; code: string; message: string }[];
};

/** Whether a `--check` report is a pass: no drift, and every refusal accepted by the caller. */
export declare function recordAuditClean(
  report: {
    readonly drift: readonly unknown[];
    readonly refused: readonly { readonly rule: string; readonly code: string }[];
  },
  options?: { readonly allowUnlocatedPublished?: boolean },
): boolean;

/** One value's population: rows, how many of them reach anything, and how many goldens that is. */
export interface RowProfileGroup {
  readonly value: string;
  readonly rows: number;
  readonly reaching: number;
  readonly goldens: number;
  /** An upper bound on what keeping this group alone would buy, not the corpus's precision. */
  readonly hitRate: number;
}

/** Which population each recorded fact carries, and which facts the record does not carry. */
export declare function rowProfile(
  artifact: unknown,
  options?: RecutOptions,
): {
  rows: number;
  reaching: number;
  groups: { category: RowProfileGroup[]; pathClass: RowProfileGroup[]; inDiff: RowProfileGroup[] };
  missing: string[];
};

/** The fields a record must carry for every rule above to be scorable. */
export declare const REQUIRED_ROW_FIELDS: readonly string[];
