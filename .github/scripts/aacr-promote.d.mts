// **Declarations for the promoter**, because the test suite imports it directly and the type-check gate refuses an
// implicit any rather than recording one.

export {
  type PromotionArm,
  type PromotionDecision,
  type PromotionRejection,
  type ReviewDefaultsFile,
  type PromotionRuleFile,
} from './lib/review-defaults.d.mts';

import type {
  PromotionArm,
  PromotionDecision,
  ReviewDefaultsFile,
} from './lib/review-defaults.d.mts';

/** The knobs an artifact describes, with the evidence that the run read them. */
export function knobsOf(artifact: unknown): {
  knobs: Record<string, unknown>;
  missing: string[];
  unproven: string[];
};

/** Where each knob's value lives in an artifact, and what proves the run read it. */
export const KNOB_EVIDENCE: Readonly<
  Record<
    string,
    {
      read: (artifact: unknown) => unknown;
      applied: (artifact: unknown, value: unknown) => boolean;
      where: string;
    }
  >
>;

/** The coverage set a paired test needs, or `null` when the artifact predates the per-golden field. */
export function coverageOf(artifact: unknown): Set<string> | null;

/** A metric by dotted path, or `null` when the artifact does not carry it. */
export function metricAt(artifact: unknown, path: string): number | null;

/** Apply the rule to a set of arms. Never writes; the CLI is what writes. */
export function promote(input: {
  arms: readonly PromotionArm[];
  defaults: { knobs: Record<string, unknown> };
  rule: {
    readonly version: number;
    readonly metric: string;
    readonly minimumDelta: number;
    readonly requirePaired: boolean;
    readonly guards: { readonly precision: number; readonly recall: number };
    readonly minimumSample: { readonly pullRequests: number; readonly goldens: number };
  };
}): PromotionDecision;

/** The configuration file a promotion produces, with its provenance. */
export function defaultsWith(
  decision: PromotionDecision,
  defaults: ReviewDefaultsFile,
  extra: { resolvedAt: string; runUrl?: string | null; ruleVersion: number },
): ReviewDefaultsFile & Record<string, unknown>;

/** The rule against a fixture whose answer was written before the arithmetic was. Returns a line or throws. */
export function selfTest(): string;

/**
 * The CLI's arguments, split into what is a directory and what is a value.
 *
 * Declared because the workflow's own invocation is what broke: `--out` and `--run-url` take values, and a parser that
 * reads every non-flag argument as an arm asks the promoter to open `/tmp/promotion.json/aacr-bench.json`. **A case
 * asserts this split**, so the shape the workflow uses is the shape the CLI is proven to accept.
 */
export function parseArguments(argv: readonly string[]): {
  positionals: string[];
  flags: Set<string>;
  outPath: string | null;
  runUrl: string | null;
};

/**
 * The arms a set of roots names, each with the artifact it holds and the name the record will print.
 *
 * **Found at the depth the layout has** (`<root>/<artifact>/benchmarks/aacr-bench.json`), and **named after the
 * artifact** rather than after the folder that holds the JSON, which is `benchmarks` for every arm and therefore a
 * label that distinguishes nothing.
 */
export function readArtifacts(roots: readonly string[]): PromotionArm[];
