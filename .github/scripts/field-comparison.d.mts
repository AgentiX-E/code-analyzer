/**
 * **The declarations for the one table that scores every arm with one prompt**, so the workflow's script can be imported by a
 * test without an implicit `any`. Only the four pure functions are declared: `main()` reads a corpus, spends a judge
 * credential and writes an artifact, and a test that called it would be a test that spends money.
 */

/** The prompt for one candidate-golden pair, worded as `step3_judge_comments.py` words it. */
export declare function promptFor(golden: string, candidate: string): string;

/** Every tool the table can score: the corpus's own, plus every tool our candidates file carries. */
export declare function toolsToScore(
  data: Record<string, { readonly reviews?: readonly { readonly tool: string }[] } | undefined>,
  urls: readonly string[],
  ours: Record<string, Record<string, readonly unknown[]> | undefined>,
): string[];

/** The two arms: our tool and every other tool in our candidates file, which is where a replayed competitor lives. */
export declare function armsToScore(
  urls: readonly string[],
  ours: Record<string, Record<string, readonly unknown[]> | undefined>,
  tool: string,
): string[];

/**
 * The pull requests the table scores: the URLs our candidates file carries when it exists, else the data's first `limit`.
 * Exported because the five-PR smoke scored the data file's first keys instead of the rows the harness reviewed.
 */
export declare function prUrlsToScore(
  data: Record<string, unknown>,
  ours: Record<string, unknown>,
  limit: number,
): string[];
