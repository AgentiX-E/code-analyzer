// One judge, one corpus, every tool - including ours - scored the same way.
//
// **Why this replaces the recomputation.** The figure an earlier commit recorded for the field was **recomputed from
// their committed `evaluations.json`**, which is **a second-hand number**: it is what their judge already decided, so
// it can be checked and it cannot be re-taken. **And the whole point of this stretch is that a figure two parties do
// not produce the same way is not a comparison.**
//
// **What makes the first-hand version possible, and it was there the whole time**: the repository ships
// **`offline/results/benchmark_data.json`**, which holds **every tool's raw review comments for all 50 PRs** - not
// just the scores. **So every tool's comments can be re-judged by one judge**, and **ours can be judged beside
// them** - which turns *"we compared our number with a published number"* into **"we scored every tool, including
// ours, with one prompt and one model."**
//
// **And the judge is ours and is named.** `MARTIAN_BASE_URL` points at DeepSeek and `MARTIAN_MODEL` names the model,
// both of which their `LLMJudge` reads. **The artifact records the model, the commit of their repository, and the
// number of tools scored**, because **a table that does not say who judged it is the thing this file exists to stop
// producing.**
//
// **And a caveat this cannot remove, stated here rather than in a footnote.** Their `step0_fork_prs` installs each
// tool on a fork and **lets the tool review at the time of the PR**, so **their comments are what a tool with a
// GitHub app produced.** **Ours are produced by our engine reading the same diff** - **the same input, a different
// route**, and **that difference is recorded in every row rather than buried in one.**

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import {
  MATRIX_VERSION,
  candidateRowOf,
  greedyCount,
  matchingOf,
} from '../../scripts/lib/judge-matrix.mjs';

const MARTIAN = process.env['MARTIAN_DIR'] ?? '/tmp/martian';
const OFFLINE = join(MARTIAN, 'offline');
const DATA = join(OFFLINE, 'results', 'benchmark_data.json');
const MARTIAN_CANDIDATES_DIR = join(OFFLINE, 'results', 'openai_gpt-5.2');
const TOOL = process.env['MARTIAN_TOOL'] ?? 'agentix-e';
const MODEL = process.env['MARTIAN_MODEL'] ?? 'deepseek-chat';
const HAS_KEY = Boolean(process.env['MARTIAN_API_KEY']);
// **Fifty, which is the corpus.** The default was six, and the step that runs this script never passed the variable, so the
// table scored fifty-three tools over six pull requests while our own row came from a fifty-row file - a comparison of two
// corpora wearing one heading. §278.4.
const MAX_PRS = Number(process.env['MAX_PRS'] ?? '50');
/** Verdicts already paid for, keyed by what decides them, so a re-run buys only the pairs it has not seen. */
const CACHE_PATH = process.env['MARTIAN_JUDGE_CACHE'] ?? '';
/**
 * **The pair ceiling, because the judge is the expensive half of this job and it had no cap at all.**
 *
 * The matrix costs `candidates × goldens` per arm - about 1 800 pairs per arm on this corpus - which is a price that
 * scales with what the reviewer emitted rather than with anything a person chose. Two arms at twelve comments on fifty
 * pull requests with eight goldens each is 9 600 pairs, and a reviewer that regressed to forty comments a pull request
 * would quadruple the bill silently. **So the count is bounded and the refusal is an error**: a job that stops has a
 * number a person can read; a job that half-judged a corpus and printed a table has a figure that looks like a
 * measurement.
 */
const MAX_PAIRS = Number(process.env['MARTIAN_JUDGE_MAX_PAIRS'] ?? '6000');
/**
 * **How many judge calls are in flight at once.**
 *
 * The price of a run is pairs × tokens and does not move with this number; **the wall clock does**, and a job has a
 * budget in minutes as well as in dollars. Eight is chosen against the endpoint rather than against the box: DeepSeek
 * accepts concurrent chat completions and a pool of eight stays far inside its rate limits, while a hundred would trade a
 * faster run for `429`s and the retry backoff that follows them.
 */
const JUDGE_CONCURRENCY = Number(process.env['MARTIAN_JUDGE_CONCURRENCY'] ?? '8');

