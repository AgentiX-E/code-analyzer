// @code-analyzer — The verdicts a judge returned, kept as a matrix so that every cut can be scored without buying it again
//
// **What this module exists to stop.** The Martian lane scored both arms with a loop that walked the candidates in the
// order the file held them and, for each one, asked the judge about the goldens in index order **until the first
// match**, then moved on. Three things follow from that shape, and all three are defects rather than trade-offs:
//
//   1. **The number it produced is not the metric's answer.** `true positives` is *how many distinct goldens the emitted
//      set covers*, which is a maximum bipartite matching over the (candidate, golden) verdicts - and a greedy walk that
//      lets the first candidate claim the first golden it touches can leave a later golden uncovered while a candidate
//      that could have covered it kept a golden another one would have taken. **This repository already answered that
//      question once**, in `scripts/lib/operating-point.mjs`, for the AACR lane; the Martian lane was answering it the
//      other way. Two protocols, one repository, one metric.
//   2. **The score depended on the order the candidates were listed in**, which for us is the order five lanes happened
//      to finish in. A figure that moves when the concurrency is reordered is not a figure about the reviewer.
//   3. **The rows were thrown away.** The verdicts lived in a cache keyed by a hash of the prompt, on the runner's
//      temporary disk, and the artifact shipped the aggregate row instead. So *"what would this reviewer score if it
//      emitted its five best comments instead of twelve"* - the one question the last round's result actually raises -
//      could only be answered by paying for the whole run again, with fresh model output on both sides.
//
// **So the record is the matrix.** One row per candidate, one entry per golden it matched, recorded in the artifact and
// committed to the repository. Every cut of that set - any per-pull-request budget, any later ranker - is then a
// `$0` recomputation over verdicts that are identical across the cuts being compared, which is the same property
// `scripts/lib/operating-point.mjs` gives the AACR lane and the reason its operating-point tables have no sampling
// noise in them.
//
// **And the ceiling is a theorem rather than a search.** The best any ordering can do at a budget of `k` is
// `min(k, ν)` goldens per pull request, where `ν` is the maximum matching over *all* of that pull request's candidates:
// a matching of size `t` uses exactly `t` candidates, so any budget that keeps `k` of them can reach at most `k`, and the
// pull request's own full matching is reachable whenever `k ≥ ν`. **No ranker can beat that**, so the gap between a
// curve and its ceiling is exactly what ranking is worth - and it is priced here, at zero, without a dispatch.

import { matchingByPullRequest, score } from './operating-point.mjs';

/** The version of the record this module reads and writes, so a reader can refuse one it does not know. */
export const MATRIX_VERSION = 'judge-matrix-v1';

/**
 * **The number of goldens a set of candidate rows covers, as a maximum matching.**
 *
 * The algorithm is `operating-point.mjs`'s, called with a single synthetic pull request: the rows handed in are already
 * one pull request's, and a second implementation of Kuhn here would be a second answer to one question - the defect
 * this module was written to remove, one level up.
 */
export function matchingOf(rows) {
  const findings = rows.map((row) => ({ pr: 'one', matchedGoldens: row.matches ?? [] }));
  const owners = matchingByPullRequest(findings, (finding) => finding.matchedGoldens).get('one');
  if (owners === undefined) return { truePositives: 0, owners: new Map() };
  return { truePositives: owners.size, owners };
}

/**
 * **What the greedy protocol would have said, re-derived from the same verdicts.**
 *
 * This is not a control the record keeps for decoration. The previous figure for both arms was produced by this walk, so
 * the difference between it and `matchingOf` is the size of the correction - and a correction whose size is not printed
 * is a correction a reader cannot tell from a change of corpus. The rows arrive in file order and `matches` in golden
 * index order, which is exactly the order the old loop asked its questions in, so this reproduces that loop's answer
 * without asking a single model.
 */
export function greedyCount(rows) {
  const held = new Set();
  for (const row of rows) {
    for (const golden of row.matches ?? []) {
      if (held.has(golden)) continue;
      held.add(golden);
      break;
    }
  }
  return held.size;
}

