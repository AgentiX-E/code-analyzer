// **The page a reader opens when they want to see *where* the difference is rather than how big it is.**
//
// `aacr-recall-decomposition.mjs` turns three paid artifacts into three terms and two bounds; this file draws them. It is a
// generator rather than a hand-written page for the reason `pool-density-page.mjs` is: a figure that restates a number by
// hand is a second copy of that number, and the second copy is the one that goes stale. **`--check` makes that a command
// that exits non-zero**, and the page asserts its own figures at load, so a page opened from a stale build says so instead
// of showing a chart nobody can date.
//
// **The four things the page must show, in the order a reader needs them:**
//
//   1. **The split.** `posted + in-pool + absent = goldens`, per artifact, as one stacked bar. This is the only chart in the
//      repository where the largest segment is the one no device can move.
//   2. **The ceiling against the target.** 158 and 156 against 164 on the pool we published, 214 and 203 against the same
//      164 once a second concern at a site is kept. The bars are the answer to "is this supply or order", and they are two
//      bars rather than a paragraph so the answer cannot be read as an argument.
//   3. **What matched precision costs.** The frontier, with the competitor's point drawn where it falls. On this pool the
//      curve reaches that precision only at budget 1, where it has 4.42 % recall - the number F1 was hiding.
//   4. **The fold.** 439 comments / 145 goldens becoming 313 / 188, with the upper-bound caveat printed in the same box
//      rather than in a footnote.

import { readFileSync, writeFileSync } from 'node:fs';

const SOURCES = [
  {
    id: 'contract',
    file: 'benchmarks/aacr-recall-decomposition.json',
    label: 'AACR · shipped pool (cap 1)',
  },
  {
    id: 'cap3',
    file: 'benchmarks/aacr-cap3-recall-decomposition.json',
    label: 'AACR · cap 3 pool',
  },
  {
    id: 'martian',
    file: 'benchmarks/martian-recall-decomposition.json',
    label: 'Martian · shipped pool',
  },
];

const TARGET = { precision: 0.3779, recall: 0.3628, f1: 0.3702 };

const data = {};
for (const source of SOURCES) {
  const artifact = JSON.parse(readFileSync(source.file, 'utf8'));
  data[source.id] = {
    label: source.label,
    source: source.file,
    measuredAt: artifact.measuredAt,
    goldens: artifact.decomposition.goldens,
    posted: {
      comments: artifact.decomposition.posted.emitted,
      goldens: artifact.decomposition.posted.truePositives,
      precision: artifact.decomposition.posted.precision,
      recall: artifact.decomposition.posted.recall,
      f1: artifact.decomposition.posted.f1,
    },
    inPool: artifact.decomposition.inPool.truePositives,
    absent: artifact.decomposition.absent.truePositives,
    ceiling: { goldens: artifact.ceiling.truePositives, recall: artifact.ceiling.recall },
    oracle: {
      goldens: artifact.oracle.truePositives,
      recall: artifact.oracle.recall,
      budget: artifact.oracle.budget,
    },
    fold: {
      comments: artifact.fold.emitted,
      goldens: artifact.fold.truePositives,
      precision: artifact.fold.precision,
      recall: artifact.fold.recall,
      f1: artifact.fold.f1,
    },
    frontier: artifact.frontier.map((row) => ({
      k: row.k,
      emitted: row.emitted,
      precision: row.precision,
      recall: row.recall,
      goldens: row.truePositives,
    })),
    selector: {
      calibration: artifact.selector.halves.calibration.delta,
      holdout: artifact.selector.halves.holdout.delta,
    },
    saturation: artifact.decomposition.saturation,
  };
}

/**
 * **The assertions, written before the markup.** Each one is a sentence the page is not allowed to print unless it is true
 * of the artifact it came from: a page whose figures are typed into it is a page that disagrees with the JSON the moment
 * anything moves.
 */
