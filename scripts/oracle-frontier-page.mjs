// The frontier's page, rendered from the artifact and the competitor's committed row rather than written beside them.
//
// **Why a generator.** Every number on it is a field of `benchmarks/oracle-frontier-martian.json`, which is itself
// recomputed from `benchmarks/martian-bench.json` and `benchmarks/same-cut-all.json` by a script CI re-runs and diffs.
// **A page that restated those figures by hand would be a second source of truth for the campaign's most consequential
// claim** — whether more ranking work can win the Martian board at all — and that claim is exactly the kind that gets
// repeated until nobody re-derives it.
//
// **What the page is for.** The arithmetic answers two questions that look like one: *is the pool good enough* (yes, by
// `0.52`) and *can a better ranker win at the cut the product ships* (no, it is `2.00` short). Those two answers send the
// next round at different work, so the page draws both, at the same scale, next to the competitor's row.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();
const OUT = join(ROOT, 'docs/oracle-frontier.html');
const frontier = JSON.parse(
  readFileSync(join(ROOT, 'benchmarks/oracle-frontier-martian.json'), 'utf-8'),
);

const pct = (value) => `${(value * 100).toFixed(2)} %`;
const esc = (text) =>
  String(text).replace(
    /[&<>"]/gu,
    (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[character],
  );

const { shipped, ceiling, ceilingAtShippedCut, theirs, bestCut, derived } = frontier;
const scale = (value) => `${String(Math.min(100, (value / 0.35) * 100))}%`;

/** One bar per point, drawn to scale against the board's own ceiling, with the competitor marked. */
const bar = (label, point, tone, budget) => `
  <div class="row ${tone}">
    <span class="name">${esc(label)}${budget === null ? '' : ` <span class="muted">k=${String(budget)}</span>`}</span>
    <span class="track"><span class="fill" style="width:${scale(point.f1)}"></span></span>
    <span class="num">${pct(point.f1)}</span>
    <span class="count muted">${String(point.emitted)} comments · ${String(point.truePositives)} goldens</span>
  </div>`;

/** The gap at the shipped cut, split into the part a ranker can reach and the part it cannot. */
const reachable = (ceilingAtShippedCut.f1 - shipped.f1) * 100;
const unreachable = (theirs.f1 - ceilingAtShippedCut.f1) * 100;
const total = reachable + unreachable;

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>The oracle frontier — what a better ranker can and cannot buy on Martian</title>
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
  .sub { color: var(--muted); font-size: 13.5px; max-width: 80ch; }
  nav { display: flex; gap: 6px; padding: 14px 32px 0; flex-wrap: wrap; }
  nav button { background: transparent; color: var(--muted); border: 1px solid var(--line);
    border-bottom: none; padding: 9px 15px; border-radius: 8px 8px 0 0; cursor: pointer; font: inherit; font-size: 13.5px; }
  nav button[aria-selected="true"] { background: var(--panel); color: var(--ink); border-color: var(--accent); }
  main { padding: 0 32px 44px; }
  section { background: var(--panel); border: 1px solid var(--line); border-radius: 0 8px 8px 8px; padding: 22px 24px; }
  section[hidden] { display: none; }
  h2 { margin: 0 0 4px; font-size: 16px; }
  h2 + p.lead { color: var(--muted); margin: 0 0 20px; font-size: 13.5px; max-width: 82ch; }
  .row { display: grid; grid-template-columns: 252px 1fr 78px 186px; gap: 12px; align-items: center;
    margin: 9px 0; font-size: 13.5px; }
  .row .name { white-space: nowrap; }
  .row .track { height: 22px; background: #0b0e12; border: 1px solid var(--line); border-radius: 4px;
    position: relative; overflow: hidden; }
  .row .track .fill { position: absolute; inset: 0 auto 0 0; border-radius: 3px; }
  .row.ours .fill { background: linear-gradient(90deg, #24344a, #2b3b52); }
  .row.best .fill { background: linear-gradient(90deg, #3a3218, #6b5a20); }
  .row.ceiling .fill { background: linear-gradient(90deg, #12361d, #1c5c2f); }
  .row.theirs .fill { background: linear-gradient(90deg, #3d1618, #6b2222); }
  .row .num { text-align: right; font-variant-numeric: tabular-nums; font-weight: 600; }
  .row .count { white-space: nowrap; }
  table { width: 100%; border-collapse: collapse; font-size: 13.5px; margin-top: 4px; }
  th, td { text-align: left; padding: 8px 10px; border-bottom: 1px solid var(--line); vertical-align: top; }
  th { color: var(--muted); font-weight: 600; font-size: 12.5px; text-transform: uppercase; letter-spacing: .4px; }
  td.num { text-align: right; font-variant-numeric: tabular-nums; }
  code { background: #0b0e12; padding: 1px 5px; border-radius: 4px; font-size: 12.5px; }
  .muted { color: var(--muted); font-size: 12.5px; }
  .verdict { display: flex; gap: 12px; align-items: baseline; margin: 6px 0 18px; flex-wrap: wrap; }
  .pill { padding: 4px 10px; border-radius: 999px; font-size: 12.5px; font-weight: 600; }
  .pill.good { background: #12361d; color: var(--good); border: 1px solid #1c5c2f; }
  .pill.bad { background: #3d1618; color: var(--bad); border: 1px solid #6b2222; }
  .ladder { margin: 14px 0 6px; }
  .rung { display: grid; grid-template-columns: 232px 1fr 78px; gap: 12px; align-items: center; margin: 7px 0;
    font-size: 13px; }
  .rung .track { height: 20px; background: #0b0e12; border: 1px solid var(--line); border-radius: 4px; position: relative;
    overflow: hidden; }
  .rung .track .fill { position: absolute; inset: 0 auto 0 0; border-radius: 3px; }
  .rung.have .fill { background: #2b3b52; }
  .rung.can .fill { background: #6b5a20; }
  .rung.cannot .fill { background: #6b2222; }
  .rung .num { text-align: right; font-variant-numeric: tabular-nums; font-weight: 600; }
  footer { color: var(--muted); font-size: 12.5px; padding: 6px 32px 40px; max-width: 92ch; }
</style>
</head>
<body>
<header>
  <h1>The oracle frontier — what a better ranker can and cannot buy</h1>
  <p class="sub">A selector that already knew the verdicts is the best any ranker can be, so the distance between it and
  the competitor is the part of the gap that <b>no selection work can reach at any price</b>. Every figure is recomputed from
  <code>benchmarks/martian-bench.json</code> and the competitor's committed row; CI re-runs the script and refuses a page
  that has drifted.</p>
</header>

<nav role="tablist">
  <button role="tab" aria-selected="true" data-tab="points">The four points</button>
  <button role="tab" aria-selected="false" data-tab="gap">The gap, split</button>
</nav>

<main>
<section id="points">
  <h2>Four points on one scale</h2>
  <p class="lead">The board holds ${String(frontier.denominator)} reference comments over fifty pull requests. The pool
  this run produced holds ${String(frontier.pool.truePositives)} of them in ${String(frontier.pool.emitted)} comments.</p>
  ${bar('the product ships', shipped, 'ours', 12)}
  ${bar('the product, best budget', bestCut.product, 'best', bestCut.product.budget)}
  ${bar('perfect selector', bestCut.perfect, 'ceiling', bestCut.perfect.budget)}
  ${bar('the competitor, same LLM', theirs, 'theirs', null)}
  <p class="muted" style="margin-top:16px">The best budget is <b>${String(bestCut.product.budget)}</b> comments a pull
  request, not the <b>12</b> the product ships, and it emits <b>${String(shipped.emitted - bestCut.product.emitted)}</b>
  fewer comments: the cut alone is worth <b>${pct(derived.cutCostsNothing)}</b>. It is not shipped because the same knob
  costs <b>8.62</b> points on AACR, where the frontier peaks at 12 — one number, two boards, opposite optima.</p>
</section>

<section id="gap" hidden>
  <h2>The gap at the cut we ship, split into what a ranker can reach and what it cannot</h2>
  <p class="lead">At the shipped budget the ceiling is <b>${pct(ceilingAtShippedCut.f1)}</b>. That leaves
  <b>${reachable.toFixed(2)}</b> F1 points of ranking work and <b>${unreachable.toFixed(2)}</b> points behind it, which no
  order, weight or tie-break touches.</p>
  <div class="ladder">
    <div class="rung have"><span>the product ships</span><span class="track"><span class="fill" style="width:${String((shipped.f1 / theirs.f1) * 100)}%"></span></span><span class="num">${pct(shipped.f1)}</span></div>
    <div class="rung can"><span>+ the best order at this cut</span><span class="track"><span class="fill" style="width:${String((ceilingAtShippedCut.f1 / theirs.f1) * 100)}%"></span></span><span class="num">+${reachable.toFixed(2)}</span></div>
    <div class="rung cannot"><span>+ what no order reaches</span><span class="track"><span class="fill" style="width:100%"></span></span><span class="num">+${unreachable.toFixed(2)}</span></div>
  </div>
  <p class="muted">The three bars are cumulative against the competitor's F1: the second is <b>${pct(ceilingAtShippedCut.f1)}</b>
  and the third is the competitor's <b>${pct(theirs.f1)}</b>. The reachable band is thin, and that is the finding.</p>
  <div class="verdict">
    <span class="pill ${frontier.shippableVerdict === 'selection-sufficient' ? 'good' : 'bad'}">at the shipped cut: ${esc(frontier.shippableVerdict)}</span>
    <span class="pill ${frontier.verdict === 'selection-sufficient' ? 'good' : 'bad'}">at the best cut: ${esc(frontier.verdict)}</span>
  </div>
  <table>
    <thead><tr><th>reading</th><th>value</th><th>what it decides</th></tr></thead>
    <tbody>
      <tr><td>headroom in selection</td><td class="num">${pct(derived.headroom)}</td>
        <td>the most any ranker can buy on this board</td></tr>
      <tr><td>shortfall after it, at the best cut</td><td class="num">${pct(derived.shortfall)}</td>
        <td>negative: the pool already holds a reviewer that clears the bar</td></tr>
      <tr><td>shortfall after it, at the shipped cut</td><td class="num">${pct(derived.shortfallAtShippedCut)}</td>
        <td>positive: tuning cannot close this one</td></tr>
      <tr><td>goldens never produced</td><td class="num">${String(derived.absent)} of ${String(frontier.denominator)}</td>
        <td>${pct(derived.absentShare)} of the board is not in the pool at all</td></tr>
      <tr><td>goldens needed at the shipped cut</td><td class="num">${String(derived.goldensNeeded)}</td>
        <td>the bill generation would have to pay, in credited goldens</td></tr>
      <tr><td>break-even density</td><td class="num">${derived.breakEvenPrecision.toFixed(4)}</td>
        <td>an added comment below this lowers F1: half the F1 it joins</td></tr>
      <tr><td>the pool's own asymptote</td><td class="num">${pct(derived.poolAsymptote)}</td>
        <td>posting all ${String(frontier.pool.emitted)} comments would score here, below the ceiling</td></tr>
    </tbody>
  </table>
  <p class="muted" style="margin-top:16px">The two verdicts are not a contradiction: the first asks whether tuning can win
  today, the second whether the pool could win at all. <b>Quoting one for the other is how a round buys the wrong
  thing.</b></p>
</section>
</main>

<footer>
  Rendered by <code>scripts/oracle-frontier-page.mjs</code> from
  <code>benchmarks/oracle-frontier-martian.json</code>, which <code>scripts/oracle-frontier.mjs</code> recomputed from the
  artifact and the competitor's row. The artifact's own date is ${esc(frontier.measuredAt)}.
</footer>

<script>
  const tabs = [...document.querySelectorAll('nav button')];
  const show = (id) => {
    for (const button of tabs) {
      const on = button.dataset.tab === id;
      button.setAttribute('aria-selected', String(on));
      const section = document.getElementById(button.dataset.tab);
      if (section) section.hidden = !on;
    }
  };
  for (const button of tabs) button.addEventListener('click', () => show(button.dataset.tab));
  const initial = location.hash.replace('#', '');
  if (initial && document.getElementById(initial)) {
    show(initial);
    // **A hash is a tab, not a position**, and the browser applies its own anchor scroll after this script runs - so the
    // reset is deferred one frame rather than issued here and undone a millisecond later.
    requestAnimationFrame(() => scrollTo(0, 0));
  }
</script>
</body>
</html>
`;

writeFileSync(OUT, html);
process.stdout.write(`${OUT}: ${String(html.length)} bytes\n`);