/**
 * **One candidate as a matrix row, whatever shape it arrives in - and the only place that shape is decided.**
 *
 * There were four copies of this map: `candidatesFor`'s object branch, its string branch, its fallback over
 * `review_comments`, and a fifth written inline for our own candidates file. **Every one of them had to remember every
 * field, and the one that reads our own file forgot the two this round added** - so the R-259 dispatch wrote `score` and
 * `severityRank` for all `512` comments, `candidates.json` carried them, and the matrix shipped with neither. A field
 * that has to be remembered in five places is remembered in four.
 *
 * **`null` is a state and `0` is a measurement**, so a number is copied only when it is one: an arm that does not score
 * its candidates must read as unmeasured rather than as scoring zero, or a reader comparing two arms would compare a
 * measurement with an absence.
 */
export function candidateRowOf(candidate) {
  if (typeof candidate === 'string') {
    return {
      text: candidate,
      path: null,
      line: null,
      lane: '',
      severity: '',
      severityRank: null,
      score: null,
      evidence: null,
      emitted: true,
      arrival: null,
      pathCrowding: null,
    };
  }
  return {
    text: String(candidate?.text ?? ''),
    path: candidate?.path ?? null,
    line: candidate?.line ?? null,
    lane: String(candidate?.lane ?? ''),
    severity: String(candidate?.severity ?? ''),
    severityRank: typeof candidate?.severityRank === 'number' ? candidate.severityRank : null,
    score: typeof candidate?.score === 'number' ? candidate.score : null,
    evidence: candidate?.evidence ?? null,
    // **Whether the cap kept this candidate**, so a pool record can be judged whole and still publish the emitted
    // point; an older row with no flag is emitted by construction rather than unmeasured.
    emitted: candidate?.emitted !== false,
    arrival: typeof candidate?.arrival === 'number' ? candidate.arrival : null,
    pathCrowding: typeof candidate?.pathCrowding === 'number' ? candidate.pathCrowding : null,
  };
}

/** The pull requests of a matrix, in the order the record holds them. */
export function pullRequestsOf(matrix) {
  return Object.entries(matrix?.prs ?? {});
}

/** One (pull request, tool) row set, or `null` when the record has no such arm. */
export function armOf(matrix, tool) {
  const rows = [];
  let goldens = 0;
  for (const [pr, entry] of pullRequestsOf(matrix)) {
    const arm = entry?.tools?.[tool];
    if (arm === undefined || !Array.isArray(arm.rows)) continue;
    goldens += Number(entry?.goldens ?? 0);
    rows.push({
      pr,
      goldens: Number(entry?.goldens ?? 0),
      ranked: arm.ranked === true,
      rows: arm.rows,
    });
  }
  return rows.length === 0 ? null : { tool, goldens, pullRequests: rows };
}

/**
 * **The order the current ranker would put a recorded matrix's rows in, as a comparison over three recorded numbers.**
 *
 * Severity rank descending, then the ranker's own score descending, then arrival. **No domain table lives here**: the rank
 * was assigned by the arm's build and travels in the row, so a reader that sorts a record cannot disagree with the engine
 * about whether `critical` outranks `high`. A row from an arm that does not score itself arrives with `null` in both keys
 * and falls through to its arrival position, which is the honest reading - that arm has no ranking to re-cut.
 *
 * **Re-ordering is not re-measuring.** Every row already carries its verdicts, so a curve drawn from these rows is drawn
 * from the same paid answers as the emitted one; the two differ in which `k` rows a budget keeps, and in nothing else.
 */
export function byRecordedRankKey(left, leftAt, right, rightAt) {
  return (
    (right.severityRank ?? -1) - (left.severityRank ?? -1) ||
    (right.score ?? -1) - (left.score ?? -1) ||
    arrivalOf(left, leftAt) - arrivalOf(right, rightAt)
  );
}

/** The arrival position the engine recorded, or the reader's own index for a record that predates the field. */
function arrivalOf(row, fallback) {
  return typeof row?.arrival === 'number' ? row.arrival : fallback;
}

