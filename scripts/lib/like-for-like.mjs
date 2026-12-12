// @code-analyzer — Two reviewers, one row set, one scorer
//
// **A headline on one corpus and a published number on another are not a comparison, and neither is a subtraction
// across row sets.** §121.2 wrote that rule and §121.3 turned it into a gate for the figures in `benchmarks/`; §140.5
// then printed a margin of "+10.19 against the competitor's tool on our own rows" which was `31.44` on fifty pull
// requests minus `21.25` on forty-seven - two row sets and one instrument apart. This module is what replaces that
// sentence: **the same rows, the same code, both sides.**
//
// Three arithmetic decisions are made here and none of them is a modelling choice:
//
// 1. **The row set is the intersection**, and the pull requests that fall outside it are returned by name rather than
//    dropped, because a comparison whose exclusions are invisible is a comparison that can be tuned by accident.
// 2. **The golden count belongs to the row set**, so both sides are scored against the same reference comments. A
//    recall computed per side from its own misses would rise every time a side missed fewer - which is the defect
//    `scripts/lib/operating-point.mjs` already refuses for cuts.
// 3. **Each side is cut the way that side shipped**, taken from the data and not from an option: ours by the
//    `actionable` flag, theirs by its own `keep` list. Comparing our full emission with their shipped cut, or the
//    reverse, is the other way this comparison can be made to say anything.

import { scoreFileSemantic } from '../../.github/scripts/lib/file-semantic.mjs';
import { applyCut, maximumMatchingByPullRequest, parseCut } from './operating-point.mjs';

/**
 * **The cut this repository ships, spelled once.**
 *
 * `actionable` is the gate, not the policy: the shipped point also drops `test`, drops the test path class and keeps the
 * twelve highest-scored comments per pull request, and the artifact's own headline is that point. **Comparing the gate
 * against a competitor's shipped cut is comparing a larger emission against a smaller one** - two things at once, which
 * is the failure this module exists to prevent.
 */
export const OUR_SHIPPED_CUT = 'drop:test+drop-path:test+budget:12';

const pullOf = (row) => String(row?.['pr'] ?? '');

/**
 * **The rows both artifacts hold, and the ones each of them holds alone.**
 *
 * Order is the competitor's, because its baseline is the frozen one: the figures this module produces must not move
 * when a row is appended to one side's artifact.
 *
 * **`reviewedPulls` is what makes "hold" mean "read", not "wrote something about".** A reviewer that reads a pull
 * request and posts nothing has no finding to key the row on, so membership inferred from findings files that row
 * under *only the competitor* and drops its reference comments out of the denominator - **a silent row that costs
 * nothing**, which is the direction that flatters. Passing the set of pull requests the run actually reviewed puts the
 * row in the shared set with an empty `ours`, so its goldens stay in the denominator and its silence is scored as
 * silence. Omitted, the reading is the older one, because an artifact that does not say what it reviewed cannot be
 * credited with having reviewed anything.
 */
export function sharedRows(ourFindings, competitorBaseline, { reviewedPulls = null } = {}) {
  const pulls = competitorBaseline?.pulls ?? {};
  const byPull = new Map();
  for (const row of ourFindings) {
    const key = pullOf(row);
    const bucket = byPull.get(key);
    if (bucket === undefined) byPull.set(key, [row]);
    else bucket.push(row);
  }
  const reviewed = reviewedPulls === null ? null : new Set(Array.from(reviewedPulls, String));

  const rows = [];
  for (const [key, theirs] of Object.entries(pulls)) {
    const ours = byPull.get(key) ?? (reviewed?.has(key) === true ? [] : undefined);
    if (ours !== undefined)
      rows.push({ pr: key, goldens: Number(theirs?.['goldens'] ?? 0), ours, theirs });
  }
  const shared = new Set(rows.map((row) => row.pr));
  const ourKeys = new Set([...byPull.keys(), ...(reviewed ?? [])]);

  return {
    rows,
    goldens: rows.reduce((total, row) => total + row.goldens, 0),
    onlyThisRepository: [...ourKeys].filter((key) => !shared.has(key)),
    onlyTheCompetitor: Object.keys(pulls).filter((key) => !shared.has(key)),
  };
}

/**
 * **Our side's shipped cut, and the competitor's, read from the artifacts rather than chosen here.**
 *
 * `actionable` is the flag the emission policy writes on every finding it keeps; `keep` is the competitor harness's own
 * per-comment decision, positionally aligned with its `matches` and `detail` lists. A baseline without `keep` is
 * treated as "everything it emitted shipped", which is the honest reading of an artifact that does not say.
 */
export function shippedCut(row) {
  const keep = row.theirs?.['keep'];
  const matches = row.theirs?.['matches'] ?? [];
  const detail = row.theirs?.['detail'] ?? [];
  const findings = [];
  for (const [at, goldens] of matches.entries()) {
    if (Array.isArray(keep) && keep[at] !== true) continue;
    findings.push({
      pr: row.pr,
      path: detail[at]?.['path'] ?? '',
      matchedGoldens: goldens ?? [],
    });
  }
  return {
    theirFindings: findings,
    ourFindings: applyCut(row.ours, parseCut(OUR_SHIPPED_CUT)),
  };
}

