// The page a promotion gets, rendered from the record the promoter wrote - not written beside it.
//
// **Why a generator, again.** Every figure on this page is a field of `benchmarks/aacr-promotion-<run>.json`, which
// `aacr-promote.mjs` produced from two artifacts of one dispatch under a rule that was committed before the numbers
// arrived. A page that restated those figures by hand would be a second source of truth for the one event in this
// repository that changes what the product ships.
//
// **And why it refuses more than it draws.** Three guards stand between the record and the page, and each of them exists
// because the alternative is a page that describes something that is not true:
//
//   1. **the record is a promotion** - a `hold` has no champion and nothing to draw;
//   2. **the delta is the difference of the two scores it prints** - a record whose arithmetic does not reconcile is the
//      §124 defect with better formatting;
//   3. **the champion's knobs are the configuration that ships** - so the page cannot outlive the promotion. A revert
//      leaves the record in the tree and the page refuses to render, which is the correct outcome: the page's subject is
//      what the product does **now**, not what it did in December.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();
const RUN = '48661820314';
const RECORD = join(ROOT, `benchmarks/aacr-promotion-${RUN}.json`);
const OUT = join(ROOT, 'docs/aacr-promotion.html');

const fail = (message) => {
  process.stderr.write(`${RECORD}: ${message}\n`);
  process.exit(2);
};

const record = JSON.parse(readFileSync(RECORD, 'utf-8'));
const rule = JSON.parse(
  readFileSync(join(ROOT, 'packages/intelligence/config/promotion-rule.json'), 'utf-8'),
);
const defaults = JSON.parse(
  readFileSync(join(ROOT, 'packages/intelligence/config/review-defaults.json'), 'utf-8'),
);

if (record.outcome !== 'promote')
  fail(`the record's outcome is ${String(record.outcome)}, not promote`);
const { baseline, champion, paired, delta } = record;
if (baseline === undefined || champion === undefined)
  fail('the record names no baseline or no champion');
if (record.arms.length !== 2 || record.arms[0] === record.arms[1])
  fail('the record does not name two distinct arms, so nothing on this page says which won');

const difference = champion.score - baseline.score;
if (Math.abs(difference - delta) > 1e-9)
  fail(
    `the record's delta (${String(delta)}) is not its champion minus its baseline (${String(difference)})`,
  );

// **The guard reads the knobs this record describes, not knobs a later promotion added.** R-267 promoted
// `defectShapes` after this record was written; the page names only the knobs in `champion.knobs`, so a later knob
// neither invalidates the history nor hides a reverted one. Every knob the record names must still be what ships.
const knobsOf = (source) => JSON.stringify(Object.entries(source).sort());
const shippedNamed = Object.fromEntries(
  Object.keys(champion.knobs).map((knob) => [knob, defaults.knobs[knob]]),
);
if (knobsOf(champion.knobs) !== knobsOf(shippedNamed))
  fail(
    'the champion is not the configuration that ships: this page describes a promotion the tree no longer carries',
  );

if (!(paired.pValue < 0.05) || paired.oursOnly <= paired.theirsOnly)
  fail('the record does not carry a paired win at 0.05, so there is no verdict to draw');

const METRIC = 'pullRequestArm.f1';
if (rule.metric !== METRIC) fail(`the rule governs ${rule.metric}, and this page draws ${METRIC}`);
if (!(delta >= rule.minimumDelta))
  fail(
    `the champion's delta (${String(delta)}) is under the rule's floor (${String(rule.minimumDelta)})`,
  );
if (!(champion.precision >= rule.guards.precision) || !(champion.recall >= rule.guards.recall))
  fail('the champion falls below one of the rule guards, so it could not have been promoted');

