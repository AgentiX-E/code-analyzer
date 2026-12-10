/**
 * **The declaration for `link-retry-window.mjs`, so a test can read the arithmetic the job runs on itself.**
 *
 * The script is `.mjs` because the documentation job calls it with plain `node` before lychee runs; the repository keeps
 * a `.d.mts` beside such a script so the same functions can be asserted rather than the printed output (see
 * `anchor-rate.d.mts`). **The number that matters here is a product of two flags**, and a product is exactly the kind of
 * figure a document reports without anyone recomputing it.
 */

/** What the lychee arguments buy: the retries, the wait between them, and the window they span. */
export interface RetryWindow {
  retries: number;
  waitSeconds: number;
  windowSeconds: number;
}

/** The outcome of the job's own preflight, with the arithmetic it printed. */
export interface WindowCheck {
  ok: boolean;
  detail: string;
  window?: RetryWindow;
}

/** lychee's documented default when `--retry-wait-time` is absent. */
export const DEFAULT_RETRY_WAIT_SECONDS: number;

/** The shortest window that is allowed to be called a retry. */
export const MINIMUM_WINDOW_SECONDS: number;

export function retryWindow(args: string): RetryWindow | null;

export function lycheeArgs(text: string): string | null;

export function checkWorkflow(text: string): WindowCheck;
