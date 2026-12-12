// @code-analyzer — the declaration for `scripts/aacr-cut-admissibility.mjs`
//
// **The verdict is a row, and the row carries why.** Every field a reader of `benchmarks/aacr-cut-admissibility.json`
// quotes is typed here, so a test that read the artifact as `any` could not let the prose and the file drift apart
// without a red run - which is the class of defect §266.6 paid for.

/** The artifact this reading judges. */
export declare const OPERATING_POINT_PATH: string;

/** The rule the reading applies, and the only place the bar is written down. */
export declare const RULE_PATH: string;

export declare const READING_VERSION: string;

/** The promotion rule, flattened to the fields a verdict cites. */
export interface Bar {
  readonly version: number;
  readonly metric: string;
  readonly primary: string;
  readonly minimumDelta: number;
  readonly guards: { readonly precision: number; readonly recall: number };
  readonly minimumSample: { readonly pullRequests: number; readonly goldens: number };
}

/** One cut, judged. */
export interface Verdict {
  readonly cut: string;
  readonly emitted: number;
  readonly tp: number;
  readonly precision: number;
  readonly recall: number;
  readonly f1: number;
  readonly delta: number;
  readonly shortfall: number;
  readonly passesResolution: boolean;
  readonly passesGuards: boolean;
  readonly passesSample: boolean;
  readonly admissible: boolean;
  /** The reference comments the cut would have had to be credited for, at its own comment count, to clear the bar. */
  readonly goldensShortOfBar: number;
}

/** One operating point, read as an incumbent. */
export interface Incumbent {
  readonly cut: string;
  readonly emitted: number;
  readonly tp: number;
  readonly precision: number;
  readonly recall: number;
  readonly f1: number;
}

/** The artifact `admissibility` returns, and the shape `benchmarks/aacr-cut-admissibility.json` holds. */
export interface CutAdmissibility {
  readonly version: string;
  readonly comment: readonly string[];
  readonly rule: Bar;
  readonly rowSet: {
    readonly pullRequests: number;
    readonly goldens: number;
    readonly findings: number;
    readonly sampleSufficient: boolean;
  };
  readonly incumbent: Incumbent;
  readonly resolution: number;
  readonly target: number;
  readonly verdicts: readonly Verdict[];
  readonly admissible: readonly string[];
  readonly best: {
    readonly cut: string;
    readonly f1: number;
    readonly delta: number;
    readonly shortfall: number;
    readonly goldensShortOfBar: number;
  };
  readonly honest: {
    readonly cut: string;
    readonly folds: number;
    readonly majorityFolds: number;
    readonly f1: number;
    readonly delta: number;
  } | null;
  readonly exhausted: boolean;
  readonly whyClosed: readonly string[];
  readonly excluded: readonly { readonly field: string; readonly why: string }[];
}

/**
 * **The promotion rule applied to every cut the policy can move.** Throws rather than returning a reading with no
 * incumbent, no challengers, or a bar that is not there.
 */
export declare function admissibility(input: {
  readonly operatingPoint: unknown;
  readonly rule: unknown;
}): CutAdmissibility;

/**
 * **The identities, asserted where a test can reach them.** The last one is the claim: a file that says the axis is
 * exhausted while one of its rows clears the bar is refused.
 */
export declare function assertAdmissibility(reading: CutAdmissibility): string;
