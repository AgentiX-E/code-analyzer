// How long a link check actually keeps asking before it decides a host is dead.
//
// The number that matters is not `--max-retries`. It is the window those retries span, and lychee's default wait
// between them is one second — so the `--max-retries 3` this repository carried for months bought a **three second**
// window. On 2026-12-10 the documentation job failed on a single `[500]` from a vendor home page that answered `200`
// six minutes later; three samples taken in the first three seconds of a bad edge node cannot tell that apart from a
// dead host. The arithmetic is trivial and nobody had written it down, which is why it is a function here: a window is
// something you can assert, and a default you did not read is not a default you chose.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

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

export function readNumber(args, long, fallback = null, short = null) {
  // **Every metacharacter, backslash included.** The first version escaped only `-`, which is enough for the two flag
  // names this file passes and wrong as a habit: `\` is a metacharacter too, so a name carrying one would change what
  // the pattern means rather than match itself. CodeQL flagged it as `js/incomplete-sanitization` on 2026-12-11 and was
  // right about the class even though every caller here is a constant - **the escape is a property of the function, not
  // of its current callers**, and a checker that is only correct for today's inputs is the §124 shape one more time.
  const escaped = long.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  const patterns = [`${escaped}[\\s=]+(\\d+)`];
  if (short !== null) patterns.push(`(?:^|\\s)${short}\\s+(\\d+)`);
  for (const pattern of patterns) {
    const match = new RegExp(pattern).exec(args);
    if (match !== null) return Number.parseInt(match[1], 10);
  }
  return fallback;
}

/** The `args: >` scalar `docs.yml` hands lychee, lifted out of the workflow text. */
export function lycheeArgs(text) {
  const start = text.indexOf('          args: >');
  if (start === -1) return null;
  const rest = text.slice(start + '          args: >'.length);
  const end = rest.indexOf('failIfEmpty:');
  return rest.slice(0, end === -1 ? undefined : end);
}

/**
 * **The check, run as a step of the job whose arguments it reads.**
 *
 * Lychee cannot be asked whether its own window is long enough, and the failure this file was written for was a window
 * nobody could see: the arguments sat in a YAML scalar, the wait was a default, and the product of the two was three
 * seconds for months. **A step that computes it and refuses a short one turns a reading into a gate** - and it runs
 * before lychee, so a future edit that shortens the wait fails in a second rather than in a red build with a dead link
 * in it.
 *
 * **What it does not do is decide whether a link is alive.** It answers one question about the arguments and exits; the
 * check that a URL answers 2xx stays lychee's, and this step is no substitute for it.
 */
export function checkWorkflow(text) {
  const args = lycheeArgs(text);
  if (args === null)
    return { ok: false, detail: 'docs.yml no longer hands lychee an `args: >` scalar' };
  const window = retryWindow(args);
  if (window === null) return { ok: false, detail: 'the lychee arguments carry no --max-retries' };
  const { retries, waitSeconds, windowSeconds } = window;
  const detail = `--max-retries ${String(retries)} × --retry-wait-time ${String(waitSeconds)}s = a ${String(
    windowSeconds,
  )}s window`;
  return { ok: windowSeconds >= MINIMUM_WINDOW_SECONDS, detail, window };
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const workflow = readFileSync(join(process.cwd(), '.github/workflows/docs.yml'), 'utf-8');
  const result = checkWorkflow(workflow);
  if (result.ok) {
    console.log(`AACR-LINK-RETRY-WINDOW ok · ${result.detail}`);
  } else {
    console.error(`AACR-LINK-RETRY-WINDOW refuses · ${result.detail}`);
    console.error(
      `A retry window below ${String(MINIMUM_WINDOW_SECONDS)} seconds samples a failing host inside its own outage window and reports the answer as a documentation defect.`,
    );
    process.exit(1);
  }
}
