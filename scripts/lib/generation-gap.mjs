// @code-analyzer — Which reference goldens each reviewer can reach at all, and the shapes left over
//
// **What this module answers.** R-263 priced the ranking and the cap from the pre-cap pool a run already paid for: the
// best ranking was noise-sized ahead of the shipped one and raising the cap lost F1 at every step. The question left is
// upstream of both - **generation**. Over one pool matrix and the golden corpus both arms were judged against, a
// golden is reachable by a reviewer when at least one of its candidates matched it, scored when the maximum matching
// over its emitted candidates credits it, and falls in one of four partitions: both, ours only, the competitor only,
// or neither.
//
// **Why the numbers are read from the corpus and the matrix rather than re-derived.** The partition depends on the
// verdicts the judge already returned (`row.matches`), the emission flag (`row.emitted`) and the one arithmetic every
// published score uses (`matchingOf`, maximum bipartite matching); a second implementation of either would be a second
// answer to one question. The golden's own category and severity travel with it from `golden_comments`, so a miss can be
// grouped by the corpus author's label rather than by a keyword rule this module invented.
//
// **It fails closed on a corpus that disagrees with its matrix**: a pull request whose golden count differs from the
// matrix's denominator, a golden corpus naming a pull request the matrix never judged, or a matrix missing one of the two
// arms. Each is a refusal with the count beside it, because a mismatch read as a gap would price the wrong corpus.

import { matchingOf } from './judge-matrix.mjs';

export const GENERATION_GAP_VERSION = 'martian-generation-gap-v1';

const DEFAULT_OURS = 'agentix-e';
const DEFAULT_COMPETITOR = 'open-code-review-deepseek';

/** `owner/repo` of a pull-request URL, which is the grouping the corpus is filed under. */
export function repositoryOf(pullRequest) {
  const parts = String(pullRequest).split('/');
  if (parts.length < 5 || (parts[0] !== 'https:' && parts[0] !== 'http:'))
    return String(pullRequest);
  return `${parts[3]}/${parts[4]}`;
}

function entriesOf(byPullRequest) {
  if (byPullRequest instanceof Map) return [...byPullRequest.entries()];
  return Object.entries(byPullRequest ?? {});
}

function entriesOfMatrix(matrix) {
  return Object.entries(matrix?.prs ?? {});
}

/** The golden shape the corpus ships, normalised so one reader accepts every file shape. */
function goldenOf(raw, at, pr) {
  const text = typeof raw === 'string' ? raw : (raw?.text ?? raw?.comment);
  if (typeof text !== 'string' || text.length === 0) {
    throw new Error(`${pr}: golden ${String(at)} carries no comment text`);
  }
  return {
    text,
    category: String(raw?.category ?? 'uncategorized'),
    severity: String(raw?.severity ?? 'unspecified'),
  };
}

function goldensFor(goldensByPullRequest, pr, expected) {
  const entry =
    goldensByPullRequest instanceof Map ? goldensByPullRequest.get(pr) : goldensByPullRequest?.[pr];
  if (entry === undefined || !Array.isArray(entry)) {
    throw new Error(
      `${pr}: no golden corpus, so the gap over this pull request has no denominator`,
    );
  }
  if (entry.length !== expected) {
    throw new Error(
      `${pr}: the golden corpus carries ${String(entry.length)} goldens and the matrix records ${String(expected)}`,
    );
  }
  return entry.map((raw, at) => goldenOf(raw, at, pr));
}

function laneNameOf(row) {
  return String(row?.lane ?? '') || 'unspecified';
}

function reachedSet(rows) {
  const reached = new Set();
  for (const row of rows) for (const golden of row?.matches ?? []) reached.add(golden);
  return reached;
}