/**
 * **Whether our arm's candidate order is the engine's ranking, read from the harness that wrote it.**
 *
 * The harness records `configuration.order` (`engine-rank` or `arrival`), because the pull-request scope spends a ranked
 * budget and the file scope spends per-lane slots - so only the harness knows which of the two produced this file. A cut
 * curve is a statement about the product's ordering, and a table that re-cut an arrival order while calling it a ranking
 * would be pricing a ranker that never ran. `null` when the harness record is absent, which is not `false`.
 */
/**
 * **Whether this run judges the pre-cap pool or only the emitted candidates.**
 *
 * The harness always writes `precap.json` (free: no extra model call), but judging every candidate multiplies the
 * judge pairs, so the purchase is opt-in. With it on, the matrix records every candidate with its `emitted` flag and
 * the published point is rebuilt from the emitted subset, which makes any ranking policy's top-k at the cap a `$0`
 * re-cut over verdicts this run already paid for.
 */
const PRECAP = ['1', 'on', 'true'].includes(
  String(process.env['MARTIAN_PRECAP'] ?? '').toLowerCase(),
);
const MATRIX_OUT = join('benchmarks', 'martian-judge-matrix.json');
const POOL_MATRIX_OUT = join('benchmarks', 'martian-pool-matrix.json');
const POOL_TABLE_OUT = join('benchmarks', 'martian-pool-comparison.json');

const RANKED = (() => {
  try {
    const record = JSON.parse(readFileSync(resolve('benchmarks', 'martian-harness.json'), 'utf8'));
    const order = record?.configuration?.order;
    return order === 'engine-rank' ? true : order === 'arrival' ? false : null;
  } catch {
    return null;
  }
})();

/**
 * **The judge's prompt, which is theirs and not ours.**
 *
 * §278.3: this script used to ask a different question from the one `step3_judge_comments.py` asks - ours wanted
 * `{"match", "confidence"}`, theirs wants `{"reasoning", "match", "confidence"}` and opens by naming the task. Both went to
 * `deepseek-chat`, so `judge.model` was true and the caption *"one judge"* was not: our arm was scored by their prompt and
 * the field by ours. **A comparison is two numbers produced the same way**, so the wording is copied verbatim from
 * `offline/code_review_benchmark/step3_judge_comments.py` and the field, our arm and the competitor arm all go through it.
 */
const JUDGE_PROMPT = `You are evaluating AI code review tools.
Determine if the candidate issue matches the golden (expected) comment.

Golden Comment (the issue we're looking for):
{golden_comment}

Candidate Issue (from the tool's review):
{candidate}

Instructions:
- Determine if the candidate identifies the SAME underlying issue as the golden comment
- Accept semantic matches - different wording is fine if it's the same problem
- Focus on whether they point to the same bug, concern, or code issue

Respond with ONLY a JSON object:
{"reasoning": "brief explanation", "match": true/false, "confidence": 0.0-1.0}`;

/** The prompt for one pair, with the two substitutions in the order their own formatter makes them. */
export function promptFor(golden, candidate) {
  return JUDGE_PROMPT.replace('{golden_comment}', golden).replace('{candidate}', candidate);
}

/**
 * **Every tool this table can score**: the ones the corpus reviewed, plus the ones only our candidates file has.
 *
 * The second half is not a convenience. `open-code-review-deepseek` is a tool *we* run on their corpus, so
 * `benchmark_data.json` has no `reviews[]` entry for it - their `step3` builds its work list from that list, which is why a
 * `--tool open-code-review-deepseek` invocation loaded fifty PRs, reported *resuming 50 evaluations*, and judged nothing.
 * **A table that can only score tools the corpus happens to list is a table that cannot score the competitor we are
 * comparing against.** §278.2.
 */
export function toolsToScore(data, urls, ours) {
  const tools = new Set([TOOL]);
  for (const url of urls) for (const review of data[url]?.reviews ?? []) tools.add(review.tool);
  for (const url of urls) for (const tool of Object.keys(ours[url] ?? {})) tools.add(tool);
  return [...tools].sort();
}

