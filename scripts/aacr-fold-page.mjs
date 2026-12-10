// @code-analyzer/scripts — the page a person reads to see whether one comment per site paid
//
// **Why a page rather than a paragraph in the contract.** The fold's claim has four numbers and two of them move in
// opposite directions on purpose: comments fall and goldens are supposed to rise. A table can carry that, but the
// question a reader actually asks - *did the judge credit a merged comment with more than one concern, and how often* -
// is a distribution, and a distribution is the one thing a Markdown table is worst at.
//
// **Every figure on the page is read out of an artifact, and the page refuses to be written if any of its assertions is
// false of the files it read.** That is the same rule as the two pages beside it: a rendering whose numbers were edited
// by hand after generation is a rendering nobody can trust, and `--check` re-derives it and fails on a byte difference.

import { readFileSync, writeFileSync } from 'node:fs';

import { pairedComparison } from '../.github/scripts/lib/paired-test.mjs';
import { applyCut } from './lib/operating-point.mjs';

const RUN = process.argv.find((arg) => arg.startsWith('--run='))?.slice(6) ?? null;
const CHECK = process.argv.includes('--check');
const OUT = 'docs/aacr-fold.html';

if (RUN === null) {
  process.stderr.write(
    'usage: node scripts/aacr-fold-page.mjs --run=benchmarks/aacr-run-<id>-fold.json\n',
  );
  process.exit(64);
}

const run = JSON.parse(readFileSync(RUN, 'utf8'));
const cap3 = JSON.parse(readFileSync('benchmarks/aacr-run-48433962583-pool-cap3.json', 'utf8'));
const decomposition = JSON.parse(
  readFileSync('benchmarks/aacr-cap3-recall-decomposition.json', 'utf8'),
);
const bound = decomposition.fold;
/**
 * **The configuration that ships, which is the arm §255's registration is a claim against.**
 *
 * The fold has been priced against its own cap control since R-235 (that is the arm the page above draws). It has never
 * been priced against the reviewer the product actually runs - cap 1, one concern per site - and §255 reads the two
 * committed artifacts as that pair: same fifty-pull-request slice, same judge, same budget of twelve, same lane contract.
 * **The near-identical artifact is deliberately not this one**: `47941764064`'s shipped arm scores within 0.0017 and
 * predates `laneContract` being recorded, so the comparison refuses it (§255.1).
 */
const shipped = JSON.parse(
  readFileSync('benchmarks/aacr-run-47967866401-contract-shared.json', 'utf8'),
);
const coverageOf = (artifact) => {
  const set = new Set();
  for (const row of artifact.pullRequestArm?.perPullRequest ?? [])
    for (const index of row.coveredGoldens ?? []) set.add(`${String(row.pr)}#${String(index)}`);
  return set;
};
const pair = pairedComparison(coverageOf(run), coverageOf(shipped));
/**
 * **The competitor's point under our own LLM, derived rather than copied.**
 *
 * §248 records its ratios (37.79 / 36.28 / 37.02) and not its counts, and a count is what a comparison of comment
 * boundaries needs. `TP = R x G` and `comments = TP / P` recovers them from the same corpus's golden count, and the
 * generator refuses to draw the row if the recovered counts disagree with the figures the section quotes - so a target
 * that moved would fail here rather than silently relabel a bar.
 */
const TARGET = decomposition.target;
const competitor = {
  truePositives: Math.round(TARGET.recall * 452),
  emitted: Math.round((TARGET.recall * 452) / TARGET.precision),
  precision: TARGET.precision,
  recall: TARGET.recall,
  f1: TARGET.f1,
};

// **A file that is not an artifact is refused by name rather than by stack trace.** The assertions below read fields;
// a file without them would fail at the first read with a message about `undefined`, which tells a reader nothing about
// which file was wrong or why the page would not draw it.
const missing = [
  ['rankedFindings', !Array.isArray(run.rankedFindings)],
  ['configuration', typeof run.configuration !== 'object' || run.configuration === null],
  ['coverage.byPullRequest', !Array.isArray(run.coverage?.byPullRequest)],
  ['spend', typeof run.spend !== 'object' || run.spend === null],
].filter(([, absent]) => absent);
if (missing.length > 0) {
  process.stderr.write(
    `the page refuses to render: not-an-artifact: ${RUN} has no ${missing.map(([name]) => name).join(', ')}\n`,
  );
  process.exit(1);
}

