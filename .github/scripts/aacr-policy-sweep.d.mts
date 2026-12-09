import type {
  EmissionOutcome,
  EmissionStep,
  EmissionSubject,
} from '../../packages/intelligence/src/review/emission-policy.js';

/**
 * **The cut, supplied by the caller rather than imported by the module.**
 *
 * Typed as the product's own signature rather than as a looser function type: a sweep whose `applyPolicy` had a shape the
 * engine does not have would compile and then price a different cut. The command line passes `applyEmissionPolicy` from
 * `dist/`; a test passes the same function from source, and neither needs a cast.
 */
export type ApplyPolicy = <T extends EmissionSubject>(
  items: readonly T[],
  steps?: readonly EmissionStep[],
) => EmissionOutcome<T>;

/** A bench artifact, as far as the sweep reads it: the findings in rank order, the goldens per pull request, the steps. */
export interface SweepFinding {
  readonly pr: string;
  readonly path?: string;
  readonly category: string;
  readonly severity: string;
  readonly score?: number;
  readonly features?: { readonly namesSymbol?: boolean; readonly agreement?: number | null };
  readonly matchedGoldens: readonly number[];
}

export interface SweepPull {
  readonly pr: string;
  readonly goldens: number;
  readonly findings: readonly SweepFinding[];
}

/** The four counts and the three ratios every row is made of. */
export interface SweepPoint {
  readonly emitted: number;
  readonly truePositives: number;
  readonly falsePositives: number;
  readonly falseNegatives: number;
  readonly precision: number;
  readonly recall: number;
  readonly f1: number;
}

export interface SweepRow {
  readonly policy: string;
  readonly steps: string;
  readonly full: SweepPoint;
  readonly calibration: SweepPoint;
  readonly holdout: SweepPoint;
}

export interface SweepResult {
  readonly pulls: number;
  readonly goldens: number;
  readonly findings: number;
  readonly rows: readonly SweepRow[];
}

/** The published point an artifact records for one cut, which is the figure the replay must land on. */
export interface SweepPublishedPoint {
  readonly k: number;
  readonly truePositives: number;
  readonly precision: number;
  readonly recall: number;
  readonly f1: number;
}

/** The three fields of an artifact this module reads, named rather than left as an index signature. */
export interface SweepArtifactRecord {
  readonly emissionRules?: Record<
    string,
    { readonly steps?: readonly Record<string, unknown>[]; readonly point?: SweepPublishedPoint }
  >;
  readonly coverage?: { readonly byPullRequest?: readonly { pr: string; goldens: number }[] };
  readonly rankedFindings?: readonly SweepFinding[];
  readonly operatingPoints?: readonly unknown[];
}

export interface SweepArtifact {
  readonly artifact: SweepArtifactRecord;
  readonly pulls: readonly SweepPull[];
  readonly shippedSteps: readonly Record<string, unknown>[];
  readonly previousSteps: readonly Record<string, unknown>[];
}

export declare function maximumMatching(matches: readonly (readonly number[])[]): number;
export declare function ratios(input: {
  emitted: number;
  truePositives: number;
  goldens: number;
}): SweepPoint;
export declare function scorePolicy(input: {
  pulls: readonly SweepPull[];
  policy: { steps: readonly Record<string, unknown>[]; allow: (finding: SweepFinding) => boolean };
  /** The cut itself, supplied rather than imported: the product's engine at the command line, its source in a test. */
  applyPolicy: ApplyPolicy;
  pullFilter?: (pull: SweepPull) => boolean;
}): SweepPoint;
export declare function halfOf(url: string): 'calibration' | 'holdout';
export declare function stepsFrom(
  artifact: SweepArtifactRecord,
  key: string,
): Record<string, unknown>[] | null;
export declare function readArtifact(path: string): SweepArtifact;
export declare function sweep(artifact: SweepArtifact & { applyPolicy: ApplyPolicy }): SweepResult;
export declare function markdownTable(result: SweepResult): string;
/** The competitor's per-category volume and precision, read from a recorded baseline on the artifact's own pull requests. */
export declare function competitorProfile(
  baseline: {
    readonly pulls?: Record<string, { readonly detail?: readonly Record<string, unknown>[] }>;
  },
  pulls: readonly SweepPull[],
): {
  readonly pullsInBaseline: number;
  readonly pullsCompared: number;
  readonly emitted: number;
  readonly credited: number;
  readonly rows: readonly {
    readonly category: string;
    readonly emitted: number;
    readonly credited: number;
    readonly precision: number;
  }[];
};
export declare const POLICIES: readonly {
  readonly name: string;
  readonly steps: 'shipped' | 'previous' | readonly Record<string, unknown>[];
  readonly allow: (finding: SweepFinding) => boolean;
}[];