/**
 * **The order the ranking *used to* put the same rows in**, which is what makes a ranking change a comparison rather
 * than a claim.
 *
 * The R-259 dispatch emits severity-first. **A matrix written by that dispatch therefore cannot show what the change
 * bought by being read against itself** - its emitted order *is* the new order - so the previous policy is re-derived
 * from the same rows: the additive score first, then agreement, then severity, then arrival, which is the comparator
 * `rankFindings` shipped before this round. Every one of those numbers is in the row (`score`, `evidence.agreement`,
 * `severityRank`), so the comparison is arithmetic over one purchase and not a second measurement.
 *
 * **Two reviewers are not compared across two dispatches here**, and that distinction is the point: a fresh run would
 * put fresh model output on both sides and call the difference a ranking effect.
 */
export function byLegacyRankKey(left, leftAt, right, rightAt) {
  return (
    (right.score ?? -1) - (left.score ?? -1) ||
    (right.evidence?.agreement ?? 0) - (left.evidence?.agreement ?? 0) ||
    (right.severityRank ?? -1) - (left.severityRank ?? -1) ||
    leftAt - rightAt
  );
}

/**
 * **The same rows in the order the breadth policy puts them: severity, then how crowded the path already is, then
 * score.**
 *
 * The breadth key is a count rather than a pairwise comparison, so this function takes an arm rather than a comparator:
 * crowding is the number of earlier rows on the same path in the un-crowded order, and a row's count therefore depends
 * on the whole list. **It is computed exactly as `rankFindings` computes it** - sort by the recorded key (severity rank
 * descending, score descending, arrival), walk that order counting earlier rows per path, then order by severity rank,
 * crowding, score, arrival.
 *
 * **Only the order inside a severity class is re-cut**, and the order of the severity classes themselves is the one the
 * arm already held. That is what the product's comparator does - severity is its first key - and it keeps this re-cut
 * honest on a matrix produced by an older ordering: a key that changes two things at once could not be attributed to
 * either. An empty or absent path is not a file and never crowds.
 *
 * **An arm that records no severity rank is returned untouched**, because it has no ranking to re-cut: crowding over an
 * unscored arm would invent an ordering for a reviewer who chose its own.
 */
export function byCrowdedRankKey(arm) {
  if (
    !arm.pullRequests.some((pull) => pull.rows.some((row) => typeof row.severityRank === 'number'))
  )
    return arm;
  return {
    ...arm,
    pullRequests: arm.pullRequests.map((pull) => {
      const indexed = pull.rows.map((row, index) => ({ row, index }));
      // **A pool record already carries the engine's own crowding count**, so re-cutting it is the recorded key read
      // back rather than a second derivation - and the arrival tie-break is the engine's input position too.
      if (pull.rows.every((row) => typeof row.pathCrowding === 'number')) {
        const ordered = indexed
          .slice()
          .sort(
            (left, right) =>
              (right.row.severityRank ?? -1) - (left.row.severityRank ?? -1) ||
              (left.row.pathCrowding ?? 0) - (right.row.pathCrowding ?? 0) ||
              (right.row.score ?? -1) - (left.row.score ?? -1) ||
              arrivalOf(left.row, left.index) - arrivalOf(right.row, right.index),
          );
        return { ...pull, rows: ordered.map((entry) => entry.row) };
      }
      const unCrowded = indexed
        .slice()
        .sort((left, right) => byRecordedRankKey(left.row, left.index, right.row, right.index));
      const seen = new Map();
      const crowding = new Map();
      for (const entry of unCrowded) {
        const path = typeof entry.row.path === 'string' ? entry.row.path : '';
        const count = path === '' ? 0 : (seen.get(path) ?? 0);
        crowding.set(entry.index, count);
        if (path !== '') seen.set(path, count + 1);
      }
      // **Grouped by the severity rank the row recorded**, preserving the order in which the classes appeared so the
      // re-cut touches only what the breadth key can decide.
      const classes = new Map();
      for (const entry of indexed) {
        const rank = entry.row.severityRank ?? -1;
        const members = classes.get(rank);
        if (members) members.push(entry);
        else classes.set(rank, [entry]);
      }
      const ordered = [...classes.values()].flatMap((members) =>
        members
          .slice()
          .sort(
            (left, right) =>
              crowding.get(left.index) - crowding.get(right.index) ||
              (right.row.score ?? -1) - (left.row.score ?? -1) ||
              arrivalOf(left.row, left.index) - arrivalOf(right.row, right.index),
          ),
      );
      return { ...pull, rows: ordered.map((entry) => entry.row) };
    }),
  };
}