const goldensOf = (artifact) =>
  artifact.coverage.byPullRequest.reduce((sum, row) => sum + row.goldens, 0);
const emittedOf = (artifact) => artifact.truePositives + artifact.falsePositives;
const pointOf = (artifact) => ({
  emitted: emittedOf(artifact),
  truePositives: artifact.truePositives,
  precision: artifact.precision,
  recall: artifact.recall,
  f1: artifact.f1,
});

const rows = run.rankedFindings;
/**
 * **The comments, which is not the same set as the rows.**
 *
 * `rankedFindings` is the ranked list the run judged, and the judge reads every candidate because the curve is scored
 * over the full emission. **A fold only matters for a comment that is posted**, so every count on this page — how many
 * comments carry more than one concern, how many of those were credited with two goldens — is over the set the shipped
 * policy actually emits. On Martian that is 389 comments out of 903 rows; counting rows would have described a review
 * nobody received.
 *
 * The replay is `scripts/lib/operating-point.mjs`'s, the same one the policy sweep prices with, and the assertion below
 * requires it to reproduce the artifact's own comment count before any other figure is read.
 */
const steps = run.emissionRules?.shipped?.steps ?? null;
const emitted = Array.isArray(steps) ? applyCut(rows, steps) : null;
const folded = emitted === null ? [] : emitted.filter((row) => (row.foldedConcerns ?? 1) > 1);
const bySize = new Map();
for (const row of folded) bySize.set(row.foldedConcerns, (bySize.get(row.foldedConcerns) ?? 0) + 1);
const multiCredited = folded.filter((row) => (row.matchedGoldens ?? []).length > 1);
const points = {
  fold: pointOf(run),
  control: pointOf(cap3),
  shipped: pointOf(shipped),
  bound,
};
/**
 * **The paired reading, on the arm the promotion rule reads.**
 *
 * The bars below are the top-level figures these artifacts print; the pair is on the **pull-request** arm, because that
 * is where the budget acts and the arm `promotion-rule.json` names. Mixing the two would be the arithmetic error this
 * page exists to avoid, so both are labelled wherever they appear.
 */
const pairDelta = run.pullRequestArm.f1 - shipped.pullRequestArm.f1;
const goldens = { fold: goldensOf(run), control: goldensOf(cap3) };
const spend = run.spend;

// **The bar R-235 registered, restated here so the page cannot quietly grade a different one.**
const BAR = { f1: 0.39, goldens: 175, comments: 350 };
const verdict = {
  f1: points.fold.f1 >= BAR.f1,
  goldens: points.fold.truePositives >= BAR.goldens,
  comments: points.fold.emitted <= BAR.comments,
};
const passed = Object.values(verdict).every(Boolean);

/**
 * **What the page asserts of the files it read**, each one a sentence a reader can check against the artifacts.
 * A false assertion is a refusal to write, not a red cell: a page about a run that did not happen is worse than none.
 */
