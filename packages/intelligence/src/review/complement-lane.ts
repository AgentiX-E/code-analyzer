// @code-analyzer/intelligence — the other thing at a line the review already commented on
//
// **The population this pass exists for.** On the AACR record the shipped reviewer already comments on the line of
// 434 of the 683 absent goldens (63.5 %), and a hand-read sample of forty of those seats found **39 make a different
// claim and one the same claim in other words** (§267.6). A device that emits more comments cannot repair that bucket
// unless it says something else at the same place: the pool carries a comment on the line and the judge credited a
// different reference comment sitting there.
//
// **What this pass is.** One call per file that already carries at least one finding. The call sees the patch and a
// numbered list of the comments the review already posted at lines of this file, and is asked for at most one further
// concrete problem at a line that already carries a comment - a different claim, not a rewording. It is not a sixth
// defect lane: the lanes hunt for defects on the whole diff, and this pass reads only the sites where the review has
// already spoken, told what it said so it cannot repeat it.
//
// **Why the pass is aimed rather than general.** The credit price (`benchmarks/aacr-credit-price.json`) and aim table
// (`benchmarks/aacr-credit-aim.json`) size the bar: a fold needs 35 credits at no extra comments, while one comment per
// at-line absent golden needs 129 of 434 (29.72 %), and by family defects need 71 of 167 (42.51 %) and conventions 74
// of 180 (41.11 %). A pass that adds one comment per already-commented site therefore has to convert its own
// emissions at roughly two in five to pay the promotion rule.
//
// **What the rails refuse, and why each is a paid silence otherwise.** A candidate outside an added line is a comment
// this pull request cannot carry; a candidate more than `AT_LINE_WINDOW` lines from every existing comment is not an
// at-line claim and belongs to the lanes; a candidate whose content words largely repeat an existing comment at the same
// site is a rewording the judge already credited once. The ceiling is three per file for the same reason the remark
// pass has one: the pass competes with the five lanes for the pull request's slots.

import { numberedAddedLines } from './adjudication/patch-lines.js';
import {
  composeLanePrompt,
  describeTarget,
  selectionContract,
  type LLMFinding,
  type PromptContext,
} from './llm/prompts.js';

/** The furthest a finding may sit from an existing comment and still be an at-line second claim. */
export const AT_LINE_WINDOW = 3;

/** At most one extra concern per file site, and at most this many per file overall. */
export const COMPLEMENT_PER_FILE_CEILING = 3;

/** Content-word overlap at or above which a candidate is a rewording of a comment already at the site. */
export const COMPLEMENT_DUPLICATE_SHARE = 0.5;

/** What the rails refused, so a pass that filed nothing can be read rather than guessed at. */
export interface ComplementSelection {
  readonly kept: readonly LLMFinding[];
  /** Candidates outside every added line of the patch. */
  readonly notAddedLine: number;
  /** Candidates that did not sit within `AT_LINE_WINDOW` of any existing comment. */
  readonly notAtSite: number;
  /** Candidates that restated a comment already at the same site. */
  readonly duplicate: number;
  /** Candidates removed by the per-file ceiling. */
  readonly capped: number;
  /** `true` when the text was not a patch, so no coordinate existed and the pass said nothing. */
  readonly notAPatch: boolean;
}

/** The content words two findings are compared by, the same tokenisation the lane dedup uses. */
function contentWords(value: string): Set<string> {
  return new Set(
    value
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((word) => word.length > 3),
  );
}

/** Share of the smaller word set that the other also carries. */
function share(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  for (const word of a) if (b.has(word)) shared += 1;
  return shared / Math.min(a.size, b.size);
}

/** One numbered prior comment, as the prompt lists it. */
export function priorCommentLine(prior: LLMFinding, at: number): string {
  const body = prior.description.replace(/\s+/g, ' ').trim().slice(0, 260);
  return `${at + 1}. line ${String(prior.startLine)}-${String(prior.endLine)} [${String(prior.category)}] ${prior.title}: ${body}`;
}

/**
 * **The rails, applied to what the model said.** Only added lines, within `AT_LINE_WINDOW` of an existing comment,
 * not restating one at that site, and at most `ceiling` kept overall.
 */
