/**
 * **The declarations exist because the module is JavaScript and the tests are TypeScript.**
 *
 * `tsconfig.tests.json` typechecks the tests, and a `.mjs` import without declarations is `any` - which is how a typo in
 * a field name survives to a table that reads plausibly and adds up wrong. The types here are the ones the module
 * actually honours: a finding is whatever the artifact wrote, and the only fields this arithmetic reads are named.
 */

/** One finding as an artifact stores it. **Only the fields the arithmetic reads are required.** */
export interface EmittedFinding {
  readonly pr?: string;
  readonly path?: string;
  readonly startLine?: number;
  readonly endLine?: number;
  readonly category?: string;
  readonly severity?: string;
  /** **Which producer filed the finding**, as the artifact's ranked rows carry it. */
  readonly lane?: string;
  /** **The same thing under the name the command's findings use**, because `joinLensFindings` writes the lens here. */
  readonly lens?: string;
  /** The field a report's findings carry, which `drop-path-class` reads when `path` is absent. */
  readonly filePath?: string;
  readonly actionable?: boolean;
  /** Whether the range covers an added line, in the top-level home a report has carried it in. */
  readonly grounded?: boolean;
  /**
   * The features an artifact wrote beside a finding, of which this arithmetic reads exactly one.
   *
   * **An index signature rather than `{ grounded?: boolean }`**, because a type whose every property is optional is a
   * *weak* type to TypeScript and an object with no property in common with it is refused - so a caller's own
   * `{ agreement?: number }` stopped compiling the day a second feature was named here. The row is whatever the run
   * wrote; `groundedIn` reads `grounded` from it and ignores the rest.
   */
  readonly features?: { readonly grounded?: boolean; readonly [feature: string]: unknown };
  readonly score?: number | { readonly score?: number; readonly actionable?: boolean };
  /** How many independent findings agreed on this one, in the top-level home a report finding carries it. */
  readonly agreement?: number;
  /** The golden indices this finding's judge verdicts allow it to claim, **within its own pull request**. */
  readonly matchedGoldens?: readonly number[];
}

export type CutStep =
  | { readonly kind: 'drop'; readonly categories: readonly string[] }
  | { readonly kind: 'keep-category'; readonly categories: readonly string[] }
  | { readonly kind: 'drop-path-class'; readonly classes: readonly string[] }
  | { readonly kind: 'gate' }
  /** **Keep only comments whose range covers a line the change added.** The one step that asks about the comment. */
  | {
      readonly kind: 'require-grounded';
      /**
       * The categories the requirement does not apply to, because their subject is not a line.
       *
       * Absent exempts nothing, and an empty list is refused by the spelling rather than read as "exempt everything".
       */
      readonly except?: readonly string[];
      /**
       * **The producers the requirement does not apply to**, named in the pipeline's taxonomy rather than the report's.
       *
       * A second field rather than a second value in the first one: §271's list is read against `category` and the
       * population it was about is the lane, so a step that could not say which field it meant could not be checked
       * against the comments it removed. A comment either list names is kept.
       */
      readonly exceptLanes?: readonly string[];
    }
  /** **Keep only comments at least `min` independent findings agreed on** (the engine's same-site merge count). */
  | { readonly kind: 'require-agreement'; readonly min: number }
  | { readonly kind: 'budget'; readonly k: number }
  /** At most `k` comments of these categories **per pull request**, ranked by the score the budget ranks by. */
  | { readonly kind: 'quota'; readonly categories: readonly string[]; readonly k: number };

export interface Point {
  readonly emitted: number;
  readonly truePositives: number;
  readonly falsePositives: number;
  readonly falseNegatives: number;
  readonly precision: number;
  readonly recall: number;
  readonly f1: number;
}

export function maximumMatchingByPullRequest(
  findings: readonly EmittedFinding[],
  creditOf: (finding: EmittedFinding) => readonly number[],
): number;

/**
 * The same matching, keeping the identities: one `Map` from pull request to `golden index -> position`.
 *
 * The paired comparison needs *which* reference comments were bought, and computing them twice would be two
 * implementations of one pairing.
 */