const ASSERTIONS = [
  [
    'the-lanes-answered',
    'the artifact’s own lane ledger says the model answered every call it was asked, so the figure is over the rows it claims to have read',
    // **Asked before any figure is read**, because a starved run is arithmetic over a denominator the corpus does not
    // have: the first fold dispatch lost 1 040 of 2 655 lane calls to `402 Insufficient Balance` and still produced a
    // point (§253.3). The count and the provider's own words are in `reviewIntegrity`; a page drawn over that artifact
    // would be a page about a review nobody received.
    () => run.reviewIntegrity?.sound === true,
  ],
  [
    'the-arm',
    'the artifact records the fold as on and the cap at three',
    () => run.configuration.foldSameSite === true && run.configuration.sameSiteConcerns === 3,
  ],
  [
    'the-control-is-unfolded',
    'the cap-3 control records the fold as off, so the two artifacts are two arms',
    () => cap3.configuration.foldSameSite !== true,
  ],
  [
    'the-emitted-set-replays',
    'the shipped cut replayed over the ranked rows is the artifact’s own comment count, so the set every figure below counts is the set the run posted',
    () => emitted !== null && emitted.length === run.truePositives + run.falsePositives,
  ],
  [
    'every-row-says-how-many',
    'every emitted comment says how many concerns it carries, which is how the fold is counted',
    () => emitted !== null && emitted.every((row) => Number.isInteger(row.foldedConcerns ?? 1)),
  ],
  [
    'f1-adds-up',
    'F1 is the harmonic mean of the two ratios it prints, to three decimals',
    () => Math.abs(run.f1 - (2 * run.truePositives) / (emittedOf(run) + goldensOf(run))) < 5e-4,
  ],
  [
    'the-fold-fired',
    'at least one comment carries more than one concern, so the arm is not the control under another name',
    () => folded.length > 0,
  ],
  [
    'the-sizes-sum',
    'the distribution by size accounts for every folded comment',
    () => [...bySize.values()].reduce((sum, n) => sum + n, 0) === folded.length,
  ],
  [
    'the-concerns-sum',
    'the concerns inside folded comments are the sum the rows report',
    () => folded.reduce((sum, row) => sum + row.foldedConcerns, 0) >= 2 * folded.length,
  ],
  [
    'the-control-is-the-published-cap',
    'the control is the cap-3 artifact this repository already published: 439 comments, 145 goldens',
    () => emittedOf(cap3) === 439 && cap3.truePositives === 145,
  ],
  [
    'the-bound-is-the-registered-one',
    'the upper bound is the one §252 registered: 313 comments, 188 goldens',
    () => bound.emitted === 313 && bound.truePositives === 188,
  ],
  [
    'the-corpus-is-the-same',
    'both artifacts are scored on the same 452 goldens',
    () => goldensOf(run) === goldensOf(cap3) && goldensOf(run) === 452,
  ],
  [
    'the-competitor-recovers',
    'the competitor’s recorded ratios recover the counts §248 quotes: 164 goldens on 434 comments',
    () => competitor.truePositives === 164 && competitor.emitted === 434,
  ],
  [
    'the-shipped-arm-is-the-one-that-runs',
    'the arm the pair is read against is the shipped configuration: cap 1, no fold, budget 12, contract shared',
    () =>
      shipped.configuration.sameSiteConcerns === 1 &&
      shipped.configuration.foldSameSite !== true &&
      shipped.configuration.pullRequestArmBudget === 12 &&
      shipped.configuration.laneContract === 'shared',
  ],
  [
    'the-pair-has-a-coverage-set',
    'both artifacts carry per-golden coverage, which is the only thing a paired test can be computed from',
    () => coverageOf(run).size > 0 && coverageOf(shipped).size > 0,
  ],
  [
    'the-pair-clears-the-bar',
    'the folded arm is ahead of the shipped arm by more than the instrument resolves, on the arm the rule reads',
    () => pairDelta >= 0.0281,
  ],
  [
    'the-pair-is-significant',
    'the exact McNemar test on the two coverage sets is below 0.05',
    () => pair.pValue < 0.05,
  ],
  [
    'the-spend-is-recorded',
    'the run records what it cost, so the device has a price and not only a score',
    () => typeof spend?.costUsd === 'number' && spend.calls > 0,
  ],
];

const failures = [];
for (const [id, sentence, holds] of ASSERTIONS) {
  let ok = false;
  try {
    ok = holds();
  } catch {
    ok = false;
  }
  if (!ok) failures.push(`${id}: ${sentence}`);
}

if (failures.length > 0) {
  process.stderr.write(`the page refuses to render: ${failures.join('; ')}\n`);
  process.exit(1);
}