/**
 * **The agreement policy re-cut from a pool**: severity, then corroboration, then breadth across paths, then score.
 *
 * R-262 measured this key on emitted rows and reverted it after a paid emission regressed, because the re-cut held the
 * row set fixed while the product ranks before the cap. With the pre-cap pool recorded, the same key is a question a
 * matrix can finally answer: crowding is recomputed over the agreement order exactly as the engine would compute it, and
 * the missing or non-finite agreement reads as one lane rather than zero.
 */
export function byAgreementRankKey(arm) {
  const available = arm.pullRequests.some((pull) =>
    pull.rows.some(
      (row) => typeof row.severityRank === 'number' && typeof row.evidence?.agreement === 'number',
    ),
  );
  if (!available) return arm;
  return {
    ...arm,
    pullRequests: arm.pullRequests.map((pull) => {
      const indexed = pull.rows.map((row, index) => ({ row, index }));
      const agreementOf = (row) => {
        const value = row?.evidence?.agreement;
        return typeof value === 'number' && Number.isFinite(value) ? Math.max(1, value) : 1;
      };
      const unCrowded = indexed
        .slice()
        .sort(
          (left, right) =>
            (right.row.severityRank ?? -1) - (left.row.severityRank ?? -1) ||
            agreementOf(right.row) - agreementOf(left.row) ||
            (right.row.score ?? -1) - (left.row.score ?? -1) ||
            arrivalOf(left.row, left.index) - arrivalOf(right.row, right.index),
        );
      const seen = new Map();
      const crowding = new Map();
      for (const entry of unCrowded) {
        const path = typeof entry.row.path === 'string' ? entry.row.path : '';
        const count = path === '' ? 0 : (seen.get(path) ?? 0);
        crowding.set(entry.index, count);
        if (path !== '') seen.set(path, count + 1);
      }
      const ordered = indexed
        .slice()
        .sort(
          (left, right) =>
            (right.row.severityRank ?? -1) - (left.row.severityRank ?? -1) ||
            agreementOf(right.row) - agreementOf(left.row) ||
            (crowding.get(left.index) ?? 0) - (crowding.get(right.index) ?? 0) ||
            (right.row.score ?? -1) - (left.row.score ?? -1) ||
            arrivalOf(left.row, left.index) - arrivalOf(right.row, right.index),
        );
      return { ...pull, rows: ordered.map((entry) => entry.row) };
    }),
  };
}

/**
 * **The same comments in a different order, which is what makes a ranker a `$0` question.**
 *
 * A matrix is one row per candidate with its verdicts attached, so the order the rows sit in is the *only* thing a
 * ranking decides - and re-order them and the same purchase answers a different question. `compare` receives the row and
 * its arrival position, so a comparator can break a tie the way the arm's own build would.
 *
 * **The position handed to `compare` is the arrival index, not the row's `i`**, because a record whose rows were already
 * re-ordered would otherwise tie-break on a number that has moved. **And the pull requests stay independent**: a budget is
 * per pull request, so a cross-pull-request ordering would be an ordering over a set no reader ever sees as one list.
 */
export function orderedBy(arm, compare) {
  return {
    ...arm,
    pullRequests: arm.pullRequests.map((pull) => ({
      ...pull,
      rows: pull.rows
        .map((row, index) => ({ row, index }))
        .sort((left, right) => compare(left.row, left.index, right.row, right.index))
        .map((entry) => entry.row),
    })),
  };
}

