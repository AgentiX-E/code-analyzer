// **Declarations for the paired test the review benchmarks share**, because a p-value read through `any` is a number
// whose type nobody checked. `file-semantic-pair.mjs` and `aacr-ablation-compare.mjs` both call these functions, and a
// test that pins the tail has to see the same signature the callers do.

/** `n choose k`, as a float: the counts are tens and the answers are far inside the safe range. */
export declare function choose(n: number, k: number): number;

/** The two-sided exact McNemar tail over the discordant pairs. `1` when there are none. */
export declare function exactMcNemar(oursOnly: number, theirsOnly: number): number;

/** The pairing over two coverage sets keyed `${pullRequestKey}#${goldenIndex}`. */
export declare function pairedComparison(
  oursCoverage: ReadonlySet<string>,
  theirsCoverage: ReadonlySet<string>,
): {
  both: number;
  oursOnly: number;
  theirsOnly: number;
  pValue: number;
  verdict: string;
};
