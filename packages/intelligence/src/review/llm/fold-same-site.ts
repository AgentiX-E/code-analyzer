// @code-analyzer/intelligence — one comment per site, carrying every concern the merge kept there
//
// **What this device is, in one sentence.** `sameSiteConcerns` raises how many findings one site may keep; this module
// changes how those findings are *reported* - as one comment that names all of them, rather than as N comments that
// each cost a slot of the pull request's budget. **Same candidates, same verdicts, same budget, different comment
// boundaries.**
//
// **Why that is not a cosmetic change.** R-234's decomposition of the AACR corpus put the shipped point at 132 goldens
// for 271 comments and the cap-3 pool at 145 for 439; the *fold* of that pool - one comment per site, each crediting the
// union of its members' verdicts - reads 188 goldens for 313. **The second concern at a site costs 0.164 a comment as an
// append and nothing at all as part of a comment**, and a reviewer writing two concerns on one range writes one comment.
//
// **What the fold deliberately does not touch.** Severity becomes the worst of the members, because one comment cannot
// carry two severities; category, rank, co-ordinates and agreement stay the primary's. **Agreement is the number the
// ranker reads**, and a fold that summed it would lift every folded comment up the list - which is a second device, and
// one that would make a run's difference a difference of two things rather than one.
//
// **The text is the product of this module and the only part of it a judge ever sees.** It is a numbered list, primary
// first, because the merge sorts by severity before it fills a site: the worst reading is line one for a human reader and
// for a judge skimming for a match.

import { SEVERITY_ORDER } from '../actionability.js';

import type { LLMFinding } from './prompts.js';
import type { Severity } from '@code-analyzer/shared';

/** The one-line form of a concern, which is what the numbered list carries. */
function concernOf(finding: LLMFinding): string {
  const title = finding.title.trim();
  const description = finding.description.trim();
  if (title.length === 0) return description;
  if (description.length === 0) return title;
  return `${title} — ${description}`;
}

/** A key that decides whether two members are the same sentence in different fields. */
function sameConcern(a: LLMFinding, b: LLMFinding): boolean {
  return (
    a.title.trim().toLowerCase() === b.title.trim().toLowerCase() &&
    a.description.trim().toLowerCase() === b.description.trim().toLowerCase()
  );
}

/**
 * **The comment a site's concerns become.**
 *
 * `primary` is the finding the merge kept first - the worst reading, at rank 0 - and `extras` are the second concerns
 * kept at the same site, in the order the pass kept them. **The return value is a new object**: the engine assigns its
 * fields onto the finding the results already point at, so the identity a caller holds does not change.
 *
 * **A site with one concern is returned byte-identical**, with `foldedConcerns: 1` so a run can say the fold ran and
 * found nothing to fold rather than leave a reader to infer it from an absent field.
 */
export function foldConcerns(primary: LLMFinding, extras: readonly LLMFinding[]): LLMFinding {
  const distinct: LLMFinding[] = [];
  for (const extra of extras) {
    if ([primary, ...distinct].some((seen) => sameConcern(seen, extra))) continue;
    distinct.push(extra);
  }
  const members = [primary, ...distinct];
  if (members.length === 1) return { ...primary, foldedConcerns: 1 };

  const worst = members.reduce<Severity>(
    (best, member) =>
      SEVERITY_ORDER[member.severity] > SEVERITY_ORDER[best] ? member.severity : best,
    primary.severity,
  );
  const suggestion = members.find((member) => member.suggestion !== null)?.suggestion ?? null;
  const list = members
    .map((member, index) => `${String(index + 1)}. ${concernOf(member)}`)
    .join('\n');
  const more = members.length - 1;

  return {
    ...primary,
    severity: worst,
    title: `${primary.title.trim()} (+${String(more)} more at this location)`,
    description: `This location carries ${String(members.length)} distinct concerns:\n\n${list}`,
    suggestion,
    foldedConcerns: members.length,
  };
}

/**
 * **Group what the merge kept by site, and fold every group of more than one.**
 *
 * Grouping is by the site object the merge already carries rather than by re-deriving overlap here: the merge's own rule
 * - same file, overlapping ranges, chained through the survivor a second concern was pushed against - is the definition
 * of a site, and a second implementation of it would be a second answer.
 */
export function foldSites<T extends { site: object; finding: LLMFinding }>(
  survivors: readonly T[],
): { kept: T[]; sites: number; concerns: number; removed: number } {
  // **A non-empty tuple rather than an array**, so the primary of every group is a value instead of a `T | undefined`
  // that a guard would have to narrow: a site group cannot exist with no member, and a type that says it can is a
  // branch nobody can reach - which this repository counts as dead code rather than as coverage.
  const groups = new Map<object, [T, ...T[]]>();
  for (const survivor of survivors) {
    const group = groups.get(survivor.site);
    if (group === undefined) groups.set(survivor.site, [survivor]);
    else group.push(survivor);
  }
  const kept: T[] = [];
  let sites = 0;
  let concerns = 0;
  let removed = 0;
  for (const group of groups.values()) {
    const [primary, ...extras] = group;
    const folded = foldConcerns(
      primary.finding,
      extras.map((extra) => extra.finding),
    );
    // **Assigned onto the object the results hold rather than replacing it**, because the results are filtered by
    // identity a few lines later: a new object here would be a comment the caller never sees.
    Object.assign(primary.finding, folded);
    kept.push(primary);
    if (extras.length > 0) {
      sites += 1;
      concerns += group.length;
      removed += extras.length;
    }
  }
  return { kept, sites, concerns, removed };
}
