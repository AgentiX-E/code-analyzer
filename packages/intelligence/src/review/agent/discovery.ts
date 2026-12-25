// @code-analyzer/intelligence — the one discovery question asked after the reading rounds
//
// **What this pass is for.** On the Martian Code Review Bench the folded reading agent at emission budget 7 reads
// 160 comments / 63 true positives (R-336, 0.3784 / 0.3899) and 165 / 62 (R-337, 0.3669 / 0.3653). The two $0 pricing
// rounds split every missed golden: §393 placed 101/104 of them on symbols the diff itself writes and closed the
// read-side device; §395 measured that the comments at the golden's symbol state another claim (near-worded 2/49 and
// 1/62) and closed rewriting, and that a pass firing once per unmentioned diff symbol would need 1 549 credits for
// 38–48 reachable goldens and closed blind coverage. **What is left is discovery**: a concrete claim about the diff
// that no comment the review posted states, at a line the review did not name or named for something else.
//
// **The device and its price.** One further call per pull request, after the reading rounds, shown the diffs and the
// comments the review already filed and asked for at most `cap` claims that none of them makes. At the registered cap
// of two per pull request the pass can add at most 100 comments over the fifty pull requests; on the committed draws
// that needs the added comments to be right 0.21 (R-336) and 0.23 (R-337) of the time to clear the all-173 floor,
// against an incumbent emitted precision of 0.3938 and 0.3758. §397 registers the rule (`discovery-open` because the
// bar sits below the reader's own precision on both draws) and the fresh arm that reads it.
//
// **What this file holds.** The prompt builder and the rails that do not need a model: the registered cap, the diff
// ceiling and the listing of prior comments as "what you already said". The agent calls it once when `discovery > 0`
// and appends what it files to the same drafts the reading rounds produced, so grounding, the per-file ceiling, the
// precision filter and the fold run on those comments exactly as they run on the rest.

import type { DraftComment } from './tools.js';

/** Characters of diff text the discovery call may be shown; the reading rounds saw up to 24 000 per file. */
export const DISCOVERY_DIFF_MAX_CHARS = 48_000;

/** Characters of each already-filed comment the call is told about. */
export const DISCOVERY_FILED_MAX_CHARS = 280;

/** Characters of system text carried with the discovery prompt. */
export const DISCOVERY_HEAD = `You are the same senior engineer who has just reviewed this pull request and filed the comments listed below.

**What you are asked for.** Read the diff once more and report concrete defect claims that the listed comments do NOT already make. A claim is new only when the code it is about, and the thing that goes wrong, are both different: a rewording, a broader restatement, or a consequence of a comment already listed does not count. Look at added lines no comment names, and at added lines one comment names for a **different** problem.

**Rule 1: file at most the number of new findings this prompt states for the whole pull request, and none when you cannot support one from the code.** Silence is the common and correct answer.

**Rule 2: \`existing_code\` is copied verbatim from the file as it stands after the change** - whole lines, no ellipsis, no line numbers, no re-indentation. It is how the finding is located; a quote that is not in the file is discarded.

**Rule 3: only defects this change introduces, in code it adds or changes.** Say what goes wrong and what to do instead, naming the concrete values.

**Rule 4: call \`file_comment\` once with the new findings (or not at all), then call \`task_done\`.**`;

/** One already-filed comment as the discovery call is told about it. */
export function filedLine(comment: Pick<DraftComment, 'path' | 'content'>, at: number): string {
  const body = comment.content.replace(/\s+/g, ' ').trim().slice(0, DISCOVERY_FILED_MAX_CHARS);
  return `${String(at + 1)}. ${comment.path}: ${body}`;
}

/** The diffs of the changed files, clipped to the discovery ceiling. */
export function discoveryDiffs(
  entries: ReadonlyArray<{ path: string; diff: string }>,
  ceiling: number = DISCOVERY_DIFF_MAX_CHARS,
): string {
  const parts: string[] = [];
  let spent = 0;
  for (const entry of entries) {
    if (spent >= ceiling) break;
    const room = ceiling - spent;
    const slice = entry.diff.slice(0, room);
    parts.push(`<file path="${entry.path}">\n${slice}\n</file>`);
    spent += slice.length;
  }
  return parts.length === 0 ? '(no diff text was available)' : parts.join('\n\n');
}

/**
 * **The prompt of the one discovery question.** The already-filed comments come first so the model is told what "new"
 * means before it reads the diff, and the cap is stated twice - in the rule and in the task line - because a model
 * that files three where two were asked for costs the review a denominator.
 */
export function discoveryPrompt(
  entries: ReadonlyArray<{ path: string; diff: string }>,
  filed: ReadonlyArray<Pick<DraftComment, 'path' | 'content'>>,
  cap: number,
): string {
  const listed =
    filed.length === 0
      ? '(none: the reading rounds filed nothing for this pull request, so any supported defect is new)'
      : filed.map((comment, at) => filedLine(comment, at)).join('\n');
  return `${DISCOVERY_HEAD}

**Comments already filed on this pull request (do not restate them):**
<already_filed>
${listed}
</already_filed>

**The diff of this pull request:**
<diff>
${discoveryDiffs(entries)}
</diff>

File at most ${String(cap)} new finding(s) for the whole pull request, then call \`task_done\`.`;
}