/**
 * **The two arms, which is the comparison this job exists for.**
 *
 * Scoring the whole field costs fifty-three times what scoring our arm against the competitor costs, and the claim §276.5
 * registered is the head-to-head: *our arm and the competitor, both on fifty pull requests, one judge*. **A table is not
 * free**, and a job whose default is the expensive one is a job that either runs rarely or costs five dollars a dispatch to
 * answer a question nobody asked. So the default is the arms, `MARTIAN_FIELD=1` scores the field, and the artifact records
 * which was scored under `toolsScope` - a reader can tell the two tables apart without a changelog.
 */
export function armsToScore(urls, ours, tool) {
  const tools = new Set([tool]);
  for (const url of urls) for (const name of Object.keys(ours[url] ?? {})) tools.add(name);
  return [...tools].sort();
}

/**
 * **The pull requests this table scores, which are the ones the harness reviewed.**
 *
 * `benchmark_data.json` and the harness's candidates file do not have to list the fifty rows in the same order: the
 * harness walks the corpus it downloaded and the data file starts with another repository. Slicing the data file's
 * first `MAX_PRS` keys therefore scored a smaller dispatch on five pull requests nobody reviewed - the five-PR smoke
 * read `tools with candidates 0` while the candidates file carried forty-nine candidates for other URLs. So when our
 * candidates file exists, its keys (filtered to URLs the data actually has) decide the slice; without it the data's
 * order stands.
 */
export function prUrlsToScore(data, ours, limit) {
  const reviewed = Object.keys(ours).filter((url) => Object.hasOwn(data, url));
  const pool = reviewed.length > 0 ? reviewed : Object.keys(data);
  return pool.slice(0, limit);
}

/** The cache of paid verdicts, loaded once and written once, so a re-run costs only what it has not decided. */
function loadCache() {
  if (CACHE_PATH === '') return new Map();
  try {
    return new Map(Object.entries(JSON.parse(readFileSync(CACHE_PATH, 'utf8'))));
  } catch {
    return new Map();
  }
}

const CACHE = loadCache();