export function matchingByPullRequest(
  findings: readonly EmittedFinding[],
  creditOf: (finding: EmittedFinding) => readonly number[],
): ReadonlyMap<string, ReadonlyMap<number, number>>;

export function pullRequestOf(finding: EmittedFinding | undefined): string;

export function score(
  findings: readonly EmittedFinding[],
  creditOf: (finding: EmittedFinding) => readonly number[],
  goldens: number,
): Point;

/**
 * **F1 as credit over the sum of its denominators** - the cancelled form of `2PR/(P+R)`, and the form that prices an
 * added comment: one more comment earns its place when its own precision exceeds `TP/(C+G)`, which is half the F1 it
 * joins. Published rather than private so a reader can check a threshold against the figure it came from.
 */
export function f1FromCounts(truePositives: number, emitted: number, goldens: number): number;

/** **Half the point's F1**, the precision an added comment needs to raise F1 rather than lower it. */
export function breakEvenPrecision(point: Point | undefined): number | null;

/** **One point projected onto a run that wrote `comments` more comments**, `truePositives` of them credited. */
export function projectAddition(
  point: Point | undefined,
  added: { readonly comments: number; readonly truePositives: number },
): Point & { readonly delta: number };

export function applyCut(
  findings: readonly EmittedFinding[],
  steps: readonly CutStep[],
): EmittedFinding[];

/**
 * The inverse of `parseCut`: `null` when a step's kind has no spelling, **never a partial one** - a shortened cut
 * relabelled as this artifact's would be a figure nobody can trace back to a policy.
 */
export function cutFromSteps(steps: readonly CutStep[] | undefined): string | null;

/** The kinds `cutFromSteps` can spell, so a caller can name the one it could not. */
export const SPELLABLE_CUT_KINDS: readonly string[];

export function describeCut(steps: readonly CutStep[]): string;

/**
 * **Whether a finding stands on a line the change added.**
 *
 * One predicate for three callers - the product's `require-grounded` step, this cut arithmetic, and the instrument that
 * prices the device - and **absent is false**, because a comment whose position nobody recorded cannot be promised to sit
 * on the change.
 */
export function groundedIn(finding: EmittedFinding | null | undefined): boolean;

/**
 * **Whether a finding is exempt from a grounding requirement**, read against one of two taxonomies and the caller says
 * which - `category` (what a report says a finding is) or `lane` (which producer filed it).
 */
export function exemptFrom(
  names: readonly string[] | null | undefined,
  finding: EmittedFinding | null | undefined,
  by?: 'category' | 'lane',
): boolean;

/** **How many independent findings agreed on a comment**, from `agreement` or `features.agreement`; absent reads 1. */
export function agreementIn(finding: EmittedFinding | null | undefined): number;

/** **The producer's own filing of a finding**, from the artifact's `lane` or the command's `lens`. */
export function laneOf(finding: EmittedFinding | null | undefined): string;

/** The class a path belongs to, from the path alone - the analysis side's copy of the product's classifier. */
export function pathClassOf(path: string | null | undefined): string;

export function registeredCuts(
  budgets?: readonly number[],
): ReadonlyArray<{ readonly steps: readonly CutStep[] }>;

export function parseCut(text: string): CutStep[];

export const TABLE_HEADER: string;

export function formatRow(label: string, point: Point, width?: number): string;

/** The score the budget step sorts by, exported because a second reader of one ranking is how two orders diverge. */
export function scoreOf(finding: EmittedFinding | undefined): number;

/** One row of the table an artifact carries: the cut, the steps that reproduce it, and the point it was scored at. */
export interface OperatingPointRow extends Point {
  readonly cut: string;
  readonly steps: readonly CutStep[];
}

/**
 * **The registered cuts, scored, as rows an artifact carries beside the `rankedFindings` they were computed from.**
 *
 * `goldens` is the corpus denominator (`truePositives + falseNegatives` at the published point), never the cut's own
 * misses.
 */
export function operatingPointTable(
  findings: readonly EmittedFinding[],
  goldens: number,
  budgets?: readonly number[],
): OperatingPointRow[];