/**
 * **One side under both arithmetics.**
 *
 * The pairwise instrument is the corpus's own protocol: one finding to one golden, resolved by a maximum bipartite
 * matching per pull request, with `F1 = 2·TP/(C+G)`. The file-shaped one is `file-level-semantic-v1`, reached by
 * calling `scoreFileSemantic` - **a second implementation of a score is a second score**.
 *
 * **`goldens` is the row set's, never the side's.** The reference comments exist whether or not a reviewer found them,
 * and the denominator is the whole of the recall claim.
 */
export function scoreSide({ findings, goldens }) {
  const emitted = findings.length;
  const protocolTp = maximumMatchingByPullRequest(
    findings,
    (finding) => finding.matchedGoldens ?? [],
  );

  const denominator = Math.max(Number(goldens) || 0, 1);
  const protocol = {
    tp: protocolTp,
    precision: emitted === 0 ? 0 : protocolTp / emitted,
    recall: protocolTp / denominator,
    f1: (2 * protocolTp) / Math.max(emitted + denominator, 1),
  };

  /**
   * **Two corpus readings, and the second one exists on one side only.**
   *
   * `corpus` is the file-shaped walk over the pairwise verdicts - the reading both artifacts can produce, and the one a
   * gap may be drawn from. `filed` is the same walk over the second instrument's per-finding verdicts, which only a run
   * that bought `file_semantic_judge` has. **The competitor's artifact carries no comment text**, so its verdicts cannot
   * be re-asked per file at any price; `filed` is therefore reported beside the comparison and never subtracted from it.
   */
  const corpus = corpusWalk(findings, goldens, (finding) => finding.matchedGoldens ?? []);
  const filed =
    findings.some((finding) => Array.isArray(finding.fileLevelGoldens)) === true
      ? corpusWalk(
          findings,
          goldens,
          (finding) => finding.fileLevelGoldens ?? finding.matchedGoldens ?? [],
        )
      : null;
  return { emitted, goldens, protocol, corpus, filed };
}

/** The corpus's walk, called and not reimplemented - a second implementation of a score is a second score. */
function corpusWalk(findings, goldens, matchesOf) {
  const byPull = new Map();
  for (const finding of findings) {
    const key = pullOf(finding);
    const bucket = byPull.get(key);
    if (bucket === undefined) byPull.set(key, [finding]);
    else bucket.push(finding);
  }
  const placeholders = Array.from({ length: Math.max(Number(goldens) || 0, 0) }, () => ({
    path: '',
  }));
  let hitNewGt = 0;
  let coveredGoldens = 0;
  for (const bucket of byPull.values()) {
    const score = scoreFileSemantic({
      findings: bucket,
      goldens: placeholders,
      matches: bucket.map(matchesOf),
    });
    hitNewGt += score.hitNewGt;
    coveredGoldens += score.coveredGoldens;
  }
  const emitted = findings.length;
  const denominator = Math.max(Number(goldens) || 0, 1);
  const precision = emitted === 0 ? 0 : hitNewGt / emitted;
  const recall = coveredGoldens / denominator;
  return {
    hitNewGt,
    coveredGoldens,
    precision,
    recall,
    f1: precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall),
  };
}

/**
 * **The comparison, or the refusal.**
 *
 * An empty intersection is not a comparison of zero against zero: it is the absence of a comparison, and a table
 * printed from it would put two `0.0000`s beside each other and invite a reader to draw a gap between them.
 */
export function likeForLike({ ourFindings, competitorBaseline, reviewedPulls = null }) {
  const shared = sharedRows(ourFindings, competitorBaseline, { reviewedPulls });
  if (shared.rows.length === 0)
    throw new Error(
      'the two artifacts share no pull request, so there is no row set to compare them on; a figure drawn from ' +
        'this would be two zeros in the same table',
    );

  const ourShipped = [];
  const theirShipped = [];
  for (const row of shared.rows) {
    const cut = shippedCut(row);
    ourShipped.push(...cut.ourFindings);
    theirShipped.push(...cut.theirFindings);
  }

  return {
    pullRequests: shared.rows.length,
    goldens: shared.goldens,
    onlyThisRepository: shared.onlyThisRepository,
    onlyTheCompetitor: shared.onlyTheCompetitor,
    sides: {
      ours: scoreSide({ findings: ourShipped, goldens: shared.goldens }),
      theirs: scoreSide({ findings: theirShipped, goldens: shared.goldens }),
    },
  };
}