/**
 * **The gap, over one pool matrix and the goldens both arms were judged against.**
 *
 * Two arms have different row sets: the competitor's arm has no pool beyond its own comments, and ours has the pre-cap
 * candidates beside the emitted ones. `poolReachable` is the union of golden indices named by any candidate's `matches`;
 * `emittedReachable` is the same union restricted to `emitted !== false`; `emittedScored` is the maximum matching over
 * the emitted rows, which is the number a published `tp` counts. `cappedOnly` is the goldens the pool reaches and the
 * emission does not - what the cap alone hides from this arm.
 *
 * **Lane credit is attributed through the same matching rather than through a union.** A golden matched by two lanes is
 * one golden, so `poolScored` and `emittedScored` partition the matched goldens by the owning row's lane and sum to the
 * arm's own totals; `poolReachable` and `exclusivePool` are the distinct goldens a lane named, and the ones no other
 * lane named, which describe what the lane looks at rather than what the judge credited.
 */
export function generationGapOf(matrix, goldensByPullRequest, options = {}) {
  const oursTool = options.ours ?? DEFAULT_OURS;
  const competitorTool = options.competitor ?? DEFAULT_COMPETITOR;
  const pulls = entriesOfMatrix(matrix);
  if (pulls.length === 0) throw new Error('the matrix holds no pull requests');
  const corpusUrls = new Set(entriesOf(goldensByPullRequest).map(([pr]) => pr));
  for (const [pr] of pulls) {
    if (!corpusUrls.has(pr)) {
      throw new Error(
        `${pr}: no golden corpus, so the gap over this pull request has no denominator`,
      );
    }
  }
  for (const pr of corpusUrls) {
    if (!pulls.some(([url]) => url === pr)) {
      throw new Error(`${pr}: the golden corpus names a pull request not in the matrix`);
    }
  }

  const coverage = {
    ours: {
      poolRows: 0,
      emittedRows: 0,
      poolReachable: 0,
      emittedReachable: 0,
      poolScored: 0,
      emittedScored: 0,
      cappedOnly: 0,
    },
    competitor: {
      poolRows: 0,
      emittedRows: 0,
      poolReachable: 0,
      emittedReachable: 0,
      poolScored: 0,
      emittedScored: 0,
      cappedOnly: 0,
    },
    partition: { both: 0, oursOnly: 0, competitorOnly: 0, neither: 0 },
  };

  const repositories = new Map();
  const categories = new Map();
  const lanes = new Map();
  const misses = { competitorOnly: [], neither: [] };
  let totalGoldens = 0;

  for (const [pr, entry] of pulls) {
    const expected = Number(entry?.goldens ?? -1);
    if (!Number.isInteger(expected) || expected < 0) {
      throw new Error(`${pr}: records ${String(entry?.goldens)} goldens`);
    }
    const goldens = goldensFor(goldensByPullRequest, pr, expected);
    totalGoldens += goldens.length;
    const oursRows = entry?.tools?.[oursTool]?.rows;
    const competitorRows = entry?.tools?.[competitorTool]?.rows;
    if (!Array.isArray(oursRows))
      throw new Error(`${pr}: the matrix carries no rows for ${oursTool}`);
    if (!Array.isArray(competitorRows))
      throw new Error(`${pr}: the matrix carries no rows for ${competitorTool}`);

    const arms = [
      ['ours', oursRows],
      ['competitor', competitorRows],
    ];
    const reach = {};
    for (const [side, rows] of arms) {
      const emitted = rows.filter((row) => row?.emitted !== false);
      const poolReached = reachedSet(rows);
      const emittedReached = reachedSet(emitted);
      const poolScored = matchingOf(rows);
      const emittedScored = matchingOf(emitted);
      const counts = coverage[side];
      counts.poolRows += rows.length;
      counts.emittedRows += emitted.length;
      counts.poolReachable += poolReached.size;
      counts.emittedReachable += emittedReached.size;
      counts.poolScored += poolScored.truePositives;
      counts.emittedScored += emittedScored.truePositives;
      counts.cappedOnly += [...poolReached].filter((golden) => !emittedReached.has(golden)).length;
      reach[side] = { poolReached, emittedReached };
    }

    const repository = repositoryOf(pr);
    const repositoryBucket = repositories.get(repository) ?? {
      repository,
      goldens: 0,
      oursPoolReachable: 0,
      competitorPoolReachable: 0,
      both: 0,
      oursOnly: 0,
      competitorOnly: 0,
      neither: 0,
    };
    repositories.set(repository, repositoryBucket);

    for (let index = 0; index < goldens.length; index += 1) {
      const golden = goldens[index];
      const oursHit = reach.ours.poolReached.has(index);
      const competitorHit = reach.competitor.poolReached.has(index);
      const partition =
        oursHit && competitorHit
          ? 'both'
          : oursHit
            ? 'oursOnly'
            : competitorHit
              ? 'competitorOnly'
              : 'neither';
      coverage.partition[partition] += 1;
      repositoryBucket.goldens += 1;
      if (oursHit) repositoryBucket.oursPoolReachable += 1;
      if (competitorHit) repositoryBucket.competitorPoolReachable += 1;
      repositoryBucket[partition] += 1;

      const categoryBucket = categories.get(golden.category) ?? {
        category: golden.category,
        goldens: 0,
        both: 0,
        oursOnly: 0,
        competitorOnly: 0,
        neither: 0,
      };
      categories.set(golden.category, categoryBucket);
      categoryBucket.goldens += 1;
      categoryBucket[partition] += 1;

      if (partition === 'competitorOnly' || partition === 'neither') {
        misses[partition].push({
          pullRequest: pr,
          repository,
          index,
          text: golden.text,
          category: golden.category,
          severity: golden.severity,
        });
      }
    }

    // **Lane attribution over ours**, through the same maximum matching as `poolScored` / `emittedScored`, and over
    // the distinct goldens each lane named for the reach columns.
    const laneReach = new Map();
    const laneEmitted = new Map();
    for (const row of oursRows) {
      const lane = laneNameOf(row);
      const bucket = lanes.get(lane) ?? {
        lane,
        poolRows: 0,
        emittedRows: 0,
        poolReachable: 0,
        poolScored: 0,
        emittedScored: 0,
        exclusivePool: 0,
      };
      lanes.set(lane, bucket);
      bucket.poolRows += 1;
      if (row?.emitted !== false) bucket.emittedRows += 1;
      const target = laneReach.get(lane) ?? new Set();
      for (const golden of row?.matches ?? []) target.add(`${pr}#${String(golden)}`);
      laneReach.set(lane, target);
      for (const golden of row?.matches ?? []) {
        if (row?.emitted !== false) {
          const emittedTarget = laneEmitted.get(lane) ?? new Set();
          emittedTarget.add(`${pr}#${String(golden)}`);
          laneEmitted.set(lane, emittedTarget);
        }
      }
    }
    for (const [lane, reached] of laneReach) {
      const bucket = lanes.get(lane);
      bucket.poolReachable += reached.size;
      const exclusive = [...reached].filter(
        (identity) =>
          [...laneReach.entries()].filter(([other, set]) => other !== lane && set.has(identity))
            .length === 0,
      );
      bucket.exclusivePool += exclusive.length;
    }
    const attribute = (ownerMap, field) => {
      for (const golden of ownerMap.keys()) {
        const position = ownerMap.get(golden);
        const lane = laneNameOf(oursRows[position]);
        const bucket = lanes.get(lane);
        if (bucket !== undefined) bucket[field] += 1;
      }
    };
    attribute(matchingOf(oursRows).owners, 'poolScored');
    attribute(matchingOf(oursRows.filter((row) => row?.emitted !== false)).owners, 'emittedScored');
  }

  const sortedRepositories = [...repositories.values()].sort((left, right) =>
    left.repository.localeCompare(right.repository),
  );
  const sortedCategories = [...categories.values()].sort(
    (left, right) => right.goldens - left.goldens || left.category.localeCompare(right.category),
  );
  const sortedLanes = [...lanes.values()].sort(
    (left, right) => right.poolRows - left.poolRows || left.lane.localeCompare(right.lane),
  );

  return {
    corpus: { pullRequests: pulls.length, goldens: totalGoldens },
    coverage,
    repositories: sortedRepositories,
    categories: sortedCategories,
    lanes: sortedLanes,
    misses,
  };
}
