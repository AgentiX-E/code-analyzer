/** One record of verdicts: a corpus, a reviewer's findings, and one count per pull request. */
export interface AacrRecord {
  readonly name: string;
  readonly version: string;
  readonly runId: string;
  /** The budget the artifact was dispatched at, or `null` when it publishes none. */
  readonly budget: number | null;
  readonly judge: unknown;
  readonly findings: readonly Readonly<Record<string, unknown>>[];
  readonly goldens: ReadonlyMap<string, number>;
  readonly rows: readonly string[];
  readonly totalGoldens: number;
}

/** A cut's arithmetic at one point, as `operating-point.mjs` scores it. */
export interface AacrPoint {
  readonly emitted: number;
  readonly truePositives: number;
  readonly falsePositives: number;
  readonly falseNegatives: number;
  readonly precision: number;
  readonly recall: number;
  readonly f1: number;
}

export declare function readRecord(json: unknown, options?: { name?: string }): AacrRecord;
export declare function sharedRows(left: AacrRecord, right: AacrRecord): string[];
export declare function restrict(record: AacrRecord, rows: readonly string[]): AacrRecord;
export declare function repoint(
  record: AacrRecord,
  findings: readonly Readonly<Record<string, unknown>>[],
): AacrRecord;
export declare function shippedSteps(budget?: number): readonly Readonly<Record<string, unknown>>[];
/** The budget a record's own artifact publishes, and twelve when it publishes none. */
export declare function budgetOf(record: AacrRecord | undefined): number;
export declare function pointOf(record: AacrRecord, steps: readonly unknown[]): AacrPoint;
export declare const rate: (value: number) => number;
export declare function signTest(better: number, worse: number): number;
export declare function wilson(
  successes: number,
  trials: number,
  z?: number,
): { readonly rate: number; readonly low: number; readonly high: number };

/**
 * **How many rows a filter moved**, as a pair of counts and the exact sign test's tail on them.
 *
 * `keeps` decides which of a row's cut findings survive the filter; the row's F1 is compared before and after, and a row
 * that does not move is `unchanged` rather than a win.
 */
export declare function rowsMoved(
  record: AacrRecord,
  steps: readonly unknown[],
  keeps: (finding: { readonly [field: string]: unknown }) => boolean,
): { better: number; worse: number; unchanged: number; p: number };