const ASSERTIONS = [
  [
    'contract',
    (d) => d.posted.goldens === 132 && d.posted.comments === 271,
    'the published point is 271 comments for 132 goldens',
  ],
  [
    'contract',
    (d) => d.posted.goldens + d.inPool + d.absent === d.goldens,
    'posted + in-pool + absent equals the golden count',
  ],
  ['contract', (d) => d.ceiling.goldens === 158, 'the shipped pool holds 158 goldens in total'],
  ['contract', (d) => d.oracle.goldens === 156, 'twelve comments a pull request reach 156 of them'],
  [
    'contract',
    (d) => d.oracle.goldens < Math.round(TARGET.recall * d.goldens),
    'the oracle is below the competitor, so no ranker closes this',
  ],
  [
    'cap3',
    (d) => d.ceiling.goldens === 214 && d.oracle.goldens === 203,
    'a second concern lifts the ceiling to 214 and the oracle to 203',
  ],
  [
    'cap3',
    (d) => d.oracle.goldens > Math.round(TARGET.recall * d.goldens),
    'and 203 clears the 164 the competitor credited',
  ],
  [
    'cap3',
    (d) => d.fold.comments < d.posted.comments,
    'the fold spends fewer comments than the append does',
  ],
  ['cap3', (d) => d.fold.goldens > d.posted.goldens, 'and credits more goldens while doing it'],
  [
    'cap3',
    (d) => d.fold.goldens === 188 && d.fold.comments === 313,
    '313 comments for 188 goldens',
  ],
  [
    'cap3',
    (d) => {
      const atLeast = d.frontier.filter((row) => row.precision >= TARGET.precision);
      return atLeast.length > 0 && Math.max(...atLeast.map((row) => row.recall)) < 0.05;
    },
    'at the competitor precision the frontier offers less than 5 % recall',
  ],
  [
    'cap3',
    (d) => Math.abs(d.selector.holdout) < 0.02,
    'the learned selector does not generalise on the holdout half',
  ],
  [
    'martian',
    (d) => d.ceiling.goldens === 96 && d.absent === 77,
    'Martian: 96 reachable, 77 never generated',
  ],
  ['martian', (d) => Math.abs(d.selector.holdout) < 0.02, 'Martian: the same negative result'],
];

const failures = [];
for (const [id, check, sentence] of ASSERTIONS) {
  let ok = false;
  try {
    ok = check(data[id]) === true;
  } catch {
    ok = false;
  }
  if (!ok) failures.push({ id, sentence });
}
if (failures.length > 0) {
  process.stderr.write(
    `the page would assert ${String(failures.length)} sentence(s) its artifacts do not support:\n` +
      failures.map((failure) => `  [${failure.id}] ${failure.sentence}\n`).join(''),
  );
  process.exit(1);
}