async function judge(candidate, golden) {
  const key = process.env['MARTIAN_API_KEY'];
  const base = process.env['MARTIAN_BASE_URL'] ?? 'https://api.deepseek.com/v1';
  const prompt = promptFor(golden, candidate);
  const cacheKey = createHash('sha256').update(`${MODEL}\u0000${prompt}`).digest('hex');
  if (CACHE.has(cacheKey)) return CACHE.get(cacheKey);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const res = await fetch(`${base}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
        body: JSON.stringify({
          model: MODEL,
          temperature: 0,
          messages: [
            {
              role: 'system',
              content: 'You are a precise code review evaluator. Always respond with valid JSON.',
            },
            { role: 'user', content: prompt },
          ],
        }),
      });
      if (!res.ok) throw new Error(`http ${res.status}`);
      const body = await res.json();
      const text = String(body.choices?.[0]?.message?.content ?? '')
        .replace(/```json|```/g, '')
        .trim();
      const parsed = JSON.parse(text);
      const verdict = Boolean(parsed.match);
      CACHE.set(cacheKey, verdict);
      return verdict;
    } catch {
      await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
    }
  }
  // **A judge failure is not a non-match.** It is counted separately, because **"the judge said no" and "the judge did
  // not answer" are different facts about a candidate** - the distinction this project has now drawn nine times.
  return null;
}

async function main() {
  const base = {
    comment: [
      'Every tool in the field, scored by one judge on one corpus, beside ours.',
      '',
      "**The field's raw review comments come from their own `offline/results/benchmark_data.json`**, which ships",
      "every tool's comments for all 50 PRs. **The judge is ours and is named**, and **ours is scored the same way**",
      '- which is what makes this a comparison rather than two numbers placed side by side.',
    ],
    measuredAt: new Date().toISOString().slice(0, 10),
    where: 'github-actions',
    judge: { model: MODEL, endpoint: process.env['MARTIAN_BASE_URL'] ?? 'default' },
    route: {
      field: "the tool's own comments, shipped in the benchmark repo",
      ours: 'our engine reading the diff',
    },
    caveat:
      'Their comments were produced by each tool installed on a fork; ours by our engine reading the same diff.',
  };

  if (!existsSync(DATA)) {
    write({
      ...base,
      skipped: { reason: 'benchmark_data.json was not found in their repository' },
    });
    console.log('FIELD-COMPARISON skipped: no benchmark data');
    return;
  }
  if (!HAS_KEY) {
    write({ ...base, skipped: { reason: 'MARTIAN_API_KEY is not configured' } });
    console.log('FIELD-COMPARISON skipped: no judge credential');
    return;
  }

  const data = JSON.parse(readFileSync(DATA, 'utf8'));
  // **Their tools, from the shipped comments** - plus ours, from the candidates our own script wrote.
  const modelDir = join(OFFLINE, 'results', MODEL.replace(/\//g, '_'));
  const oursPath = join(modelDir, 'candidates.json');
  const ours = existsSync(oursPath) ? JSON.parse(readFileSync(oursPath, 'utf8')) : {};
  // **The pool the cap was applied to, when this dispatch bought its verdicts.** A missing pool is refused rather than
  // silently read as the emitted set, because a figure that claimed to price the cap over survivors would be the same
  // fixed-row mistake R-262 paid for.
  const precapPath = join(modelDir, 'precap.json');
  if (PRECAP && !existsSync(precapPath))
    throw new Error(
      `MARTIAN_PRECAP is on and no pre-cap pool exists at ${precapPath}; dispatch the harness that writes one rather ` +
        'than judging the emitted set under a pool heading',
    );
  const precap = PRECAP ? JSON.parse(readFileSync(precapPath, 'utf8')) : {};
  if (PRECAP) {
    const pooled = Object.values(precap).filter((byTool) =>
      Array.isArray(byTool?.[TOOL]) ? byTool[TOOL].length > 0 : false,
    ).length;
    if (pooled === 0)
      throw new Error(`the pre-cap pool at ${precapPath} carries no rows for ${TOOL}`);
    console.log(
      `FIELD-COMPARISON read the pre-cap pool for ${TOOL} over ${String(pooled)} pull requests`,
    );
  }

  // **And the field's candidates are in a second file, which the first run did not read.**
  //
  // **What went wrong, because it is the whole reason this block exists.** The run that produced 50 rows of zero read
  // `review.candidates` out of `benchmark_data.json` - **and that file has no `candidates` field on a review.** Its
  // keys are `tool`, `repo_name`, `pr_url` and `review_comments`; **the issue statements live in
  // `results/{model}/candidates.json`**, which is **what their `step2_extract_comments` writes and what `step3` reads.**
  // **So every tool looked silent**, the table was 50 rows of zero, and **the job reported success** - **the same
  // failure shape as the overwrite it was fixed alongside.**
  const shippedCandidates = {};
  for (const candidateFile of [
    join(MARTIAN_CANDIDATES_DIR, 'candidates.json'),
    join(OFFLINE, 'results', 'openai_gpt-5.2', 'candidates.json'),
    join(OFFLINE, 'results', 'anthropic_claude-opus-4-5-20251101', 'candidates.json'),
  ]) {
    if (!existsSync(candidateFile)) continue;
    try {
      const parsed = JSON.parse(readFileSync(candidateFile, 'utf8'));
      for (const [url, byTool] of Object.entries(parsed)) {
        shippedCandidates[url] = { ...(shippedCandidates[url] ?? {}), ...byTool };
      }
      console.log(`FIELD-COMPARISON read candidates from ${candidateFile}`);
    } catch (error) {
      console.log(`FIELD-COMPARISON could not parse ${candidateFile}: ${error.message}`);
    }
  }

  /** The issue statements for one tool on one PR, from whichever source has them. */
  /**
   * **Where a tool's candidates come from, in three sources and one shape.** The shape is `candidateRowOf`'s - the matrix
   * library's - because **this function used to decide it twice and the caller a third time**, and the third copy is the
   * one that dropped the rank keys the whole re-cut depends on.
   */
  function candidatesFor(url, tool, shipped) {
    const fromFile = shippedCandidates[url]?.[tool];
    if (Array.isArray(fromFile) && fromFile.length > 0)
      return fromFile.map(candidateRowOf).filter((row) => row.text !== '');
    const inline = shipped?.candidates;
    if (Array.isArray(inline) && inline.length > 0)
      return inline.map(candidateRowOf).filter((row) => row.text !== '');
    // **The fallback reads the comment bodies**, because **a tool whose candidates were never extracted still made
    // comments**, and **a comparison that counts them as silent would report a field-wide zero** - which is exactly
    // what the first run did.
    return (shipped?.review_comments ?? [])
      .map((comment) =>
        candidateRowOf({
          text: String(comment?.body ?? ''),
          path: comment?.path,
          line: comment?.line,
        }),
      )
      .filter((row) => row.text !== '');
  }

  const urls = prUrlsToScore(data, ours, MAX_PRS);
  // **Every tool the corpus reviewed and every tool our own candidates file carries**, because the competitor arm is one we
  // run and therefore one the corpus does not list (§278.2). **`MARTIAN_FIELD=1` widens it to the whole field**, which is the
  // table a reader wants for a ranking and fifty times the bill for a comparison.
  const field = process.env['MARTIAN_FIELD'] === '1';
  const tools = field ? toolsToScore(data, urls, ours) : armsToScore(urls, ours, TOOL);

  const per = new Map();
  const toolsWithCandidates = new Set();
  let unanswered = 0;
  let pairsJudged = 0;

  /**
   * **The verdicts, kept as the matrix they are**, which is the record the cut curve is recomputed from.
   *
   * The loop that used to live here asked the judge about goldens **until the first match** and then kept only the
   * aggregate. That made the figure depend on the order the candidates were listed in (for us, the order five lanes
   * happened to finish in), reported a *lower bound* on the number of goldens the emitted set covers rather than the
   * number, and threw away every verdict, so the one question this board's own result raises - *what would this
   * reviewer score at five comments instead of twelve* - could only be answered by paying for the run again.
   *
   * **So every pair is asked**, which costs about the same as before (a candidate that matched early used to skip the
   * rest of its row, and 85% of our candidates match nothing, so they already asked every pair), and the answers are
   * written to a file the repository can re-read. `greedyCount` re-derives what the old loop would have said from the
   * same verdicts, so the correction is printed rather than implied.
   */
  const matrix = {
    version: MATRIX_VERSION,
    measuredAt: base.measuredAt,
    judge: {
      model: MODEL,
      endpoint: process.env['MARTIAN_BASE_URL'] ?? 'default',
      prompt: 'step3_judge_comments',
    },
    prs: {},
  };

  for (const url of urls) {
    const entry = data[url];
    const goldens = entry.golden_comments ?? [];
    matrix.prs[url] = { goldens: goldens.length, tools: {} };
    for (const tool of tools) {
      const shipped = (entry.reviews ?? []).find((r) => r.tool === tool);
      // **Ours comes from our own candidates file; theirs from whichever source holds them.** One lookup, three
      // sources, and **the count is logged** so a field-wide zero cannot pass as a measurement again.
      //
      // **And "ours" is two arms rather than one**: `ours[url]` is the file the harness writes, and since §276 it carries
      // `agentix-e` *and* the competitor we ran. Reading it only for `TOOL` is what left the competitor's 48 sets of
      // candidates unread while the log said they existed.
      // **The shared map, not a fourth copy of it.** This expression used to spell the shape out, and it is the one that
      // lost `severityRank` and `score` on the only arm that has them - a matrix that records no rank keys while the file
      // it was built from carries one on every row.
      const fromPool = PRECAP ? (precap[url]?.[tool] ?? []).map(candidateRowOf) : [];
      const fromOurs = (ours[url]?.[tool] ?? []).map(candidateRowOf);
      const candidates =
        fromPool.filter((candidate) => candidate.text !== '').length > 0
          ? fromPool.filter((candidate) => candidate.text !== '')
          : fromOurs.filter((candidate) => candidate.text !== '').length > 0
            ? fromOurs.filter((candidate) => candidate.text !== '')
            : candidatesFor(url, tool, shipped);
      if (candidates.length > 0) toolsWithCandidates.add(tool);
      /**
       * **Every pair, asked through a small pool - and the ceiling checked before the first call rather than during.**
       *
       * **Why a pool.** The loop above used to be one `await` per pair, which was fine while the walk stopped at its
       * first match and is not fine now that every row is asked: 3 600 pairs at one call each is between one and two
       * hours of wall clock, against a job budget of three. Eight in flight brings it to minutes and, more importantly,
       * makes the run's **duration** predictable in the same way its **bill** now is.
       *
       * **Why the ceiling moves to the front.** A limit checked inside the loop stops halfway through a corpus and leaves
       * a matrix that scores like a reviewer who emitted less. Checked here, a run that would exceed it refuses before
       * spending anything, and the sentence names the pair count it would have asked for.
       */
      const pairs = [];
      const pairsByRow = new Map();
      for (const [at] of candidates.entries()) {
        const own = [];
        for (let golden = 0; golden < goldens.length; golden += 1) {
          const pair = { at, golden, position: pairs.length };
          own.push(pair);
          pairs.push(pair);
        }
        pairsByRow.set(at, own);
      }
      if (pairsJudged + pairs.length > MAX_PAIRS)
        throw new Error(
          `this run would judge ${String(pairsJudged + pairs.length)} pairs and the ceiling is ${String(MAX_PAIRS)} ` +
            `(MARTIAN_JUDGE_MAX_PAIRS), reached at ${url} / ${tool}. Raise the ceiling if the corpus grew; do not read ` +
            'a truncated matrix as a score.',
        );
      pairsJudged += pairs.length;
      const verdicts = new Array(pairs.length);
      let next = 0;
      await Promise.all(
        Array.from({ length: Math.min(JUDGE_CONCURRENCY, pairs.length) }, async () => {
          for (;;) {
            const at = next;
            next += 1;
            if (at >= pairs.length) return;
            const pair = pairs[at];
            verdicts[at] = await judge(candidates[pair.at].text, goldens[pair.golden].comment);
          }
        }),
      );
      // **The rows are assembled after the pool rather than inside it**, so `matches` is in golden-index order whatever
      // order the answers arrived in - which is what makes `greedyCount` reproduce the old walk's answer exactly.
      const allRows = candidates.map((candidate, at) => {
        const matches = [];
        let lost = 0;
        for (const pair of pairsByRow.get(at) ?? []) {
          const verdict = verdicts[pair.position];
          if (verdict === null || verdict === undefined) lost += 1;
          else if (verdict) matches.push(pair.golden);
        }
        return {
          i: at,
          text: candidate.text,
          path: candidate.path,
          line: candidate.line,
          lane: candidate.lane,
          severity: candidate.severity,
          severityRank: candidate.severityRank ?? null,
          // **What the ranker saw when it chose this position**, recorded beside the verdict so a later re-weighting is
          // arithmetic over this file rather than a second purchase. `null` is "this arm does not score", not "zero".
          score: candidate.score ?? null,
          evidence: candidate.evidence ?? null,
          // **The pool keys travel beside the verdicts**: emitted separates the shipped slice from the dropped
          // candidates, arrival is the engine's input position for tie-breaks, and pathCrowding is the count the breadth
          // policy spent - so every policy's top-k is re-derivable from this row set without the engine.
          emitted: candidate.emitted !== false,
          arrival: candidate.arrival ?? null,
          pathCrowding: candidate.pathCrowding ?? null,
          matches,
          unanswered: lost,
        };
      });
      // **Whether this arm's order is a ranking or an arrival**, read from the harness's own record rather than assumed:
      // our harness writes its candidates in the order the budget spent, and the file arm (and every shipped tool)
      // writes them in the order they were produced. A cut over an arrival order is still a curve; it is simply not the
      // product's ordering, and the record says which is which.
      matrix.prs[url].tools[tool] = {
        ranked: tool === TOOL && RANKED === true,
        rows: allRows,
      };
      // **The published point is the emitted subset**, while the matrix and the curve keep the whole pool; an older
      // record has every row emitted, so this is the same arithmetic it always ran.
      const rows = allRows.filter((row) => row.emitted !== false);
      // **The metric is the maximum matching over the emitted row set**, and the greedy count is kept beside it because
      // it is the protocol the previously published figure used - one number telling the reader how large the
      // correction is.
      const truePositives = matchingOf(rows).truePositives;
      const acc = per.get(tool) ?? {
        tp: 0,
        fp: 0,
        fn: 0,
        judgeFailed: 0,
        tpGreedyMatched: 0,
        candidates: 0,
      };
      acc.tp += truePositives;
      acc.fn += Math.max(0, goldens.length - truePositives);
      acc.fp += Math.max(0, rows.length - truePositives);
      acc.candidates += rows.length;
      acc.tpGreedyMatched += greedyCount(rows);
      // **Judge failures and unanswered counts belong to the pairs actually asked**, which is the pool when one was
      // bought, not the emitted subset.
      acc.judgeFailed += allRows.reduce((sum, row) => sum + row.unanswered, 0);
      unanswered += allRows.reduce((sum, row) => sum + row.unanswered, 0);
      per.set(tool, acc);
    }
  }

  // **F-beta as well as F1, because a single F1 hides the trade the field is making.** Their own dashboard offers
  // beta from 0.5 to 3.0 and their documentation says why: *missed bugs are worse than false alarms* on some teams
  // and **the reverse on others** - so **a table that prints one F1 has chosen a side without saying so.** **F0.5
  // weights precision, F2 weights recall**, and **all three are reported per tool** because **a tool that looks
  // fifth on F1 can be first on F2 and that is a fact about the tool**.
  const fBeta = (p, r, beta) => {
    const b2 = beta * beta;
    const denom = b2 * p + r;
    return denom > 0 ? ((1 + b2) * p * r) / denom : 0;
  };
  const rows = [...per.entries()].map(([tool, a]) => {
    const p = a.tp + a.fp > 0 ? a.tp / (a.tp + a.fp) : 0;
    const r = a.tp + a.fn > 0 ? a.tp / (a.tp + a.fn) : 0;
    // **The same two figures under the protocol this replaces**, so the correction is a column rather than a changelog
    // entry: `tpGreedyMatched` is what the old first-match walk would have credited on the same verdicts. **Its false
    // positives are its own** (`candidates - tpGreedyMatched`), because a protocol that credits fewer goldens also
    // labels more comments wrong - reusing the matching protocol's `fp` would print a trade that did not happen.
    const greedyFp = Math.max(0, a.candidates - a.tpGreedyMatched);
    const pGreedy =
      a.tpGreedyMatched + greedyFp > 0 ? a.tpGreedyMatched / (a.tpGreedyMatched + greedyFp) : 0;
    const rGreedy =
      a.tpGreedyMatched + a.fn > 0 ? a.tpGreedyMatched / (a.tpGreedyMatched + a.fn) : 0;
    const round = (x) => Math.round(x * 10000) / 10000;
    return {
      tool,
      isOurs: tool === TOOL,
      precision: round(p),
      recall: round(r),
      f05: round(fBeta(p, r, 0.5)),
      f1: round(fBeta(p, r, 1)),
      f2: round(fBeta(p, r, 2)),
      // **What the same verdicts say under the first-match protocol**, which is the figure every earlier version of this
      // table published. Kept in the record so a reader comparing this run with the last one sees a protocol change
      // rather than a reviewer change.
      greedy: {
        tp: a.tpGreedyMatched,
        precision: round(pGreedy),
        recall: round(rGreedy),
        f1: round(fBeta(pGreedy, rGreedy, 1)),
      },
      ...a,
    };
  });
  rows.sort((a, b) => b.f1 - a.f1);
  // **And the rank under each weighting**, because **the ordering is the thing a reader takes away** and **an ordering
  // under F2 can differ from the one under F0.5 in a way a single column cannot show.**
  const rankBy = (key) =>
    [...rows]
      .sort((a, b) => b[key] - a[key])
      .reduce((acc, row, i) => {
        acc[row.tool] = i + 1;
        return acc;
      }, {});
  const ranks = { f05: rankBy('f05'), f1: rankBy('f1'), f2: rankBy('f2') };
  for (const row of rows)
    row.ranks = { f05: ranks.f05[row.tool], f1: ranks.f1[row.tool], f2: ranks.f2[row.tool] };

  write({
    ...base,
    prsScored: urls.length,
    toolsScored: rows.length,
    /** Which table this is: the two arms, or the whole field. A reader should not have to count rows to find out. */
    toolsScope: field ? 'field' : 'arms',
    judgedPairs: pairsJudged,
    judgeUnanswered: unanswered,
    judgePrompt: 'step3_judge_comments',
    judgeCached: CACHE.size,
    /**
     * **The metric this table is computed under, named**, because the previous version of this file computed a different
     * one from the same verdicts. `maximum-matching` credits the largest set of distinct goldens a set of comments
     * covers, which is what the metric asks and what the AACR lane has always used; `greedy` credited whatever a
     * first-match walk happened to claim, which moves when the candidates are reordered. **Both are in every row**, so
     * the correction can be read rather than believed.
     */
    matchProtocol: 'maximum-matching',
    // **Whether the matrix beside this table is a pool record**, so a reader knows the published counts are the emitted
    // subset while re-cuts may use every judged candidate.
    preCap: PRECAP ? { source: 'precap.json', publishedPoint: 'emitted subset' } : null,
    matrix: {
      path: PRECAP ? 'benchmarks/martian-pool-matrix.json' : 'benchmarks/martian-judge-matrix.json',
      version: MATRIX_VERSION,
      pairs: pairsJudged,
      rankedArms: Object.values(matrix.prs).filter((pr) =>
        Object.values(pr.tools ?? {}).some((arm) => arm.ranked === true),
      ).length,
    },
    rows,
    skipped: null,
  });
  console.log(
    `FIELD-COMPARISON scored ${rows.length} tools over ${urls.length} PRs · tools with candidates ${toolsWithCandidates.size} · ` +
      `candidate-golden pairs judged ${pairsJudged} · judge unanswered ${unanswered}`,
  );
  // **A run where no tool had a candidate is a failure rather than a table**, because **it cannot distinguish "the
  // field is silent" from "this job did not find the field's statements"** - and the first run proved which of those
  // it actually was.
  if (toolsWithCandidates.size === 0) {
    console.error(
      'FIELD-COMPARISON failed: no tool had a candidate, so every row would be zero for a reason that is not about the tools',
    );
    process.exit(1);
  }
  // **The matrix is written after the rows**, because a matrix on disk with no table is a record that exists and cannot
  // be interpreted; the reverse - a table whose verdicts were not kept - is what the previous version shipped.
  if (PRECAP) writeJson(POOL_MATRIX_OUT, matrix);
  else writeJson(join('benchmarks', 'martian-judge-matrix.json'), matrix);
  console.log(
    `FIELD-COMPARISON wrote ${Object.keys(matrix.prs).length} pull requests to ${
      PRECAP ? POOL_MATRIX_OUT : MATRIX_OUT
    }${PRECAP ? ` and ${POOL_TABLE_OUT}` : ''}`,
  );
  for (const row of rows.slice(0, 8)) {
    console.log(
      `  ${row.isOurs ? '*' : ' '} ${row.tool.padEnd(18)} P ${row.precision} R ${row.recall} f05 ${row.f05} F1 ${row.f1} f2 ${row.f2} (rank ${row.ranks.f1})`,
    );
  }
}

function writeJson(path, payload) {
  mkdirSync(join(process.cwd(), 'benchmarks'), { recursive: true });
  writeFileSync(resolve(process.cwd(), path), JSON.stringify(payload, null, 2) + '\n');
}

function write(payload) {
  // **What was paid for travels with what was found**, so the next dispatch buys only the pairs this one did not decide.
  if (CACHE_PATH !== '' && CACHE.size > 0)
    writeFileSync(CACHE_PATH, `${JSON.stringify(Object.fromEntries(CACHE))}\n`);
  if (PRECAP) writeJson(POOL_TABLE_OUT, payload);
  else writeJson(join('benchmarks', 'field-comparison.json'), payload);
}

// **Only when this file is the program**, so a test can import the prompt and the tool set without a judge credential, a
// corpus, and a fifty-PR run.
if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch((error) => {
    console.error('FIELD-COMPARISON failed:', error && error.message);
    process.exit(1);
  });