export function selectComplements(
  findings: readonly LLMFinding[],
  prior: readonly LLMFinding[],
  patch: string,
  threshold: number = COMPLEMENT_DUPLICATE_SHARE,
  ceiling: number = COMPLEMENT_PER_FILE_CEILING,
): ComplementSelection {
  const numbered = numberedAddedLines(patch);
  if (numbered === null) {
    return { kept: [], notAddedLine: 0, notAtSite: 0, duplicate: 0, capped: 0, notAPatch: true };
  }
  const addedLines = new Set(numbered.map((line) => line.line));
  const priorWords = prior.map((finding) =>
    contentWords(`${finding.title} ${finding.description}`),
  );
  const kept: LLMFinding[] = [];
  let notAddedLine = 0;
  let notAtSite = 0;
  let duplicate = 0;
  let capped = 0;
  for (const finding of findings) {
    if (!addedLines.has(finding.startLine)) {
      notAddedLine += 1;
      continue;
    }
    const atSite = prior
      .map((existing, index) => ({ existing, words: priorWords[index], index }))
      .filter((entry) => Math.abs(entry.existing.startLine - finding.startLine) <= AT_LINE_WINDOW);
    if (atSite.length === 0) {
      notAtSite += 1;
      continue;
    }
    const candidateWords = contentWords(`${finding.title} ${finding.description}`);
    const restates = atSite.some(
      (entry) => entry.words !== undefined && share(entry.words, candidateWords) >= threshold,
    );
    if (restates) {
      duplicate += 1;
      continue;
    }
    if (kept.length >= ceiling) {
      capped += 1;
      continue;
    }
    kept.push(finding);
  }
  return { kept, notAddedLine, notAtSite, duplicate, capped, notAPatch: false };
}

/** The prompt: the existing comments first, then the patch, then the strict output contract. */
export function complementPrompt(ctx: PromptContext, prior: readonly LLMFinding[]): string {
  const listed = prior.map((finding, at) => priorCommentLine(finding, at)).join('\n');
  const head = `You are a second reviewer reading a pull request after the first review has already posted our comments. You are NOT asked to review the whole diff again.

**What you are asked for.** Below is the numbered list of comments this review already posted on lines of this file. For a line that already carries one of those comments, if the diff contains **another concrete problem at that same line** that the posted comment does not mention, report that other problem as one new finding. The claim must be different from the existing comment: not a rewording, not a broader restatement, not a consequence the comment already names.

**Rule 1: one new claim per already-commented line at most, and it must sit within three lines of an existing comment.** A problem on a line nobody commented on is another lane's job, not yours.

**Rule 2: decide it from the added line and the code immediately around it.** Say what the code does that is wrong, who it breaks, and the edit that fixes it. A comment that says "consider whether" or "may be an issue" is refused.

**Rule 3: the line you name must be a line this diff added.**

**Rule 4: silence is a valid answer and the common one.** Most comments already say everything worth saying at their line. At most three new findings for the whole file.

The categories that exist are the repository's review categories: bug, security, performance, maintainability, style, documentation, testing, architecture.

Few-shot example - an existing comment at line 84 says a float literal widens a product; the same line also erases from a vector inside a loop:
Input prior comment: \`1. line 84-84 [maintainability] Float product widened to double by the literal: ...\`
Output:
{
  "findings": [
    {
      "startLine": 84,
      "endLine": 84,
      "severity": "medium",
      "category": "performance",
      "title": "Erase in a loop is quadratic",
      "description": "\`values.erase(it)\` inside the loop over \`values\` shifts every later element on each pass, so the loop is O(n^2) on a container the added line already touches.",
      "suggestion": "Collect survivors and erase once after the loop, or use \`std::remove_if\`."
    }
  ]
}

**Prior comments already posted on this file:**
${listed}

`;
  const tail = `${describeTarget(ctx)}

Diff content:
\`\`\`
${ctx.diffContent}
\`\`\`

${selectionContract(ctx)}

Respond ONLY with the JSON object. Do not include any markdown formatting, explanations, or additional text.`;
  return composeLanePrompt(ctx, head, tail);
}
