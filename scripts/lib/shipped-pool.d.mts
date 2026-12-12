// @code-analyzer — The one selection a volume test is allowed to thin, declared so the tests can type it
//
// **The list the product posts is not the pool the reviewer considered.** `shippedPool` applies `OUR_SHIPPED_CUT` -
// drop `test`, drop the test path class, keep twelve per pull request - to the rows of the shared row set, because a
// volume test that thins the pre-cut pool spends the competitor's volume on comments this reviewer would never post.

/** One finding as the artefacts carry it: the pull, the site, and the goldens it already matched. */
export interface PooledFinding {
  readonly pr?: string;
  readonly path?: string;
  readonly startLine?: number;
  readonly endLine?: number;
  readonly score?: number;
  readonly actionable?: boolean;
  readonly category?: string;
  readonly matchedGoldens?: readonly number[];
}

/** The rows of the shared set, cut the way this repository ships. Only `ours` is read. */
export declare function shippedPool(
  shared:
    | {
        readonly rows?: readonly { readonly ours: readonly PooledFinding[] }[];
      }
    | undefined,
): PooledFinding[];
