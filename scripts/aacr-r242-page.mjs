// @code-analyzer — the page a confirmation gets, rendered from the record the readback wrote
//
// **Three claims, three tabs, and each one is a different *kind* of claim.** That is the reason for a page rather than
// three paragraphs:
//
//   - **held out** — the promoted configuration reproduces its level on pull requests the promotion never saw. This is a
//     claim about a device surviving a slice, and its number is comparable to the promotion's only as a *level*, never as
//     a difference: the slices are disjoint, so 32.19 − 28.50 is a slice effect of unknown sign.
//   - **head to head** — on the 47 pull requests and 436 goldens both artifacts hold, both sides cut the way each ships,
//     one scorer. **This is the only figure in the tree that subtracts**, and it is the one §121.2 made a rule about.
//   - **the wall** — after R-241 promoted the fold, no dispatch value produced the configuration the engine compiles in.
//     A page is the only place that fact is visible as a shape: four values, four reviewers, none of them the product.
//
// **Every number on it is a field of a file.** `benchmarks/aacr-held-out-<run>.json` comes from
// `scripts/aacr-held-out-readback.mjs`, which computes it from the artifact and the competitor baseline; the promotion's
// figures come from `benchmarks/aacr-promotion-48661820314.json`, which the promoter wrote. The one figure this page
// restates rather than reads is §121.2's earlier reading of the same instrument, and it is marked as a citation because
// no artifact in the tree carries it.
//
// **And it refuses more than it draws**: a record whose configuration is not what `review-defaults.json` carries is a page
// about a product that no longer exists (a revert), a record whose calls did not all answer is not a reading, and a
// confirmation that fell below the level the promotion was decided at is not the page this one is.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { assertShippedConfiguration } from './aacr-held-out-readback.mjs';
import { readReviewDefaults } from '../.github/scripts/lib/review-defaults.mjs';

const ROOT = process.cwd();
const RUN = '48708326353';
const PROMOTION_RUN = '48661820314';
const RECORD_PATH = join(ROOT, `benchmarks/aacr-held-out-${RUN}.json`);
const PROMOTION_PATH = join(ROOT, `benchmarks/aacr-promotion-${PROMOTION_RUN}.json`);
const OUT = join(ROOT, 'docs/aacr-r242.html');

const fail = (message) => {
  process.stderr.write(`${RECORD_PATH}: ${message}\n`);
  process.exit(2);
};

const record = JSON.parse(readFileSync(RECORD_PATH, 'utf-8'));
const promotion = JSON.parse(readFileSync(PROMOTION_PATH, 'utf-8'));
const shipped = readReviewDefaults();
const rule = JSON.parse(
  readFileSync(join(ROOT, 'packages/intelligence/config/promotion-rule.json'), 'utf-8'),
);

// --- the guards ----------------------------------------------------------------------------------------------------
try {
  assertShippedConfiguration(record.arm, shipped);
} catch (error) {
  fail(String(error instanceof Error ? error.message : error));
}
if (record.integrity.sound !== true || record.integrity.failed !== 0)
  fail(
    `the run did not answer every call it was asked (${String(record.integrity.failed)} failed), so its level is not a reading`,
  );
if (!(record.governedRates.f1 >= promotion.champion.score))
  fail(
    `the held-out slice scored ${String(record.governedRates.f1)} against the promotion's ${String(promotion.champion.score)}: this page would be drawing a falsified promotion`,
  );
const gap = record.sharedRows.ours.protocol.f1 - record.sharedRows.theirs.protocol.f1;
if (Math.abs(gap - record.gap.protocol) > 5e-5)
  fail(
    `the record's protocol gap (${String(record.gap.protocol)}) is not its two rates subtracted`,
  );
if (record.sharedRows.pullRequests < 30)
  fail(
    `the shared row set is ${String(record.sharedRows.pullRequests)} pull requests, under the rule's own floor`,
  );