/**
 * **The cut curve, as findings this repository's own operating-point arithmetic can score.**
 *
 * A cut is a per-pull-request budget over the order the arm recorded: `k` candidates per pull request, taken from the
 * front. The conversion to `findings` is what lets `score` and any future `applyCut` step apply unchanged - the Martian
 * lane and the AACR lane then differ in their corpus and not in their arithmetic.
 */
export function findingsOf(arm, budget = Number.POSITIVE_INFINITY) {
  const findings = [];
  for (const pull of arm.pullRequests) {
    for (const row of pull.rows.slice(0, budget)) {
      findings.push({
        pr: pull.pr,
        matchedGoldens: row.matches ?? [],
        score: -Number(row.i ?? 0),
        path: row.path ?? '',
        lane: row.lane ?? '',
        severity: row.severity ?? '',
      });
    }
  }
  return findings;
}

/** One point of a curve, with the two weightings their own dashboard offers. */
function pointOf(budget, emitted, truePositives, goldens) {
  const precision = emitted === 0 ? 0 : truePositives / emitted;
  const recall = goldens === 0 ? 0 : truePositives / goldens;
  const beta = (weight) => {
    const squared = weight * weight;
    const denominator = squared * precision + recall;
    return denominator > 0 ? ((1 + squared) * precision * recall) / denominator : 0;
  };
  const round = (value) => Math.round(value * 10000) / 10000;
  return {
    budget,
    emitted,
    truePositives,
    falsePositives: emitted - truePositives,
    falseNegatives: Math.max(0, goldens - truePositives),
    precision: round(precision),
    recall: round(recall),
    f05: round(beta(0.5)),
    f1: round(beta(1)),
    f2: round(beta(2)),
  };
}

/**
 * **The curve the recorded order actually produces.**
 *
 * `budgets` are per-pull-request comment counts. A budget larger than a pull request's own row count spends what exists
 * rather than what was asked for, and the emitted count says which happened - so a curve over `1..12` on a corpus whose
 * rows average ten comments is a curve whose last two points are the same point, visibly.
 */
export function curveOf(arm, budgets) {
  return budgets.map((budget) => {
    const point = score(findingsOf(arm, budget), (finding) => finding.matchedGoldens, arm.goldens);
    return pointOf(budget, point.emitted, point.truePositives, arm.goldens);
  });
}

/**
 * **The ceiling: the best F1 any ordering of the same rows could reach at each budget.**
 *
 * Per pull request the reachable count is `min(k, ν)` - see the header for why that is the whole answer rather than a
 * bound - and the pull requests are independent, so the aggregate is the sum. **This is what makes the ranking's loss
 * a number**: at the same emitted count, the ceiling uses the same rows and the same verdicts, so the only difference
 * between the two curves is which rows were chosen.
 */
export function ceilingOf(arm, budgets) {
  const reach = arm.pullRequests.map((pull) => ({
    rows: pull.rows.length,
    reachable: matchingOf(pull.rows).truePositives,
  }));
  return budgets.map((budget) => {
    let truePositives = 0;
    let emitted = 0;
    for (const pull of reach) {
      truePositives += Math.min(budget, pull.reachable);
      emitted += Math.min(budget, pull.rows);
    }
    return pointOf(budget, emitted, truePositives, arm.goldens);
  });
}

/**
 * **The shipped point, rebuilt from the matrix, so a cut can be compared with a published figure.**
 *
 * An unmatched budget is the one the artifact published: every candidate the run emitted.
 */
export function shippedOf(arm) {
  // **The shipped point is what the cap kept**, so a pool record publishes its emitted subset while the curve and
  // ceiling beside it may use every candidate the lanes produced.
  const emittedArm = {
    ...arm,
    pullRequests: arm.pullRequests.map((pull) => ({
      ...pull,
      rows: pull.rows.filter((row) => row.emitted !== false),
    })),
  };
  const findings = findingsOf(emittedArm);
  const point = score(findings, (finding) => finding.matchedGoldens, arm.goldens);
  return pointOf('all', point.emitted, point.truePositives, arm.goldens);
}

