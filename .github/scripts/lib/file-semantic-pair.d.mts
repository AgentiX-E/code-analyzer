// **Declarations for the paired reading, because a test that reads `any` cannot be wrong about a shape.**
//
// The module is plain ESM under `.github/scripts/`, which the TypeScript gate sees only through this file. Without it
// the test asserts against `any` on both sides, and a comparison of two `any`s passes for reasons the test does not name.
//
// **The artifact is typed as `unknown` at the boundary and narrowed inside.** `readPair`'s whole job is to refuse two
// objects that are not the same experiment, so a parameter typed as the shape it expects would move that refusal into a
// cast at the call site - which is where this repository has lost the most time.

/** Why a pair was refused. */
export declare const PAIR_REFUSALS: {
  readonly NO_SCORE: 'no-score';
  readonly NO_COVERAGE: 'no-coverage';
  readonly DIFFERENT_SLICE: 'different-slice';
  readonly DIFFERENT_ROWS: 'different-rows';
  readonly EXTRA_VARIED_FIELD: 'extra-varied-field';
  readonly NOT_VARIED: 'not-varied';
};

/** A refusal that names which precondition failed. */
export declare class PairRefusal extends Error {
  constructor(code: string, message: string);
  readonly code: string;
}

/** One arm's file-semantic reading, as the artifact recorded it. */
export interface ArmScore {
  precision: number;
  recall: number;
  f1: number;
  findings: number;
  coveredGoldens: number | null;
}

/** The pre-registered reading of one two-arm dispatch. */
export interface PairReading {
  variedField: string;
  verdict: 'confirmed' | 'reversed' | 'refused-under-resolution';
  with: ArmScore;
  without: ArmScore;
  delta: { precision: number; recall: number; f1: number; coverage: number };
  paired: {
    both: number;
    withOnly: number;
    withoutOnly: number;
    discordant: number;
    pValue: number;
    testVerdict: string;
  };
  resolution: {
    goldens: number;
    coverage: number;
    splitDifference: number;
    atSmallerArm: number;
    alpha: number;
  };
  slices: {
    with: unknown;
    without: unknown;
    pullRequests: unknown;
    corpus: unknown;
  };
}

/** The key a golden is paired by: `${pullRequestKey}#${goldenIndex}`. */
export declare function coverageKey(pullRequestKey: string, goldenIndex: number): string;

/** The goldens one artifact reached. Refuses an artifact with no coverage table. */
export declare function coverageSetOf(artifact: unknown): Set<string>;

/** One arm's `scoring.fileSemantic.our`, refused rather than defaulted when absent. */
export declare function fileSemanticOf(
  artifact: unknown,
  side: string,
): ArmScore & Record<string, unknown>;

/** The smallest significant difference at this many discordant pairs, as a coverage figure. */
export declare function resolutionAt(
  discordant: number,
  goldens: number,
  alpha?: number,
): { pValue: number; split: number; difference: number; resolution: number };

/** Every configuration key whose value differs between the two artifacts. */
export declare function variedFields(withArtifact: unknown, withoutArtifact: unknown): string[];

/** Throws a {@link PairRefusal} unless the two artifacts are one experiment. */
export declare function assertPaired(
  withArtifact: unknown,
  withoutArtifact: unknown,
  variedField: string | readonly string[],
): void;

/** The reading, computed from the two artifacts and nothing else. */
export declare function readPair(
  withArtifact: unknown,
  withoutArtifact: unknown,
  options?: { variedField?: string | readonly string[] },
): PairReading;

/** The reading as the markdown a report quotes. */
export declare function renderPair(reading: PairReading): string;