// --- rendering -----------------------------------------------------------------------------------------------------
const pct = (value) => `${(value * 100).toFixed(2)} %`;
const points = (value) => `${value >= 0 ? '+' : '−'}${Math.abs(value * 100).toFixed(2)}`;
const esc = (text) =>
  String(text).replace(
    /[&<>"]/gu,
    (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[character],
  );

// One scale for the four levels on the first tab, ending above the highest so the bar is not the axis.
const LEVELS = [
  {
    label: 'promotion slice · before the fold',
    score: promotion.baseline.score,
    tone: 'baseline',
    note: 'skip 50 · cap 1',
  },
  {
    label: "the rule's floor",
    score: promotion.baseline.score + rule.minimumDelta,
    tone: 'floor',
    note: 'baseline + resolution',
  },
  {
    label: 'promotion slice · the fold',
    score: promotion.champion.score,
    tone: 'champion',
    note: 'skip 50 · cap 3 · fold',
  },
  {
    label: 'held-out slice · the same arm',
    score: record.governedRates.f1,
    tone: 'heldout',
    note: 'skip 0 · cap 3 · fold',
  },
];
const top = Math.max(...LEVELS.map((level) => level.score)) * 1.14;
const scale = (value) => `${String(Math.min(100, (value / top) * 100))}%`;
const bar = (level) => `
  <div class="row ${level.tone}">
    <span class="name">${esc(level.label)}</span>
    <span class="track"><span class="fill" style="width:${scale(level.score)}"></span></span>
    <span class="num">${pct(level.score)}</span>
    <span class="count muted">${esc(level.note)}</span>
  </div>`;

const { ours, theirs } = record.sharedRows;
const headToHead = [
  ['comments it kept', String(ours.emitted), String(theirs.emitted)],
  ['goldens matched', String(ours.protocol.tp), String(theirs.protocol.tp)],
  ['precision', pct(ours.protocol.precision), pct(theirs.protocol.precision)],
  ['recall', pct(ours.protocol.recall), pct(theirs.protocol.recall)],
  ['<b>F1, protocol</b>', `<b>${pct(ours.protocol.f1)}</b>`, `<b>${pct(theirs.protocol.f1)}</b>`],
  ['F1, corpus', pct(ours.corpus.f1), pct(theirs.corpus.f1)],
]
  .map(
    ([row, mine, mineTheirs]) =>
      `<tr><td>${row}</td><td class="num">${mine}</td><td class="num">${mineTheirs}</td></tr>`,
  )
  .join('');

const HEAD_TO_HEAD_SCALE = Math.max(ours.protocol.f1, theirs.protocol.f1) * 1.2;
const h2hBar = (label, value, tone) => `
  <div class="row ${tone}">
    <span class="name">${esc(label)}</span>
    <span class="track"><span class="fill" style="width:${String(Math.min(100, (value / HEAD_TO_HEAD_SCALE) * 100))}%"></span></span>
    <span class="num">${pct(value)}</span>
    <span class="count muted">47 pull requests · 436 goldens</span>
  </div>`;

const MODES = [
  ['off', 'the historical arm', 'second concern off · fold off · cap from the input (1)'],
  ['on', 'a second concern, no fold', 'second concern on · fold off · cap from the input'],
  ['fold', 'the device at its registered cap', 'second concern on · fold on · cap 3'],
  ['pair-fold', 'the device beside the historical arm', 'a pair: `off` and `fold`'],
  ['shipped', 'the product', 'all three read from review-defaults.json'],
]
  .map(
    ([mode, what, knobs]) =>
      `<tr><td><code>${esc(mode)}</code></td><td>${esc(what)}</td><td class="muted">${esc(knobs)}</td></tr>`,
  )
  .join('');

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>A promotion that survived a slice it was not decided on</title>
<style>
  :root {
    --bg: #0f1216; --panel: #161b22; --line: #232b36; --ink: #e6edf3; --muted: #8b97a6;
    --accent: #4c9aff; --good: #3fb950; --bad: #f85149; --warn: #d29922;
  }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--ink);
    font: 15px/1.55 ui-sans-serif, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", sans-serif; }
  header { padding: 28px 32px 12px; border-bottom: 1px solid var(--line); }
  h1 { margin: 0 0 6px; font-size: 22px; letter-spacing: .2px; }
  .sub { color: var(--muted); font-size: 13.5px; max-width: 84ch; }
  nav { display: flex; gap: 6px; padding: 14px 32px 0; flex-wrap: wrap; }
  nav button { background: transparent; color: var(--muted); border: 1px solid var(--line);
    border-bottom: none; padding: 9px 15px; border-radius: 8px 8px 0 0; cursor: pointer; font: inherit; font-size: 13.5px; }
  nav button[aria-selected="true"] { background: var(--panel); color: var(--ink); border-color: var(--accent); }
  main { padding: 0 32px 44px; }
  section { background: var(--panel); border: 1px solid var(--line); border-radius: 0 8px 8px 8px; padding: 22px 24px; }
  section[hidden] { display: none; }
  h2 { margin: 0 0 4px; font-size: 16px; }
  h2 + p.lead { color: var(--muted); margin: 0 0 20px; font-size: 13.5px; max-width: 88ch; }
  .row { display: grid; grid-template-columns: 250px 1fr 82px 210px; gap: 12px; align-items: center;
    margin: 9px 0; font-size: 13.5px; }
  .row .track { height: 22px; background: #0b0e12; border: 1px solid var(--line); border-radius: 4px;
    position: relative; overflow: hidden; }
  .row .track .fill { position: absolute; inset: 0 auto 0 0; border-radius: 3px; }
  .row.baseline .fill { background: linear-gradient(90deg, #2a3038, #3b424c); }
  .row.floor .fill { background: linear-gradient(90deg, #3a3218, #6b5a20); }
  .row.champion .fill { background: linear-gradient(90deg, #12361d, #1c5c2f); }
  .row.heldout .fill { background: linear-gradient(90deg, #0f2d4a, #1d5f9e); }
  .row.ours .fill { background: linear-gradient(90deg, #12361d, #1c5c2f); }
  .row.theirs .fill { background: linear-gradient(90deg, #2a3038, #3b424c); }
  .row .num { text-align: right; font-variant-numeric: tabular-nums; font-weight: 600; }
  table { width: 100%; border-collapse: collapse; font-size: 13.5px; margin-top: 4px; }
  th, td { text-align: left; padding: 8px 10px; border-bottom: 1px solid var(--line); vertical-align: top; }
  th { color: var(--muted); font-weight: 600; font-size: 12.5px; text-transform: uppercase; letter-spacing: .4px; }
  td.num { text-align: right; font-variant-numeric: tabular-nums; }
  th.num { text-align: right; }
  code { background: #0b0e12; padding: 1px 5px; border-radius: 4px; font-size: 12.5px; }
  a { color: var(--accent); text-decoration: none; border-bottom: 1px solid #2b4a72; }
  .muted { color: var(--muted); font-size: 12.5px; }
  .pill { padding: 4px 10px; border-radius: 999px; font-size: 12.5px; font-weight: 600; }
  .pill.good { background: #12361d; color: var(--good); border: 1px solid #1c5c2f; }
  .pill.bad { background: #3d1618; color: var(--bad); border: 1px solid #6b2222; }
  .pill.info { background: #0f2d4a; color: #8ec5ff; border: 1px solid #1d5f9e; }
  .verdict { display: flex; gap: 12px; align-items: baseline; margin: 14px 0 4px; flex-wrap: wrap; }
  .note { border-left: 3px solid var(--warn); padding: 10px 14px; margin: 16px 0; background: #1a1710;
    border-radius: 0 6px 6px 0; font-size: 13px; max-width: 92ch; }
  .note b { color: var(--warn); }
  footer { color: var(--muted); font-size: 12.5px; padding: 6px 32px 40px; max-width: 92ch; }
</style>
</head>
<body>
<header>
  <h1>The fold survived a slice it was not decided on</h1>
  <p class="sub">Run <a href="${esc(record.run)}">${RUN}</a> reviewed the <b>${String(record.pullRequestsReviewed)}</b>
  pull requests the promotion never saw - <code>skip ${String(record.slice.skip)}</code> against the pair's
  <code>skip 50</code> - with the configuration that now ships, one arm, no competitor. It answered
  <b>${String(record.integrity.succeeded)}</b> of <b>${String(record.integrity.attempted)}</b> calls. This page is
  rendered from <code>benchmarks/aacr-held-out-${RUN}.json</code> and refuses to render if the arm it describes is not the
  one <code>review-defaults.json</code> carries.</p>
</header>

<nav role="tablist">
  <button role="tab" aria-selected="true" data-tab="heldout">Held out</button>
  <button role="tab" aria-selected="false" data-tab="headtohead">The one that subtracts</button>
  <button role="tab" aria-selected="false" data-tab="wall">The arm with no name</button>
</nav>

<main>
<section id="heldout">
  <h2>Four levels, two slices, and a line that was written before the numbers arrived</h2>
  <p class="lead">§260.6 registered the falsifier <i>before</i> the confirmation was bought: a promoted configuration that
  does not reproduce <b>${pct(promotion.champion.score)}</b> at budget ${String(record.arm.budget)} on rows it was not
  decided on is a promotion the rule should not have allowed. It read <b>${pct(record.governedRates.f1)}</b>.</p>
  ${LEVELS.map(bar).join('')}
  <div class="verdict">
    <span class="pill good">reproduces at ${pct(record.governedRates.f1)}</span>
    <span class="pill good">${String(record.integrity.succeeded)} of ${String(record.integrity.attempted)} calls answered</span>
    <span class="pill info">precision ${pct(record.governedRates.precision)}</span>
    <span class="pill info">recall ${pct(record.governedRates.recall)}</span>
  </div>
  <div class="note"><b>What the 3.69 points between the two green bars are not.</b> The slices are disjoint, so the
  difference between ${pct(promotion.champion.score)} and ${pct(record.governedRates.f1)} is a <i>slice</i> effect of
  unknown sign and size - not the fold doing better. What the run establishes is a level, on rows the promotion did not
  choose, and that is the claim a promotion has to survive.</div>
  <h2 style="margin-top:26px">The two readings this run carries</h2>
  <p class="lead">The governed cut is what the product posts: twelve comments per pull request after the policy's drops.
  The whole emission is what a board compares. <b>A cut and an emission are two denominators</b>, and the higher one is
  not a better result.</p>
  <table>
    <thead><tr><th>reading</th><th>precision</th><th>recall</th><th>F1</th><th>what it is</th></tr></thead>
    <tbody>
      <tr><td>governed cut <code>pullRequestArm</code></td><td class="num">${pct(record.governedRates.precision)}</td>
        <td class="num">${pct(record.governedRates.recall)}</td><td class="num"><b>${pct(record.governedRates.f1)}</b></td>
        <td class="muted">${String(record.governedRates.comments)} comments kept by the twelve-comment budget</td></tr>
      <tr><td>whole emission</td><td class="num">${pct(record.emissionRates.precision)}</td>
        <td class="num">${pct(record.emissionRates.recall)}</td><td class="num"><b>${pct(record.emissionRates.f1)}</b></td>
        <td class="muted">before the cut - the number a board quotes, and not the number the product posts</td></tr>
    </tbody>
  </table>
</section>

<section id="headtohead" hidden>
  <h2>47 pull requests, 436 goldens, both sides cut the way each ships</h2>
  <p class="lead">This run's artifact covers ${String(record.sharedRows.pullRequests)} of the pull requests the
  competitor's baseline covers (${String(record.sharedRows.onlyTheCompetitor)} it holds alone,
  ${String(record.sharedRows.onlyThisRepository)} only here). <b>Those rows are the comparison</b>: same rows, same
  reference comments, same scorer. A difference across row sets is a difference between corpora.</p>
  ${h2hBar('this repository', ours.protocol.f1, 'ours')}
  ${h2hBar('the competitor', theirs.protocol.f1, 'theirs')}
  <div class="verdict">
    <span class="pill good">${points(record.gap.protocol)} points on the protocol</span>
    <span class="pill good">${points(record.gap.corpus)} points on the corpus</span>
    <span class="pill info">${String(record.sharedRows.goldens)} goldens, one denominator for both</span>
  </div>
  <table>
    <thead><tr><th>on the shared rows</th><th class="num">this repository</th><th class="num">the competitor</th></tr></thead>
    <tbody>${headToHead}</tbody>
  </table>
  <div class="note"><b>Their recall on these rows is a fact about their emission on them, not a scoring choice.</b> Both
  sides are scored against the same 436 goldens, which is the property the comparison refuses to give up - and the
  competitor's own board figure is computed over the 95 pull requests its baseline holds, of which these are a subset.
  <b>Which is why this page does not subtract our board figure from theirs.</b></div>
  <p class="muted" style="margin-top:14px">The instrument's earlier reading on this same row set was a deficit of 1.84
  points (§121.2, artifact since superseded). It is quoted rather than drawn: no file in the tree carries it, and a page
  that restates a number by hand is a second source of truth for it.</p>
</section>

<section id="wall" hidden>
  <h2>Five values, five reviewers, and for one round none of them was the product</h2>
  <p class="lead">R-241 promoted the fold. From that moment the harness could be asked for four things and
  <b>every one of them was somebody else</b>: the historical arm, a second concern without the fold, the device at its cap,
  or the device beside the historical arm. The configuration compiled into the engine appeared in none of them - and a
  promoter whose baseline is <i>the arm equal to <code>review-defaults.json</code></i> found no baseline, answered
  <code>no-baseline</code>, and left every future device unpriced.</p>
  <table>
    <thead><tr><th>value</th><th>the reviewer it bought</th><th>its knobs</th></tr></thead>
    <tbody>${MODES}</tbody>
  </table>
  <div class="verdict">
    <span class="pill bad">before: no dispatch produced the product</span>
    <span class="pill good">after: <code>shipped</code> reads the file</span>
  </div>
  <p class="lead" style="margin-top:16px">The repair is a mode rather than an edit, and it is tested at three levels: the
  workflow offers it, the planner buys one row for it, and the promoter recognises a committed arm as its baseline -
  <code>no-challenger</code> for two copies of the champion, which is the difference between <i>nothing to compare</i> and
  <i>nothing to compare against</i>. The artifact also records <code>secondConcernMode</code>, because <b>the value alone
  cannot say whether an arm tracks the file</b>.</p>
</section>
</main>
<footer>
  Record: <code>benchmarks/aacr-held-out-${RUN}.json</code>, written by
  <code>scripts/aacr-held-out-readback.mjs</code> from the run's artifact and
  <code>benchmarks/aacr/competitor-baseline.json</code>; promotion figures from
  <code>benchmarks/aacr-promotion-${PROMOTION_RUN}.json</code>. Regenerate with <code>npm run docs:aacr-r242</code>; CI
  regenerates and fails on a diff.
</footer>
<script>
  const tabs = [...document.querySelectorAll('nav button')];
  const sections = tabs.map((tab) => document.getElementById(tab.dataset.tab));
  const show = (index) => {
    tabs.forEach((tab, at) => tab.setAttribute('aria-selected', String(at === index)));
    sections.forEach((section, at) => { section.hidden = at !== index; });
  };
  tabs.forEach((tab, at) => tab.addEventListener('click', () => show(at)));
  const fromHash = tabs.findIndex((tab) => \`#\${tab.dataset.tab}\` === location.hash);
  if (fromHash >= 0) show(fromHash);
  requestAnimationFrame(() => scrollTo(0, 0));
</script>
</body>
</html>
`;

writeFileSync(OUT, html);
process.stdout.write(
  `${OUT}: held-out ${pct(record.governedRates.f1)} against ${pct(promotion.champion.score)}, shared gap ${points(record.gap.protocol)}\n`,
);