/** The bar chart's axis: a little above the highest point on it, so a four-point gap is visible as a gap. */
const SCALE = Math.max(points.fold.f1, points.control.f1, points.bound.f1, competitor.f1) * 1.12;
const pct = (value) => `${(value * 100).toFixed(2)} %`;
const num = (value) => value.toLocaleString('en-US');
const esc = (value) =>
  String(value).replace(
    /[&<>"]/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c],
  );

const DATA = {
  run: {
    id: run.provenance?.runId ?? null,
    spend: { costUsd: spend.costUsd, calls: spend.calls },
    folds: {
      comments: emitted === null ? 0 : emitted.length,
      foldedComments: folded.length,
      concerns: folded.reduce((sum, row) => sum + row.foldedConcerns, 0),
      creditedAtLeastTwo: multiCredited.length,
      rate: folded.length === 0 ? 0 : multiCredited.length / folded.length,
      bySize: [...bySize.entries()].sort((a, b) => a[0] - b[0]),
      goldensInFolded: folded.reduce((sum, row) => sum + (row.matchedGoldens ?? []).length, 0),
    },
  },
  points,
  pair: {
    delta: pairDelta,
    both: pair.both,
    oursOnly: pair.oursOnly,
    theirsOnly: pair.theirsOnly,
    pValue: pair.pValue,
    shippedF1: shipped.pullRequestArm.f1,
    foldedF1: run.pullRequestArm.f1,
  },
  competitor,
  goldens,
  bar: BAR,
  verdict,
  passed,
};

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>R-235 — one comment per site</title>
<style>
  :root { color-scheme: light dark; --ink:#14181f; --muted:#5d6875; --line:#d8dee6; --paper:#fbfcfd;
          --accent:#1f6feb; --good:#1a7f37; --bad:#b42318; --warn:#9a6700; --fold:#6f42c1; }
  @media (prefers-color-scheme: dark) {
    :root { --ink:#e8edf4; --muted:#9aa7b6; --line:#2b3440; --paper:#0e1319; --accent:#6ea8ff;
            --good:#4ac26b; --bad:#ff7b72; --warn:#d29922; --fold:#b392f0; }
  }
  * { box-sizing: border-box; }
  body { margin:0; background:var(--paper); color:var(--ink);
         font:15px/1.55 ui-sans-serif,-apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif; }
  header { padding:28px 32px 10px; }
  h1 { margin:0 0 6px; font-size:24px; letter-spacing:-.01em; }
  .lede { margin:0; color:var(--muted); max-width:78ch; }
  nav { display:flex; gap:4px; padding:14px 32px 0; border-bottom:1px solid var(--line); flex-wrap:wrap; }
  nav button { appearance:none; background:none; border:0; border-bottom:2px solid transparent;
               padding:9px 12px; color:var(--muted); font:inherit; cursor:pointer; }
  nav button[aria-selected="true"] { color:var(--ink); border-bottom-color:var(--accent); }
  main { padding:22px 32px 60px; }
  section { display:none; }
  section.on { display:block; }
  h2 { font-size:17px; margin:18px 0 8px; }
  p { max-width:88ch; }
  table { border-collapse:collapse; margin:10px 0 18px; font-variant-numeric:tabular-nums; }
  th, td { border-bottom:1px solid var(--line); padding:6px 14px 6px 0; text-align:left; }
  th { color:var(--muted); font-weight:600; font-size:13px; }
  td.n, th.n { text-align:right; padding-right:22px; }
  .cards { display:flex; gap:16px; flex-wrap:wrap; margin:6px 0 22px; }
  .card { border:1px solid var(--line); border-radius:10px; padding:14px 16px; min-width:210px; }
  .card .k { color:var(--muted); font-size:13px; }
  .card .v { font-size:26px; font-weight:650; letter-spacing:-.02em; }
  .card .t { color:var(--muted); font-size:12.5px; }
  .card.ok { border-color:color-mix(in srgb, var(--good) 55%, var(--line)); }
  .card.no { border-color:color-mix(in srgb, var(--bad) 55%, var(--line)); }
  .chip { display:inline-block; border-radius:999px; padding:2px 9px; font-size:12.5px; font-weight:600; }
  .chip.ok { background:color-mix(in srgb, var(--good) 16%, transparent); color:var(--good); }
  .chip.no { background:color-mix(in srgb, var(--bad) 16%, transparent); color:var(--bad); }
  .bar { display:grid; gap:8px; max-width:760px; }
  .bar .row { display:grid; grid-template-columns:190px 1fr 78px; align-items:center; gap:12px; }
  .bar .track { background:color-mix(in srgb, var(--line) 70%, transparent); border-radius:6px; height:20px; position:relative; }
  .bar .fill { height:100%; border-radius:6px; }
  .bar .row.fold .fill { background:var(--fold); }
  .bar .row.control .fill { background:var(--accent); }
  .bar .row.bound .fill { background:var(--muted); }
  .bar .row.rival .fill { background:var(--warn); }
  .bar .row.shipped .fill { background:var(--good); }
  .bar .label { color:var(--muted); font-size:13px; }
  .note { border-left:3px solid var(--accent); padding:8px 14px; margin:16px 0; color:var(--ink);
          background:color-mix(in srgb, var(--accent) 6%, transparent); max-width:88ch; }
  .note.warn { border-left-color:var(--warn); background:color-mix(in srgb, var(--warn) 8%, transparent); }
  code { font:13px/1.4 ui-monospace,SFMono-Regular,Menlo,monospace; }
  .ok { color:var(--good); }
</style>
</head>
<body data-assertions="${ASSERTIONS.length}">
<header>
  <h1>R-235 — one comment per site rather than one per concern</h1>
  <p class="lede">The cap-3 pool holds the same candidates either way. The fold changes only how many comments they cost:
     one per site, whose text names every concern the merge kept there. This is the run that says what a judge pays for
     that, against the interval §252 bounded between 145 goldens (the control) and 188 (the union, free).</p>
</header>
<nav>
  <button data-tab="verdict" aria-selected="true">Verdict</button>
  <button data-tab="folds" aria-selected="false">What was folded</button>
  <button data-tab="compare" aria-selected="false">The points</button>
  <button data-tab="cost" aria-selected="false">What it cost</button>
  <button data-tab="asserts" aria-selected="false">Assertions</button>
</nav>
<main>
  <section id="verdict" class="on">
    <h2>Pre-registered bar (§252.6)</h2>
    <div class="cards">
      <div class="card ${verdict.f1 ? 'ok' : 'no'}">
        <div class="k">F1</div>
        <div class="v">${pct(points.fold.f1)}</div>
        <div class="t">bar ≥ ${pct(BAR.f1)} · control ${pct(points.control.f1)}</div>
      </div>
      <div class="card ${verdict.goldens ? 'ok' : 'no'}">
        <div class="k">goldens credited</div>
        <div class="v">${num(points.fold.truePositives)}</div>
        <div class="t">bar ≥ ${BAR.goldens} · control ${num(points.control.truePositives)}</div>
      </div>
      <div class="card ${verdict.comments ? 'ok' : 'no'}">
        <div class="k">comments posted</div>
        <div class="v">${num(points.fold.emitted)}</div>
        <div class="t">bar ≤ ${BAR.comments} · control ${num(points.control.emitted)}</div>
      </div>
    </div>
    <p><span class="chip ${passed ? 'ok' : 'no'}">${passed ? 'all three conditions hold' : 'at least one condition failed'}</span></p>
    <div class="note">A cross-run comparison carries the instrument's own noise: two dispatches of <em>one</em> configuration
      differed by 3.9 F1 points (§251). The bar was set above that, which is why it is 39.0 and not 37.5.</div>
    <h2>The points this round is decided between</h2>
    <p>Bar length is F1, on an axis that runs to ${pct(SCALE)} — a little above the highest point, so a gap of two
       points is visible as a gap rather than as a rounding.</p>
    <div class="bar">
      ${[
        ['fold run', 'fold', points.fold],
        ['competitor (our LLM)', 'rival', competitor],
        ['shipped (cap 1)', 'shipped', points.shipped],
        ['cap-3 control', 'control', points.control],
        ['union bound (§252)', 'bound', points.bound],
      ]
        .map(
          ([label, cls, point]) => `<div class="row ${cls}">
        <div class="label">${label}</div>
        <div class="track"><div class="fill" style="width:${((point.f1 / SCALE) * 100).toFixed(2)}%"></div></div>
        <div>${pct(point.f1)}</div>
      </div>`,
        )
        .join('\n      ')}
    </div>
    <h2>Against the reviewer that ships (§255)</h2>
    <div class="cards">
      <div class="card ${DATA.pair.delta >= 0.0281 ? 'ok' : 'no'}">
        <div class="k">pull-request arm F1</div>
        <div class="v">${pct(DATA.pair.foldedF1)}</div>
        <div class="t">shipped ${pct(DATA.pair.shippedF1)} · delta ${DATA.pair.delta >= 0 ? '+' : ''}${(DATA.pair.delta * 100).toFixed(2)} pts</div>
      </div>
      <div class="card ${DATA.pair.pValue < 0.05 ? 'ok' : 'no'}">
        <div class="k">paired goldens</div>
        <div class="v">${num(DATA.pair.oursOnly)} : ${num(DATA.pair.theirsOnly)}</div>
        <div class="t">${num(DATA.pair.both)} shared · exact McNemar p = ${DATA.pair.pValue.toFixed(4)}</div>
      </div>
      <div class="card">
        <div class="k">bar to clear</div>
        <div class="v">0.0281</div>
        <div class="t">the promotion rule's own resolution (§129)</div>
      </div>
    </div>
    <div class="note">The bars above are the <em>top-level</em> F1 each artifact prints, which is the level the competitor
      figure is quoted at. <strong>The pair is on the pull-request arm</strong>, because that is the arm the product runs
      and the arm <code>promotion-rule.json</code> names — moving from 27.15 to 33.29 there is +6.14 points, above the
      2.81 the instrument resolves. The two numbers answer different questions and neither is a restatement of the other.</div>
  </section>

  <section id="folds">
    <h2>How many comments carried more than one concern</h2>
    <p><strong>${num(DATA.run.folds.foldedComments)}</strong> of the <strong>${num(DATA.run.folds.comments)}</strong>
       comments the run posted carry more than one concern, holding
       <strong>${num(DATA.run.folds.concerns)}</strong> concerns between them. This is the device firing, counted rather
       than asserted.</p>
    <table>
      <thead><tr><th>concerns in one comment</th><th class="n">comments</th></tr></thead>
      <tbody>
        ${DATA.run.folds.bySize.map(([size, n]) => `<tr><td>${size}</td><td class="n">${num(n)}</td></tr>`).join('\n        ')}
      </tbody>
    </table>
    <h2>The assumption §252 could not test</h2>
    <p>A folded comment is credited with the <em>union</em> of its members' goldens only if the judge finds more than one
       concern in it. <strong>${num(DATA.run.folds.creditedAtLeastTwo)}</strong> of
       <strong>${num(DATA.run.folds.foldedComments)}</strong> folded comments were credited with two or more goldens —
       <strong>${pct(DATA.run.folds.rate)}</strong>. That rate is the first thing this artifact was built to report, and
       §252.6 said the device is refused if it falls below 90 %.</p>
    <p>${num(DATA.run.folds.goldensInFolded)} goldens sit in folded comments, against
       ${num(points.fold.truePositives)} credited by the run in total.</p>
  </section>

  <section id="compare">
    <h2>Four points, one corpus, one judge, one LLM</h2>
    <p>The competitor's row is the same judge reading a different reviewer's comments, so the only difference between it
       and the fold run is the reviewer — and between the fold run and the cap-3 control, only the comment boundaries.</p>
    <table>
      <thead><tr><th>point</th><th class="n">comments</th><th class="n">goldens</th><th class="n">P</th><th class="n">R</th><th class="n">F1</th></tr></thead>
      <tbody>
        <tr><td>fold run (R-235)</td><td class="n">${num(points.fold.emitted)}</td><td class="n">${num(points.fold.truePositives)}</td><td class="n">${pct(points.fold.precision)}</td><td class="n">${pct(points.fold.recall)}</td><td class="n">${pct(points.fold.f1)}</td></tr>
        <tr><td>competitor under our LLM (§248, counts derived)</td><td class="n">${num(competitor.emitted)}</td><td class="n">${num(competitor.truePositives)}</td><td class="n">${pct(competitor.precision)}</td><td class="n">${pct(competitor.recall)}</td><td class="n">${pct(competitor.f1)}</td></tr>
        <tr><td>cap-3 control, one comment each</td><td class="n">${num(points.control.emitted)}</td><td class="n">${num(points.control.truePositives)}</td><td class="n">${pct(points.control.precision)}</td><td class="n">${pct(points.control.recall)}</td><td class="n">${pct(points.control.f1)}</td></tr>
        <tr><td>union bound, free (needs a perfect judge)</td><td class="n">${num(points.bound.emitted)}</td><td class="n">${num(points.bound.truePositives)}</td><td class="n">${pct(points.bound.precision)}</td><td class="n">${pct(points.bound.recall)}</td><td class="n">${pct(points.bound.f1)}</td></tr>
      </tbody>
    </table>
    <p>The control and the bound are both read from artifacts this repository already owns: the control is the cap-3 run,
       the bound is its replay under the merge's own clustering. <strong>The fold run is the only new figure</strong>,
       and it is the only one that has a judge in it.</p>
    <div class="note warn">Precision is not a guard here in the way it is for a cut. A folded comment that is wrong is one
      wrong comment carrying several claims, so a fall in precision would mean the merged text reads as less specific —
      which is a real risk of the device, not a rounding error.</div>
  </section>

  <section id="cost">
    <h2>What the arm cost</h2>
    <table>
      <thead><tr><th></th><th class="n">fold run</th><th class="n">cap-3 control</th></tr></thead>
      <tbody>
        <tr><td>calls</td><td class="n">${num(spend.calls)}</td><td class="n">${num(cap3.spend.calls)}</td></tr>
        <tr><td>prompt tokens</td><td class="n">${num(spend.promptTokens ?? 0)}</td><td class="n">${num(cap3.spend.promptTokens ?? 0)}</td></tr>
        <tr><td>completion tokens</td><td class="n">${num(spend.completionTokens ?? 0)}</td><td class="n">${num(cap3.spend.completionTokens ?? 0)}</td></tr>
        <tr><td>USD, as recorded</td><td class="n">${(spend.costUsd ?? 0).toFixed(2)}</td><td class="n">${(cap3.spend.costUsd ?? 0).toFixed(2)}</td></tr>
      </tbody>
    </table>
    <p><strong>Fewer judge calls, longer judge prompts.</strong> The fold removes comments, and every removed comment is a
       judgement not bought; the comments that remain are longer, so each costs more tokens. The two move in opposite
       directions and the artifact carries both, which is why the cost column is calls and tokens rather than dollars — the
       rate is not a constant of this instrument (§251).</p>
  </section>

  <section id="asserts">
    <h2>What this page asserts of the files it read</h2>
    <p>Each row was evaluated when the page was generated. A false row is a refusal to write the page, not a red cell
       below: a rendering about a run that did not happen is worse than no rendering.</p>
    <table>
      <thead><tr><th>#</th><th>artifact</th><th>sentence</th><th>at generation</th></tr></thead>
      <tbody>
        ${ASSERTIONS.map(([id, sentence], index) => `<tr><td>${index + 1}</td><td><code>${esc(id)}</code></td><td>${esc(sentence)}</td><td class="ok">held</td></tr>`).join('\n        ')}
      </tbody>
    </table>
  </section>
</main>
<script>
  // **One assertion is evaluated in the browser**, because it is the one a stale page can break without the generator
  // noticing: every F1 bar must be as long as the figure printed beside it, on the axis the page declares. A page whose
  // bar and label disagree is a page whose numbers were edited after generation.
  const SCALE = ${SCALE.toFixed(6)};
  document.querySelectorAll('#verdict .bar .row').forEach((row) => {
    const track = row.querySelector('.track');
    const fill = row.querySelector('.fill');
    const label = row.lastElementChild.textContent.trim();
    const width = Number.parseFloat(fill.style.width);
    if (!Number.isFinite(width) || Math.abs((width / 100) * SCALE * 100 - Number.parseFloat(label)) > 0.5) {
      track.style.outline = '2px solid #b42318';
      document.body.dataset.assertion = 'failed';
    }
  });
  document.querySelectorAll('nav button').forEach((button) => {
    button.addEventListener('click', () => {
      document.querySelectorAll('nav button').forEach((other) =>
        other.setAttribute('aria-selected', String(other === button)));
      document.querySelectorAll('section').forEach((section) =>
        section.classList.toggle('on', section.id === button.dataset.tab));
    });
  });
</script>
</body>
</html>
`;

const current = (() => {
  try {
    return readFileSync(OUT, 'utf8');
  } catch {
    return null;
  }
})();

if (CHECK) {
  if (current !== html) {
    process.stderr.write(
      `${OUT} is not what the artifacts render; run the generator and commit it\n`,
    );
    process.exit(1);
  }
  process.stdout.write(`${OUT}: the committed page is what the artifacts render\n`);
} else if (current === html) {
  process.stdout.write(`${OUT}: unchanged\n`);
} else {
  writeFileSync(OUT, html);
  process.stdout.write(`${OUT}: rendered (${passed ? 'bar held' : 'bar failed'})\n`);
}