/** The lane a candidate came from, or `''` when the arm does not record one. */
export function laneBreakdown(arm) {
  const byLane = new Map();
  for (const pull of arm.pullRequests) {
    for (const row of pull.rows) {
      if (row.emitted === false) continue;
      const lane = String(row.lane ?? '') || 'unspecified';
      const bucket = byLane.get(lane) ?? { lane, emitted: 0, carrying: 0 };
      bucket.emitted += 1;
      if ((row.matches ?? []).length > 0) bucket.carrying += 1;
      byLane.set(lane, bucket);
    }
  }
  return [...byLane.values()].sort((left, right) => right.emitted - left.emitted);
}

/**
 * **A matrix is checked before it is used, because a malformed one scores as a reviewer who found nothing.**
 *
 * Every check here is a way for the record to be wrong *without looking wrong*: a golden index past the pull request's
 * own count (a cross-pull-request merge), a duplicate index in one row (the same golden credited twice), a row that
 * names no candidate index, a tool with no rows on a pull request that has goldens. The function returns what it checked
 * so a caller can print it, and throws with a sentence naming the first violation - a refusal that says which entry is
 * wrong is cheaper than a table that is quietly divided by the wrong denominator.
 *
 * **It also separates the two counts a board is priced with**, and this is not pedantry: `judgedPairs` is `Σ rows ×
 * goldens`, every pair the run asked about and therefore the number its ceiling and its bill are both set against;
 * `matchedPairs` is how many of those came back true. The board published the second under the first's name (`262`
 * beside a `4 241`-pair dispatch), which under-prices every budget a reader would plan with.
 */
export function auditMatrix(matrix) {
  if (matrix?.version !== MATRIX_VERSION)
    throw new Error(
      `the matrix is ${String(matrix?.version)}, and this reader knows ${MATRIX_VERSION}`,
    );
  const pulls = pullRequestsOf(matrix);
  if (pulls.length === 0) throw new Error('the matrix holds no pull requests');
  let rows = 0;
  let judgedPairs = 0;
  let matchedPairs = 0;
  let unanswered = 0;
  const tools = new Set();
  for (const [pr, entry] of pulls) {
    const goldens = Number(entry?.goldens ?? -1);
    if (!Number.isInteger(goldens) || goldens < 0)
      throw new Error(`${pr} records ${String(entry?.goldens)} goldens`);
    for (const [tool, arm] of Object.entries(entry?.tools ?? {})) {
      tools.add(tool);
      if (!Array.isArray(arm?.rows)) throw new Error(`${pr} carries no rows for ${tool}`);
      // **What the run paid for, read from the rows rather than trusted to a total**: every candidate is asked about
      // every golden, so an arm of `n` rows on a pull request with `g` goldens spent `n × g` calls. The matches are the
      // share of those that came back true, and the two have been published under one name once already.
      judgedPairs += arm.rows.length * goldens;
      for (const [at, row] of arm.rows.entries()) {
        rows += 1;
        const index = Number(row?.i ?? at);
        if (!Number.isInteger(index) || index < 0)
          throw new Error(`${pr}/${tool} row ${String(at)} names candidate ${String(row?.i)}`);
        const seen = new Set();
        for (const golden of row?.matches ?? []) {
          matchedPairs += 1;
          if (!Number.isInteger(golden) || golden < 0 || golden >= goldens)
            throw new Error(
              `${pr}/${tool} row ${String(at)} matches golden ${String(golden)} of ${String(goldens)}`,
            );
          if (seen.has(golden))
            throw new Error(
              `${pr}/${tool} row ${String(at)} matches golden ${String(golden)} twice`,
            );
          seen.add(golden);
        }
        unanswered += Number(row?.unanswered ?? 0);
      }
    }
  }
  // **`matchedPairs ≤ judgedPairs` follows from the checks above** - a row's matches are distinct indices inside its
  // pull request's golden range - so the pair is reported rather than cross-checked: `judgedPairs` is what the bill and
  // the ceiling are priced against, `matchedPairs` is what came back true, and neither stands in for the other.
  return { prs: pulls.length, tools: tools.size, rows, judgedPairs, matchedPairs, unanswered };
}