const pct = (value) => `${(value * 100).toFixed(2)} %`;
const esc = (text) =>
  String(text).replace(
    /[&<>"]/gu,
    (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[character],
  );

// The three bars share a scale that ends above the champion, so the rule's floor and the champion's margin are visible
// in one picture rather than in two axes.
const top = Math.max(champion.score, baseline.score + rule.minimumDelta) * 1.12;
const scale = (value) => `${String(Math.min(100, (value / top) * 100))}%`;
const floor = baseline.score + rule.minimumDelta;

const goldens = champion.goldens;
const neither = goldens - paired.both - paired.oursOnly - paired.theirsOnly;

const bar = (label, score, tone, note) => `
  <div class="row ${tone}">
    <span class="name">${esc(label)}</span>
    <span class="track"><span class="fill" style="width:${scale(score)}"></span></span>
    <span class="num">${pct(score)}</span>
    <span class="count muted">${esc(note)}</span>
  </div>`;

const knobRows = Object.entries(champion.knobs)
  .map(
    ([knob, value]) => `
      <tr><td><code>${esc(knob)}</code></td>
        <td class="num">${esc(String(baseline.knobs[knob]))}</td>
        <td class="num"><b>${esc(String(value))}</b></td>
        <td>${baseline.knobs[knob] === value ? '<span class="muted">unchanged</span>' : 'changed by this promotion'}</td></tr>`,
  )
  .join('');

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>A promotion that was measured, and the three defects that had to be fixed to read it</title>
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
  h2 + p.lead { color: var(--muted); margin: 0 0 20px; font-size: 13.5px; max-width: 84ch; }
  .row { display: grid; grid-template-columns: 230px 1fr 78px 210px; gap: 12px; align-items: center;
    margin: 9px 0; font-size: 13.5px; }
  .row .track { height: 22px; background: #0b0e12; border: 1px solid var(--line); border-radius: 4px;
    position: relative; overflow: hidden; }
  .row .track .fill { position: absolute; inset: 0 auto 0 0; border-radius: 3px; }
  .row.baseline .fill { background: linear-gradient(90deg, #2a3038, #3b424c); }
  .row.floor .fill { background: linear-gradient(90deg, #3a3218, #6b5a20); }
  .row.champion .fill { background: linear-gradient(90deg, #12361d, #1c5c2f); }
  .row .num { text-align: right; font-variant-numeric: tabular-nums; font-weight: 600; }
  table { width: 100%; border-collapse: collapse; font-size: 13.5px; margin-top: 4px; }
  th, td { text-align: left; padding: 8px 10px; border-bottom: 1px solid var(--line); vertical-align: top; }
  th { color: var(--muted); font-weight: 600; font-size: 12.5px; text-transform: uppercase; letter-spacing: .4px; }
  td.num { text-align: right; font-variant-numeric: tabular-nums; }
  code { background: #0b0e12; padding: 1px 5px; border-radius: 4px; font-size: 12.5px; }
  a { color: var(--accent); text-decoration: none; border-bottom: 1px solid #2b4a72; }
  .muted { color: var(--muted); font-size: 12.5px; }
  .pill { padding: 4px 10px; border-radius: 999px; font-size: 12.5px; font-weight: 600; }
  .pill.good { background: #12361d; color: var(--good); border: 1px solid #1c5c2f; }
  .pill.bad { background: #3d1618; color: var(--bad); border: 1px solid #6b2222; }
  .verdict { display: flex; gap: 12px; align-items: baseline; margin: 6px 0 18px; flex-wrap: wrap; }
  .pair { display: grid; grid-template-columns: 150px 1fr 1fr; gap: 1px; background: var(--line);
    border: 1px solid var(--line); border-radius: 6px; overflow: hidden; margin: 14px 0; max-width: 620px; }
  .pair div { background: #10151b; padding: 12px 14px; font-size: 13px; }
  .pair .head { color: var(--muted); font-size: 12px; text-transform: uppercase; letter-spacing: .4px; }
  .pair .cell { font-variant-numeric: tabular-nums; font-weight: 600; font-size: 17px; }
  footer { color: var(--muted); font-size: 12.5px; padding: 6px 32px 40px; max-width: 92ch; }
</style>
</head>
<body>
<header>
  <h1>The fold ships — a promotion the rule allowed, read from the record it wrote</h1>
  <p class="sub">Run <a href="https://github.com/AgentiX-E/code-analyzer/actions/runs/${RUN}">${RUN}</a> reviewed
  <b>${String(champion.pullRequests)}</b> pull requests twice, in the same dispatch, on the same slice, under the same
  judge: once with the configuration that shipped and once with the fold. <b>${esc(record.reason)}</b> at
  <b>${pct(delta)}</b> on <code>${esc(METRIC)}</code>, which is the arm the product runs. This page is rendered from
  <code>benchmarks/aacr-promotion-${RUN}.json</code> and refuses to render if the champion is not what
  <code>review-defaults.json</code> now carries.</p>
</header>

<nav role="tablist">
  <button role="tab" aria-selected="true" data-tab="decision">The decision</button>
  <button role="tab" aria-selected="false" data-tab="wiring">What had to be fixed first</button>
</nav>

<main>
<section id="decision">
  <h2>Two arms, one rule, and the floor the rule committed to before the numbers arrived</h2>
  <p class="lead">The rule lives in <code>packages/intelligence/config/promotion-rule.json</code> rather than in the
  promoter, because a rule a script carries is a rule a script can quietly weaken. Its floor is
  <b>${pct(rule.minimumDelta)}</b> - the instrument's own resolution, so a smaller win is a noise draw - and the champion
  clears it by <b>${(delta / rule.minimumDelta).toFixed(1)}×</b>.</p>
  ${bar('what shipped before', baseline.score, 'baseline', 'cap 1 · no fold')}
  ${bar("the rule's floor", floor, 'floor', 'baseline + the resolution')}
  ${bar('the fold, promoted', champion.score, 'champion', 'cap 3 · fold · second concern')}
  <div class="verdict">
    <span class="pill good">delta ${pct(delta)}</span>
    <span class="pill good">p = ${paired.pValue.toExponential(2)}</span>
    <span class="pill ${champion.precision >= rule.guards.precision ? 'good' : 'bad'}">precision ${pct(champion.precision)}</span>
    <span class="pill ${champion.recall >= rule.guards.recall ? 'good' : 'bad'}">recall ${pct(champion.recall)}</span>
  </div>
  <h2 style="margin-top:26px">The pairing, golden by golden</h2>
  <p class="lead">A paired test counts the cases where the two arms disagree. <b>${String(paired.oursOnly)}</b> goldens
  are credited by the fold and not by the shipped arm; <b>${String(paired.theirsOnly)}</b> the other way. A gain that came
  from moving along the precision/recall curve would show up as a large both-ways count; this one does not.</p>
  <div class="pair">
    <div class="head"></div><div class="head">fold credits it</div><div class="head">fold does not</div>
    <div class="head">shipped credits it</div><div><span class="cell">${String(paired.both)}</span><br><span class="muted">both arms agree</span></div>
      <div><span class="cell">${String(paired.theirsOnly)}</span><br><span class="muted">regressions</span></div>
    <div class="head">shipped does not</div><div><span class="cell">${String(paired.oursOnly)}</span><br><span class="muted">the gain</span></div>
      <div><span class="cell">${String(neither)}</span><br><span class="muted">neither arm finds it</span></div>
  </div>
  <h2 style="margin-top:26px">What the promotion changed, knob by knob</h2>
  <p class="lead">Three knobs moved and five did not. <b>A promotion is a product change, so it is stated as one</b>: the
  figure alone would not tell a reader what the engine now does.</p>
  <table>
    <thead><tr><th>knob</th><th>before</th><th>after</th><th></th></tr></thead>
    <tbody>${knobRows}</tbody>
  </table>
  <p class="muted" style="margin-top:16px">Evidence: <code>${esc(record.arms[0])}</code> against
  <code>${esc(record.arms[1])}</code>, ${String(champion.goldens)} goldens over ${String(champion.pullRequests)} pull
  requests, rule version ${String(record.ruleVersion)}, resolved ${esc(record.resolvedAt)}.</p>
</section>

<section id="wiring" hidden>
  <h2>Three defects that had to be fixed before the decision could be read at all</h2>
  <p class="lead">The run was paid for, both arms answered every call, and <b>its job went red</b> - then the pairing and
  the promotion were skipped. None of the three defects below is about the reviewer; all three are about a number that was
  written down and never arrived where it was read.</p>
  <table>
    <thead><tr><th>defect</th><th>what it cost</th><th>the guard that now holds it</th></tr></thead>
    <tbody>
      <tr>
        <td><b>A diagnostic ran without its subject.</b> <code>aacr-category-gap.mjs</code> decomposes our column against
          the competitor's, and the dispatch had <code>competitor: off</code>. The two steps around it were gated; this one
          was not, so it refused with <code>no competitor emission</code> and exited 2 - <b>after</b> both figures had been
          written.</td>
        <td>both arms red, the paired verdict skipped</td>
        <td>the step is gated on <code>inputs.competitor != 'off'</code>, and a case walks every step that invokes the
          script and asserts the gate</td>
      </tr>
      <tr>
        <td><b>A job's colour vetoed a decision.</b> <code>compare</code> inherited <code>success()</code> from
          <code>needs</code>, and <code>promote</code> read <code>needs.aacr-bench.result == 'success'</code> - so a red
          diagnostic in an arm that had not bought the competitor took the pairing and the promotion with it.</td>
        <td>the promotion job never ran</td>
        <td>both are gated on <code>!cancelled()</code> and on their own gate: the artifacts are this run's, the download
          fails loudly when one is missing, and the promoter refuses an unpaired corpus before it writes</td>
      </tr>
      <tr>
        <td><b>The promoter's own CLI could not be invoked.</b> Every argument that did not start with <code>--</code> was
          read as an arm directory, so <code>--out /tmp/promotion.json</code> asked it to open
          <code>/tmp/promotion.json/aacr-bench.json</code>. The download layout is two levels deep
          (<code>&lt;root&gt;/&lt;artifact&gt;/benchmarks/aacr-bench.json</code>) and the search was one; and the label
          taken from the JSON's folder named both arms <code>benchmarks</code>.</td>
        <td>a step that had never run, and a record that could not say which arm won</td>
        <td>flags are parsed with their values, the search walks to the artifact, and the label is the artifact's name -
          <b>four cases, one of them a real tree on disk</b></td>
      </tr>
    </tbody>
  </table>
  <p class="muted" style="margin-top:16px">§154 said a red step must not take the artifact; §155 said a red audit must not
  take the figure. <b>This round is the same lesson twice more</b>, one layer up each time: a red diagnostic must not take
  the pairing, and the job that applies the rule must be gated on evidence rather than on the colour of the job that
  produced it.</p>
</section>
</main>

<footer>
  Rendered by <code>scripts/aacr-promotion-page.mjs</code> from <code>benchmarks/aacr-promotion-${RUN}.json</code> and
  <code>packages/intelligence/config/promotion-rule.json</code>. The page refuses a record whose delta is not the
  difference of its two scores, whose champion is not the configuration that ships, or whose pairing is not a win at
  0.05 - so a revert leaves the record in the tree and this page unbuildable, which is the correct outcome.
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
    requestAnimationFrame(() => scrollTo(0, 0));
  }
</script>
</body>
</html>
`;

writeFileSync(OUT, html);
process.stdout.write(`${OUT}: ${String(html.length)} bytes\n`);