/**
 * **Precision at matched volume, which is the test §86.3 registered and the one a cap has to pass.**
 *
 * The competitor posts about two and a half comments per pull request; this repository posts about eight. §86.3 named
 * the statistic that would say whether the gap is volume: *cut our list to the number they post and re-score; if
 * precision at that volume is at least twice precision at ours, the gap is volume.* **A cap therefore has to be scored,
 * not argued**, and the cut is by the reviewer's own score because that is the ordering the product ships.
 *
 * **The volume is a total and not a per-pull-request fraction**, because a fraction cannot hit an arbitrary number:
 * `floor` of it leaves the run short and `ceil` overshoots, and both make the comparison one of volume *and* of
 * rounding. The allocation below reaches the requested total exactly - an even share to every pull request, then one
 * more to the pull requests whose next comment scores highest - so the two sides post the same number of comments.
 *
 * **The allocation is a function of the rows, never of the order they arrived in.** R-243 recomputed this reading over
 * a 196-row union and got **64 credited comments where the same function over the first hundred rows gave 63** - same
 * shared row set, same goldens, same requested volume, and the only difference was the array order. The remainder was
 * handed to whichever pull requests tied at the boundary in encounter order, so a figure that §86.3 turns into a verdict
 * moved when a slice was appended. **Sorting the pulls, and breaking the boundary tie by pull, is what makes the reading
 * a measurement**; `boundary` reports the tie when one exists, because a cut that runs through equal scores is a reading
 * with an ambiguity band and the reader is told its width rather than handed one of its endpoints.
 */
/**
 * **A total order over a comment's content, so the last one taken is a property of the rows.**
 *
 * Score first, because that is the ordering the product ships. Then the site, then the goldens the comment matched -
 * and two comments equal in all three are interchangeable, so their relative order cannot move a figure. **A
 * tie-break that fell through to array position would be the defect this replaces**: the same rows reversed gave 63
 * credited comments one way and 64 the other.
 */
function byContent(left, right) {
  return (
    Number(right?.score ?? 0) - Number(left?.score ?? 0) ||
    String(left?.path ?? '').localeCompare(String(right?.path ?? '')) ||
    Number(left?.startLine ?? 0) - Number(right?.startLine ?? 0) ||
    String(left?.endLine ?? 0).localeCompare(String(right?.endLine ?? 0)) ||
    JSON.stringify(left?.matchedGoldens ?? []).localeCompare(
      JSON.stringify(right?.matchedGoldens ?? []),
    )
  );
}

export function atVolume({ findings, goldens, total }) {
  const wanted = Math.max(0, Math.floor(Number(total) || 0));
  const byPull = new Map();
  for (const finding of findings) {
    const key = pullOf(finding);
    const bucket = byPull.get(key);
    if (bucket === undefined) byPull.set(key, [finding]);
    else bucket.push(finding);
  }
  // **Pull order and within-pull order are both content**, so both are sorted: by score first, then by the site a
  // reader can point at, so two runs over the same rows cannot disagree about which comment is the last one taken.
  const pulls = [...byPull.keys()].sort((left, right) => left.localeCompare(right));
  const ordered = pulls.map((key) => [...byPull.get(key)].sort(byContent));
  const base = ordered.length === 0 ? 0 : Math.floor(wanted / ordered.length);
  const capped = [];
  for (const bucket of ordered) capped.push(...bucket.slice(0, base));

  /**
   * **The remainder, awarded one depth at a time, until the volume is reached.**
   *
   * An even share first, then the highest-scoring next comment of every pull request, then the depth after that - which
   * is the rule this function documented and did not implement. It used to hand out *one* extra per pull and stop, so a
   * pull request with a single finding contributed one comment where the share said two and **the total fell short of
   * the requested volume without saying so**: on the 47-row shared set the cut asked for the competitor's 110 comments
   * and emitted 105, while the doc beside it claimed the two sides post the same number. **A volume comparison that is
   * five comments short is a volume comparison.** `shortfall` now reports the residue when even an exhausted pool cannot
   * reach the number - the one case where the two sides genuinely cannot be put at the same volume.
   */
  let remaining = wanted - capped.length;
  let depth = base;
  let boundary = null;
  while (remaining > 0) {
    const atDepth = pulls
      .map((pull, at) => ({ pull, row: ordered[at]?.[depth] }))
      .filter((candidate) => candidate.row !== undefined)
      .sort(
        (left, right) =>
          Number(right.row?.['score'] ?? 0) - Number(left.row?.['score'] ?? 0) ||
          left.pull.localeCompare(right.pull),
      );
    if (atDepth.length === 0) break;
    const take = atDepth.slice(0, remaining);
    for (const candidate of take) capped.push(candidate.row);
    /**
     * **The tie this depth's cut ran through**, if it ran through one: `tied` pull requests stood at the score of the
     * last comment taken and `selected` of them were taken, so `tied > selected` is a reading that could have been
     * another reading, and the distance is the width of its ambiguity band.
     */
    const lastScore = Number(take.at(-1)?.row?.['score'] ?? 0);
    boundary = {
      score: lastScore,
      tied: atDepth.filter((candidate) => Number(candidate.row?.['score'] ?? 0) === lastScore)
        .length,
      selected: take.filter((candidate) => Number(candidate.row?.['score'] ?? 0) === lastScore)
        .length,
    };
    remaining -= take.length;
    depth += 1;
  }

  // **A shortfall is not a tie**: it says the pool had nothing left to buy the volume with.
  return {
    ...scoreSide({ findings: capped, goldens }),
    boundary: remaining > 0 ? null : boundary,
    shortfall: remaining,
  };
}