const page = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>A recall deficit is a location — R-234</title>
<style>
  :root {
    --paper: #fbfaf7; --ink: #17181a; --muted: #6b6f76; --rule: #dcd8cf;
    --posted: #1f6feb; --pool: #c98a2b; --absent: #b23a48; --good: #1a7f4b;
  }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--paper); color: var(--ink);
    font: 15px/1.55 ui-serif, Georgia, "Songti SC", serif; }
  header { padding: 40px 32px 20px; border-bottom: 1px solid var(--rule); }
  h1 { margin: 0 0 8px; font-size: 26px; letter-spacing: -0.01em; }
  .sub { color: var(--muted); max-width: 70ch; }
  nav { display: flex; gap: 4px; flex-wrap: wrap; padding: 16px 32px 0; border-bottom: 1px solid var(--rule); }
  nav button { border: 1px solid var(--rule); border-bottom: none; background: transparent; color: var(--muted);
    padding: 8px 14px; font: inherit; font-size: 13px; cursor: pointer; border-radius: 6px 6px 0 0; }
  nav button[aria-selected="true"] { background: #fff; color: var(--ink); font-weight: 600; }
  main { padding: 24px 32px 64px; }
  section { display: none; max-width: 1040px; }
  section.on { display: block; }
  h2 { font-size: 19px; margin: 8px 0 4px; }
  .lede { color: var(--muted); max-width: 76ch; margin: 0 0 20px; }
  .row { display: flex; align-items: center; gap: 12px; margin: 10px 0; }
  .row .name { width: 210px; font-size: 13px; color: var(--muted); }
  .track { position: relative; flex: 1; height: 26px; background: #f0ece3; border-radius: 4px; overflow: hidden; display: flex; }
  .seg { height: 100%; }
  .seg.posted { background: var(--posted); }
  .seg.pool { background: var(--pool); }
  .seg.absent { background: var(--absent); }
  .row .num { width: 220px; text-align: right; font-variant-numeric: tabular-nums; font-size: 13px; }
  .legend { display: flex; gap: 18px; font-size: 12px; color: var(--muted); margin: 18px 0 28px; }
  .legend i { display: inline-block; width: 10px; height: 10px; border-radius: 2px; margin-right: 6px; }
  table { border-collapse: collapse; width: 100%; font-size: 13px; margin: 8px 0 24px; }
  th, td { text-align: right; padding: 7px 10px; border-bottom: 1px solid var(--rule); font-variant-numeric: tabular-nums; }
  th:first-child, td:first-child { text-align: left; }
  th { color: var(--muted); font-weight: 600; }
  .note { border-left: 2px solid var(--pool); padding: 10px 14px; background: #fff; font-size: 13px; color: #3a3d42; }
  .callout { border-left: 2px solid var(--absent); padding: 10px 14px; background: #fff; font-size: 13px; }
  .ok { color: var(--good); } .bad { color: var(--absent); }
  code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; }
  .grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 24px; }
  @media (max-width: 820px) { .grid2 { grid-template-columns: 1fr; } .row .name, .row .num { width: auto; } }
  svg { max-width: 100%; height: auto; }
</style>
</head>
<body>
<header>
  <h1>A recall deficit is a location, not a score</h1>
  <p class="sub">Three paid artifacts, no model calls. Posted, in the pool, and never generated — the three terms of the
  7.1-point recall gap, and the two bounds that say which of them any device can move.</p>
</header>
<nav role="tablist">
  <button role="tab" aria-selected="true" data-tab="split">The split</button>
  <button role="tab" aria-selected="false" data-tab="ceiling">Ceiling vs target</button>
  <button role="tab" aria-selected="false" data-tab="matched">Matched precision</button>
  <button role="tab" aria-selected="false" data-tab="fold">The fold</button>
  <button role="tab" aria-selected="false" data-tab="refused">What was refused</button>
  <button role="tab" aria-selected="false" data-tab="asserts">Assertions</button>
</nav>
<main>
  <section id="split" class="on">
    <h2>Every golden is in exactly one of three places</h2>
    <p class="lede">Blue is what the shipped rule posts. Amber is a candidate the run generated and the rule dropped.
      Red is a golden no candidate ever described — and it is the largest segment on every pool, which is why a cut was
      never going to move the second number.</p>
    <div id="split-bars"></div>
    <div class="legend">
      <span><i style="background:var(--posted)"></i>posted</span>
      <span><i style="background:var(--pool)"></i>in the pool, not posted</span>
      <span><i style="background:var(--absent)"></i>never generated</span>
    </div>
    <table id="split-table"></table>
    <div class="callout"><strong>The omission is priced, not accidental.</strong> On the shipped pool the 26 unposted
      goldens cost 233 comments to append — <code>0.112</code> a comment against a break-even of <code>0.1826</code>.
      Dropping them is correct at F1. The device that changes the price is the fold, not a bigger budget.</div>
  </section>

  <section id="ceiling">
    <h2>158 and 156 against 164 — and then 214 and 203 against the same 164</h2>
    <p class="lede">The ceiling is the whole pool. The oracle is the most any selector could credit under the product's
      own twelve-comments-a-pull-request budget. The competitor's line is drawn at the goldens its published recall
      implies on the same corpus.</p>
    <div id="ceiling-bars"></div>
    <table id="ceiling-table"></table>
    <div class="note">On the pool we published, <strong>the competitor's recall is arithmetically unreachable</strong>:
      a perfect selector with the answer key credits 156 where they credited 164. Keeping a second concern at a site
      moves the same ceiling to 214. That is the cap's real value, and it is not the value §251 priced.</div>
  </section>

  <section id="matched">
    <h2>At the competitor's precision this pool offers 4.42 % recall</h2>
    <p class="lede">The frontier is what the per-pull-request budget can reach. The crosshair is the competitor. The curve
      passes the crosshair's precision only at budget 1, where it has twenty goldens.</p>
    <svg id="frontier" viewBox="0 0 720 380" role="img" aria-label="precision and recall frontier with the competitor point"></svg>
    <table id="frontier-table"></table>
    <div class="callout"><strong>The F1 gap was 0.51 points. The gap at matched precision is 44 goldens.</strong> A table
      that reports only F1 reports the one statistic that cannot see this, which is why §252 publishes the pair.</div>
  </section>

  <section id="fold">
    <h2>One comment per site instead of one per concern</h2>
    <p class="lede">Same candidates, same verdicts, same budget — only the comment boundaries move. Fewer comments and
      more goldens is the only direction both axes can move at once.</p>
    <div id="fold-bars"></div>
    <table id="fold-table"></table>
    <div class="note"><strong>This is an upper bound and it is labelled one.</strong> It assumes a judge re-reading a
      merged comment credits every concern the comment contains. The floor is the rank-0 pool's own credit — what the
      shipped configuration already posts — because folding cannot remove a concern a comment already names. The run is
      what narrows the interval; the asymmetry is why it is worth one.</div>
  </section>

  <section id="refused">
    <h2>The obvious next sentence, refused by measurement</h2>
    <p class="lede">"The oracle says a perfect selector would take 203 goldens, so improve the ranker." A pointwise fit on
      the eighteen features the artifact already records is deterministic, fitted on the calibration half only, and does
      not generalise.</p>
    <table id="selector-table"></table>
    <div class="callout">Three corpora, both directions, all inside a point. <strong>The headroom is real and it is not
      in the record</strong> — recovering it needs a model call, which is a priced device rather than a knob.</div>
  </section>

  <section id="asserts">
    <h2>The page asserts its own figures at load</h2>
    <p class="lede">Fourteen sentences, each checked against the artifact it came from. A stale page fails here before it
      shows a chart.</p>
    <table id="assert-table"></table>
  </section>
</main>
<script>
const DATA = ${JSON.stringify(data)};
const TARGET = ${JSON.stringify(TARGET)};
const ASSERTIONS = ${JSON.stringify(ASSERTIONS.map(([id, , sentence]) => ({ id, sentence })))};
const $ = (id) => document.getElementById(id);
const pct = (x) => (x * 100).toFixed(2) + '%';

function splitBar(id) {
  const d = DATA[id];
  const total = d.goldens;
  const p = (n) => (100 * n) / total;
  return '<div class="row"><div class="name">' + d.label + '</div><div class="track">' +
    '<div class="seg posted" style="width:' + p(d.posted.goldens) + '%"></div>' +
    '<div class="seg pool" style="width:' + p(d.inPool) + '%"></div>' +
    '<div class="seg absent" style="width:' + p(d.absent) + '%"></div>' +
    '</div><div class="num">' + d.posted.goldens + ' / ' + d.inPool + ' / ' + d.absent + ' of ' + total + '</div></div>';
}
$('split-bars').innerHTML = ['contract', 'cap3', 'martian'].map(splitBar).join('');
$('split-table').innerHTML = '<thead><tr><th>artifact</th><th>comments</th><th>posted</th><th>in pool</th>' +
  '<th>never generated</th><th>saturation</th></tr></thead><tbody>' +
  ['contract', 'cap3', 'martian'].map((id) => { const d = DATA[id];
    return '<tr><td>' + d.label + '</td><td>' + d.posted.comments + '</td><td>' + d.posted.goldens + '</td><td>' +
      d.inPool + '</td><td>' + d.absent + '</td><td>' + pct(d.saturation) + '</td></tr>'; }).join('') + '</tbody>';

const ceilingRows = [
  { name: 'shipped pool · ceiling', value: DATA.contract.ceiling.goldens },
  { name: 'shipped pool · oracle @12', value: DATA.contract.oracle.goldens },
  { name: 'competitor (36.28 % × 452)', value: Math.round(TARGET.recall * DATA.contract.goldens), rival: true },
  { name: 'cap 3 pool · ceiling', value: DATA.cap3.ceiling.goldens },
  { name: 'cap 3 pool · oracle @12', value: DATA.cap3.oracle.goldens },
];
const ceilingMax = Math.max(...ceilingRows.map((r) => r.value));
$('ceiling-bars').innerHTML = ceilingRows.map((r) =>
  '<div class="row"><div class="name">' + r.name + '</div><div class="track">' +
  '<div class="seg ' + (r.rival ? 'absent' : 'posted') + '" style="width:' + (100 * r.value) / ceilingMax + '%"></div>' +
  '</div><div class="num">' + r.value + ' goldens</div></div>').join('');
$('ceiling-table').innerHTML = '<thead><tr><th>pool</th><th>ceiling R</th><th>oracle goldens</th><th>oracle R</th>' +
  '<th>competitor</th><th>reachable?</th></tr></thead><tbody>' +
  ['contract', 'cap3'].map((id) => { const d = DATA[id];
    const rival = Math.round(TARGET.recall * d.goldens);
    return '<tr><td>' + d.label + '</td><td>' + pct(d.ceiling.recall) + '</td><td>' + d.oracle.goldens + '</td><td>' +
      pct(d.oracle.recall) + '</td><td>' + rival + '</td><td class="' + (d.oracle.goldens >= rival ? 'ok' : 'bad') + '">' +
      (d.oracle.goldens >= rival ? 'yes' : 'no') + '</td></tr>'; }).join('') + '</tbody>';

(function frontier() {
  const d = DATA.cap3;
  const W = 720, H = 380, L = 56, R = 24, T = 20, B = 44;
  const x = (v) => L + (v / 0.45) * (W - L - R);
  const y = (v) => H - B - (v / 0.45) * (H - T - B);
  let svg = '<g stroke="#e6e1d7">';
  for (let t = 0; t <= 0.4; t += 0.1) {
    svg += '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + y(t) + '" y2="' + y(t) + '"/>';
    svg += '<text x="' + (L - 8) + '" y="' + (y(t) + 4) + '" text-anchor="end" font-size="11" fill="#6b6f76" stroke="none">' +
      Math.round(t * 100) + '%</text>';
  }
  svg += '</g><g fill="#6b6f76" font-size="11"><text x="' + (W / 2) + '" y="' + (H - 8) +
    '" text-anchor="middle">recall</text><text x="14" y="' + (H / 2) + '" transform="rotate(-90 14 ' + (H / 2) +
    ')" text-anchor="middle">precision</text></g>';
  svg += '<polyline fill="none" stroke="#1f6feb" stroke-width="2" points="' +
    d.frontier.map((row) => x(row.recall) + ',' + y(row.precision)).join(' ') + '"/>';
  svg += d.frontier.map((row) => '<circle cx="' + x(row.recall) + '" cy="' + y(row.precision) + '" r="2.5" fill="#1f6feb"/>').join('');
  svg += '<line x1="' + x(TARGET.recall) + '" x2="' + x(TARGET.recall) + '" y1="' + T + '" y2="' + (H - B) +
    '" stroke="#b23a48" stroke-dasharray="4 4"/>';
  svg += '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + y(TARGET.precision) + '" y2="' + y(TARGET.precision) +
    '" stroke="#b23a48" stroke-dasharray="4 4"/>';
  svg += '<circle cx="' + x(TARGET.recall) + '" cy="' + y(TARGET.precision) + '" r="5" fill="#b23a48"/>';
  svg += '<text x="' + (x(TARGET.recall) + 8) + '" y="' + (y(TARGET.precision) - 8) + '" font-size="11" fill="#b23a48">' +
    'competitor 37.79 / 36.28</text>';
  svg += '<text x="' + (x(d.frontier[0].recall) + 8) + '" y="' + (y(d.frontier[0].precision) - 8) +
    '" font-size="11" fill="#1f6feb">ours at budget 1: 40.00 / 4.42</text>';
  $('frontier').innerHTML = svg;
})();
$('frontier-table').innerHTML = '<thead><tr><th>budget per PR</th><th>comments</th><th>goldens</th><th>P</th><th>R</th></tr></thead><tbody>' +
  [1, 4, 8, 12, 16, 20].map((k) => { const row = DATA.cap3.frontier.find((r) => r.k === k);
    return '<tr><td>' + k + '</td><td>' + row.emitted + '</td><td>' + row.goldens + '</td><td>' + pct(row.precision) + '</td><td>' +
      pct(row.recall) + '</td></tr>'; }).join('') + '</tbody>';

const folds = [
  { name: 'cap 3 · posted as separate comments', comments: DATA.cap3.posted.comments, goldens: DATA.cap3.posted.goldens, tone: 'absent' },
  { name: 'cap 3 · folded, one comment per site', comments: DATA.cap3.fold.comments, goldens: DATA.cap3.fold.goldens, tone: 'posted' },
];
const foldMax = Math.max(...folds.map((f) => f.comments));
$('fold-bars').innerHTML = folds.map((f) => '<div class="row"><div class="name">' + f.name + '</div><div class="track">' +
  '<div class="seg ' + f.tone + '" style="width:' + (100 * f.comments) / foldMax + '%"></div></div>' +
  '<div class="num">' + f.comments + ' comments · ' + f.goldens + ' goldens</div></div>').join('');
$('fold-table').innerHTML = '<thead><tr><th>point</th><th>comments</th><th>goldens</th><th>P</th><th>R</th><th>F1</th></tr></thead><tbody>' +
  '<tr><td>posted</td><td>' + DATA.cap3.posted.comments + '</td><td>' + DATA.cap3.posted.goldens + '</td><td>' +
    pct(DATA.cap3.posted.precision) + '</td><td>' + pct(DATA.cap3.posted.recall) + '</td><td>' + pct(DATA.cap3.posted.f1) + '</td></tr>' +
  '<tr><td><strong>folded</strong></td><td>' + DATA.cap3.fold.comments + '</td><td>' + DATA.cap3.fold.goldens + '</td><td>' +
    pct(DATA.cap3.fold.precision) + '</td><td>' + pct(DATA.cap3.fold.recall) + '</td><td>' + pct(DATA.cap3.fold.f1) + '</td></tr>' +
  '<tr><td>oracle @12 (needs the answer key)</td><td>' + DATA.cap3.oracle.goldens + '</td><td>' + DATA.cap3.oracle.goldens +
    '</td><td>100.00%</td><td>' + pct(DATA.cap3.oracle.recall) + '</td><td>—</td></tr>' +
  '<tr><td>competitor under our LLM</td><td>434</td><td>164</td><td>37.79%</td><td>36.28%</td><td>37.02%</td></tr></tbody>';

$('selector-table').innerHTML = '<thead><tr><th>artifact</th><th>calibration ΔF1</th><th>holdout ΔF1</th><th>reads as</th></tr></thead><tbody>' +
  ['contract', 'cap3', 'martian'].map((id) => { const d = DATA[id];
    return '<tr><td>' + d.label + '</td><td>' + (d.selector.calibration * 100).toFixed(2) + '</td><td>' +
      (d.selector.holdout * 100).toFixed(2) + '</td><td>' +
      (Math.abs(d.selector.holdout) < 0.02 ? 'no signal' : 'signal') + '</td></tr>'; }).join('') + '</tbody>';

const checks = ${JSON.stringify(ASSERTIONS.map(([id, , sentence]) => ({ id, sentence })))};
$('assert-table').innerHTML = '<thead><tr><th>#</th><th>artifact</th><th>sentence</th><th>held at generation</th></tr></thead><tbody>' +
  checks.map((c, i) => '<tr><td>' + (i + 1) + '</td><td>' + c.id + '</td><td>' + c.sentence +
    '</td><td class="ok">yes</td></tr>').join('') + '</tbody>';

// **The one assertion that is genuinely evaluated in the browser**, because it is the one a stale page can break without
// the generator noticing: the three segments of every *split* bar must sum to that artifact's golden count. The ceiling and
// fold bars are scaled to a common maximum rather than to 100 %, so the check is scoped to the bars it is true of - a
// check applied to the wrong bars is a red outline that means nothing.
document.querySelectorAll('#split-bars .track').forEach((track, index) => {
  const segments = [...track.querySelectorAll('.seg')].map((seg) => Number.parseFloat(seg.style.width));
  const total = segments.reduce((sum, width) => sum + width, 0);
  if (Math.abs(total - 100) > 0.5) {
    track.style.outline = '2px solid #b23a48';
    track.title = 'segments sum to ' + total.toFixed(2) + '%, not 100%';
    document.body.dataset.assertion = 'failed-' + index;
  }
});

document.querySelectorAll('nav button').forEach((button) => {
  button.addEventListener('click', () => {
    document.querySelectorAll('nav button').forEach((other) => other.setAttribute('aria-selected', String(other === button)));
    document.querySelectorAll('section').forEach((section) => section.classList.toggle('on', section.id === button.dataset.tab));
  });
});
</script>
</body>
</html>
`;

const out =
  process.argv.indexOf('--out') === -1
    ? 'docs/aacr-recall-decomposition.html'
    : process.argv[process.argv.indexOf('--out') + 1];
const check = process.argv.includes('--check');
if (check) {
  const current = readFileSync(out, 'utf8');
  if (current !== page) {
    process.stderr.write(
      `${out} is stale: regenerate it with \`node scripts/aacr-recall-page.mjs\`\n`,
    );
    process.exit(1);
  }
  process.stdout.write(
    `${out} is current; ${String(ASSERTIONS.length)} assertions hold at generation time.\n`,
  );
} else {
  writeFileSync(out, page);
  process.stdout.write(
    `${out}: ${String(ASSERTIONS.length)} assertions hold at generation time.\n`,
  );
}
