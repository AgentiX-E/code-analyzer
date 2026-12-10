// How long a link check actually keeps asking before it decides a host is dead.
//
// The number that matters is not `--max-retries`. It is the window those retries span, and lychee's default wait
// between them is one second — so the `--max-retries 3` this repository carried for months bought a **three second**
// window. On 2026-12-10 the documentation job failed on a single `[500]` from a vendor home page that answered `200`
// six minutes later; three samples taken in the first three seconds of a bad edge node cannot tell that apart from a
// dead host. The arithmetic is trivial and nobody had written it down, which is why it is a function here: a window is
// something you can assert, and a default you did not read is not a default you chose.

/** lychee's documented default when `--retry-wait-time` is absent (README, `lychee --help`). */
export const DEFAULT_RETRY_WAIT_SECONDS = 1;

/** The shortest window that is allowed to be called a retry. Twenty seconds crosses a CDN node rotation. */
export const MINIMUM_WINDOW_SECONDS = 20;

/**
 * The window `args` buys, in seconds, or `null` when the text carries no `--max-retries`.
 *
 * Reads the two long forms only. A short form (`-r 5`) is accepted too because lychee accepts it, and a checker that
 * silently ignored the form an author used would report a window shorter than the one in the file.
 */
export function retryWindow(args) {
  const retries = readNumber(args, '--max-retries', null);
  if (retries === null) return null;
  const wait = readNumber(args, '--retry-wait-time', DEFAULT_RETRY_WAIT_SECONDS, '-r');
  return { retries, waitSeconds: wait, windowSeconds: retries * wait };
}

function readNumber(args, long, fallback = null, short = null) {
  const escaped = long.replace(/[-]/g, '\\-');
  const patterns = [`${escaped}[\\s=]+(\\d+)`];
  if (short !== null) patterns.push(`(?:^|\\s)${short}\\s+(\\d+)`);
  for (const pattern of patterns) {
    const match = new RegExp(pattern).exec(args);
    if (match !== null) return Number.parseInt(match[1], 10);
  }
  return fallback;
}
