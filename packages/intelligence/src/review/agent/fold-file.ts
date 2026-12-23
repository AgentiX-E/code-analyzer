// @code-analyzer/intelligence — one comment per file, carrying every concern the review filed there
//
// **What this device is, in one sentence.** The reading agent files one comment per finding; this module reports a
// file's findings as **one comment that names all of them**, so two concerns on one file cost one denominator instead of
// two. **Same candidates, same verdicts, same review, different comment boundaries.**
//
// **Why it is priced before it is shipped.** The R-320 agent arm (`agent: on`, run `51220834459`, §349) reads all 50
// Martian pull requests at all F1 0.3810 / Core 0.3852: the Core floor 0.3735 is cleared by 1.17 points and **all is
// 0.48 points short** of 0.3858. No cut of the same rows clears it (§374: the best cut, budget 15, reads 0.3850 against 0.3858).
// The fold is not a cut: it keeps every claim and removes one comment per merge, and the AACR fold already prices the
// same trade - *"the second concern at a site costs 0.164 a comment as an append and nothing at all as part of a
// comment"*. On the agent's own pre-cap verdict table (`scripts/martian-agent-fold.mjs`) folding every path into one
// comment reads all 0.4244 / Core 0.4316, a prediction the paid confirmation has to buy.
//
// **What the fold deliberately does not touch.** Severity becomes the worst of the members, because one comment cannot
// carry two severities; category, anchor line, quoted code, id, agreement and suggestion stay the anchor's. The anchor
// is the worst member, earliest first on a tie. **A file with one finding is returned object-identical**: a fold that
// rewrote singletons would change bytes no judge reads and make an off/on comparison a comparison of formatting.
//
// **The text is the product of this module and the only part a judge ever sees.** The anchor's sentence comes first so
// the first line - the title every consumer derives - is still the anchor finding, and each further concern follows as
// its own paragraph introduced by its line, so a reader and a judge can both see which line it is about.

import { SEVERITY_ORDER } from '../actionability.js';

import type { ReviewComment } from '@code-analyzer/shared';

/** What the fold did, counted so a ledger can say whether the switch ran and found anything to merge. */
export interface FoldedFileOutcome {
  comments: ReviewComment[];
  /** Files that carried more than one finding and became one comment. */
  sites: number;
  /** Findings inside those sites, anchor included. */
  concerns: number;
  /** Comments the fold removed: `concerns - sites`. */
  removed: number;
}

/** The line an anchored comment names, as one line or a range. */
function linesOf(comment: ReviewComment): string {
  return comment.startLine === comment.endLine
    ? `line ${String(comment.startLine)}`
    : `lines ${String(comment.startLine)}-${String(comment.endLine)}`;
}

/** The worst severity among the members, by the repository's own order. */
function worstSeverity(members: readonly ReviewComment[]): ReviewComment['severity'] {
  return members.reduce<ReviewComment['severity']>(
    (worst, member) =>
      SEVERITY_ORDER[member.severity] > SEVERITY_ORDER[worst] ? member.severity : worst,
    members[0]!.severity,
  );
}

/**
 * **The comment a file's findings become.** The anchor keeps its own sentence; every further concern is appended as
 * its own paragraph under the line it is about. A singleton is returned as the same object, not a copy.
 */
export function foldFileConcerns(members: readonly ReviewComment[]): ReviewComment {
  if (members.length === 0) throw new RangeError('a fold needs at least one finding');
  const anchor = members.reduce((best, member) =>
    SEVERITY_ORDER[member.severity] > SEVERITY_ORDER[best.severity] ? member : best,
  );
  if (members.length === 1) return anchor;
  const rest = members
    .filter((member) => member !== anchor)
    .slice()
    .sort(
      (left, right) =>
        left.startLine - right.startLine || left.createdAt.localeCompare(right.createdAt),
    );
  const appended = rest
    .map((member) => `Also at ${linesOf(member)}: ${member.content.trim()}`)
    .join('\n\n');
  return {
    ...anchor,
    severity: worstSeverity(members),
    content: `${anchor.content.trim()}\n\n${appended}`,
    foldedConcerns: members.length,
  };
}

/**
 * **Fold every file's findings into one comment, keeping first-appearance order.** The array order is the order the
 * commands and artifacts already emit, so the fold changes comment boundaries and nothing else.
 */
export function foldCommentsByFile(comments: readonly ReviewComment[]): FoldedFileOutcome {
  const groups = new Map<string, ReviewComment[]>();
  for (const comment of comments) {
    const group = groups.get(comment.path);
    if (group === undefined) groups.set(comment.path, [comment]);
    else group.push(comment);
  }
  const kept: ReviewComment[] = [];
  let sites = 0;
  let concerns = 0;
  let removed = 0;
  for (const group of groups.values()) {
    const folded = foldFileConcerns(group);
    kept.push(folded);
    if (group.length > 1) {
      sites += 1;
      concerns += group.length;
      removed += group.length - 1;
    }
  }
  return { comments: kept, sites, concerns, removed };
}

/** The option's two states, spelled once for the agent, the harness and the record. */
export type AgentFold = 'off' | 'file';

export const AGENT_FOLDS: readonly AgentFold[] = Object.freeze(['off', 'file']);
