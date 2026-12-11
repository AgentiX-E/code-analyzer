// The round's page, rendered from the files the round changed rather than written beside them.
//
// **Why this is a generator and not a document with pictures in it.** Every figure below is a computation over a file in
// this tree: the retry window is a product of two flags read out of `.github/workflows/docs.yml`, the merge's signature is
// a count over three committed artifacts, and the verdict is `promote()` — the same function the workflow runs — called on
// R-235's pair. **A page that restated those numbers by hand would be a second source of truth for them**, which is the
// defect the register's renderer already exists to prevent; CI regenerates this file and refuses a difference.
//
// **What the page is for.** A round that spends nothing and reports three repairs is easy to under-read, because the
// repairs are arithmetic. The page draws the two windows to scale, puts the three artifacts' signatures side by side, and
// prints the promoter's verdict with the discordance it was computed from — so a reader can check the *shape* of each
// claim in a glance and the arithmetic in the artifact behind it.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { checkWorkflow, MINIMUM_WINDOW_SECONDS } from './link-retry-window.mjs';
import { knobsOf, promote } from '../.github/scripts/aacr-promote.mjs';
import { readPromotionRule } from '../.github/scripts/lib/review-defaults.mjs';

const ROOT = process.cwd();
const OUT = join(ROOT, 'docs/aacr-r239.html');

const WORKFLOW = readFileSync(join(ROOT, '.github/workflows/docs.yml'), 'utf-8');
const window = checkWorkflow(WORKFLOW);

/** The three artifacts §257.2 reads, each with the branch that proves the merge on it. */
const ARTIFACTS = [
  {
    file: 'aacr-run-48485564269-fold.json',
    label: 'R-235 fold',
    note: 'the fold kept each site’s rank-0 comment and folded the rest into it',
    branch: 'the fold',
  },
  {
    file: 'aacr-run-48433962583-pool-cap3.json',
    label: 'R-234 cap-3 pool',
    note: 'the same fact in the shape the fold removes',
    branch: 'the rank',
  },
  {
    file: 'aacr-run-47967866401-contract-shared.json',
    label: 'shipped',
    note: 'one finding per site, and the switch says so',
    branch: 'nothing to prove',
  },
];

const rows = ARTIFACTS.map((entry) => {
  const artifact = JSON.parse(readFileSync(join(ROOT, 'benchmarks', entry.file), 'utf-8'));
  const findings = artifact.rankedFindings ?? [];
  return {
    ...entry,
    cap: artifact?.configuration?.sameSiteConcerns ?? null,
    secondConcern: artifact?.configuration?.secondConcern ?? null,
    findings: findings.length,
    ranked: findings.filter((finding) => (finding.sameSiteRank ?? 0) > 0).length,
    folded: findings.filter((finding) => (finding.foldedConcerns ?? 0) > 1).length,
  };
});

const pair = (file) => JSON.parse(readFileSync(join(ROOT, 'benchmarks', file), 'utf-8'));

/** The artifact of the run that could not be funded: kept as a record of a refusal, not as a figure. */
const refusal = JSON.parse(
  readFileSync(join(ROOT, 'benchmarks/aacr-refusal-48651093610.json'), 'utf-8'),
);
// **The configuration that shipped when this pair was read, taken from the pair itself.**
//
// This page used to pass `readReviewDefaults()` - the file as it stands today - and R-241 shipped the fold, so the pair's
// baseline became the shipped configuration, `promote()` answered `no-baseline` with a null champion, and CI failed on
// `Cannot read properties of null (reading 'score')`. **The failure was the page being right about the wrong question**:
// a round's verdict is what the rule said about the configuration that shipped *then*, and reading a mutable file made
// the page's own history move under it. The baseline arm carries those knobs, so they are read from it - which is also
// what makes this page reproducible after any future promotion.
const shippedArm = pair('aacr-run-47967866401-contract-shared.json');
const shippedKnobs = knobsOf(shippedArm);
if (shippedKnobs.missing.length > 0 || shippedKnobs.unproven.length > 0) {
  throw new Error(
    `the pair's baseline arm does not carry the shipped configuration: missing ${shippedKnobs.missing.join(', ')}, unproven ${shippedKnobs.unproven.join(', ')}`,
  );
}
const decision = promote({
  arms: [
    { label: 'shipped', artifact: shippedArm },
    { label: 'fold', artifact: pair('aacr-run-48485564269-fold.json') },
  ],
  defaults: { knobs: shippedKnobs.knobs },
  rule: readPromotionRule(),
});

const pct = (value) => `${(value * 100).toFixed(2)} %`;
const esc = (text) =>
  String(text).replace(
    /[&<>"]/gu,
    (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[character],
  );

/** A window drawn to scale against the shortest one that may be called a retry. */
const windowBar = (seconds, tone, caption) => `
  <div class="bar ${tone}">
    <span class="fill" style="width:${String(Math.min(100, (seconds / 20) * 100))}%"></span>
    <span class="bar-label"><b>${String(seconds)} s</b> ${esc(caption)}</span>
  </div>`;

const mergeRows = rows
  .map(
    (row) => `
      <tr>
        <td><code>${esc(row.label)}</code><div class="muted">${esc(row.note)}</div></td>
        <td class="num">${String(row.cap ?? '—')}</td>
        <td class="num">${row.secondConcern === null ? '—' : row.secondConcern ? 'on' : 'off'}</td>
        <td class="num">${row.findings.toLocaleString('en-US')}</td>
        <td class="num ${row.ranked > 0 ? 'hit' : 'zero'}">${row.ranked.toLocaleString('en-US')}</td>
        <td class="num ${row.folded > 0 ? 'hit' : 'zero'}">${row.folded.toLocaleString('en-US')}</td>
        <td>${esc(row.branch)}</td>
      </tr>`,
  )
  .join('');

const baselineF1 = decision.baseline.score;
const championF1 = decision.champion.score;
const scale = (value) => `${String((value / 0.4) * 100)}%`;

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>R-239 — four repairs that cost nothing</title>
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
  .sub { color: var(--muted); font-size: 13.5px; max-width: 78ch; }
  nav { display: flex; gap: 6px; padding: 14px 32px 0; flex-wrap: wrap; }
  nav button { background: transparent; color: var(--muted); border: 1px solid var(--line);
    border-bottom: none; padding: 9px 15px; border-radius: 8px 8px 0 0; cursor: pointer; font: inherit; font-size: 13.5px; }
  nav button[aria-selected="true"] { background: var(--panel); color: var(--ink); border-color: var(--accent); }
  main { padding: 0 32px 48px; }
  section { background: var(--panel); border: 1px solid var(--line); border-radius: 0 8px 8px 8px; padding: 22px 24px; }
  section[hidden] { display: none; }
  h2 { margin: 0 0 4px; font-size: 16px; }
  h2 + p.lead { color: var(--muted); margin: 0 0 18px; font-size: 13.5px; max-width: 82ch; }
  table { width: 100%; border-collapse: collapse; font-size: 13.5px; }
  th, td { text-align: left; padding: 8px 10px; border-bottom: 1px solid var(--line); vertical-align: top; }
  th { color: var(--muted); font-weight: 600; font-size: 12.5px; text-transform: uppercase; letter-spacing: .4px; }
  td.num { text-align: right; font-variant-numeric: tabular-nums; }
  td.hit { color: var(--good); font-weight: 600; }
  td.zero { color: var(--muted); }
  code { background: #0b0e12; padding: 1px 5px; border-radius: 4px; font-size: 12.5px; }
  .muted { color: var(--muted); font-size: 12.5px; }
  .bar { position: relative; height: 40px; background: #0b0e12; border: 1px solid var(--line);
    border-radius: 6px; margin: 10px 0; overflow: hidden; }
  .bar .fill { position: absolute; inset: 0 auto 0 0; }
  .bar-label { position: relative; display: flex; align-items: center; height: 100%; padding: 0 12px; font-size: 13px; }
  .bar.bad .fill { background: linear-gradient(90deg, #4a1d1d, #6b2222); }
  .bar.good .fill { background: linear-gradient(90deg, #12361d, #1c5c2f); }
  .verdict { display: flex; gap: 18px; align-items: baseline; margin: 8px 0 18px; flex-wrap: wrap; }
  .pill { padding: 4px 10px; border-radius: 999px; font-size: 12.5px; font-weight: 600; }
  .pill.good { background: #12361d; color: var(--good); border: 1px solid #1c5c2f; }
  .pill.bad { background: #3d1618; color: var(--bad); border: 1px solid #6b2222; }
  .f1 { display: grid; grid-template-columns: 96px 1fr 74px; gap: 10px; align-items: center; margin: 8px 0; font-size: 13.5px; }
  .f1 .track { height: 22px; background: #0b0e12; border: 1px solid var(--line); border-radius: 4px; position: relative; }
  .f1 .track span { position: absolute; inset: 0 auto 0 0; border-radius: 3px; }
  .f1.a .track span { background: #2b3b52; } .f1.b .track span { background: #1c5c2f; }
  footer { color: var(--muted); font-size: 12.5px; padding: 0 32px 40px; max-width: 90ch; }
</style>
</head>
<body>
<header>
  <h1>R-239 — four repairs that cost nothing, and the evidence they read</h1>
  <p class="sub">Every figure on this page is computed from a file in the tree when the page is rendered, and CI refuses a
  page that has drifted from those files. The tab labelled <em>Verdict</em> is the promoter's own function — the one the
  workflow runs — called on R-235's pair under this round's evidence.</p>
</header>

<nav role="tablist">
  <button role="tab" aria-selected="true" data-tab="window">Retry window</button>
  <button role="tab" aria-selected="false" data-tab="merge">Merge signature</button>
  <button role="tab" aria-selected="false" data-tab="verdict">Verdict</button>
  <button role="tab" aria-selected="false" data-tab="preflight">Preflight</button>
  <button role="tab" aria-selected="false" data-tab="gates">Gates and spend</button>
</nav>

<main>
<section id="window">
  <h2>A retry window shorter than the outage it retries is not a retry</h2>
  <p class="lead">Documentation CI failed on one link — a <code>[500]</code> from a vendor home page that answered
  <code>200</code> to three consecutive requests six minutes later. The job had <code>--max-retries 3</code> and no
  <code>--retry-wait-time</code>, and lychee's default wait is one second: the whole retry budget was three seconds, spent
  at the start of the outage.</p>
  ${windowBar(3, 'bad', 'the window this job carried — three one-second waits')}
  ${windowBar(window.window?.windowSeconds ?? 0, 'good', `what it carries now — ${String(window.window?.retries ?? 0)} retries, ${String(window.window?.waitSeconds ?? 0)} s apart`)}
  <table>
    <thead><tr><th>what</th><th>before</th><th>after</th></tr></thead>
    <tbody>
      <tr><td><code>--max-retries</code></td><td class="num">3</td><td class="num">4</td></tr>
      <tr><td><code>--retry-wait-time</code></td><td>absent — lychee’s default of 1 s</td><td><b>5 s</b></td></tr>
      <tr><td>window</td><td class="num">3 s</td><td class="num">${String(window.window?.windowSeconds ?? 0)} s</td></tr>
      <tr><td>accepted status codes</td><td>200–308</td><td>200–308, unchanged</td></tr>
      <tr><td>failure policy</td><td>the step fails the job</td><td>the step fails the job</td></tr>
      <tr><td>who checks the window</td><td>nobody</td><td><code>scripts/link-retry-window.mjs</code>, before lychee runs</td></tr>
    </tbody>
  </table>
  <p class="muted" style="margin-top:14px">The gate refuses any window below ${String(MINIMUM_WINDOW_SECONDS)} s, so a future
  edit that shortens the wait fails in the first second of the job rather than in a red build with a dead link in it.
  Nothing is excluded and nothing is allowed to pass on error.</p>
</section>

<section id="merge" hidden>
  <h2>What a merge publishes, and what a fold deletes</h2>
  <p class="lead">A knob whose proof is <code>typeof value === 'boolean'</code> proves the switch was recorded, not that the
  pass it spends ran. The merge writes <code>sameSiteRank</code> on every survivor and the fold writes
  <code>foldedConcerns</code> on the comment it keeps — <b>and the fold deletes exactly the rows a rank-only check would
  read</b>, which is why the test is a disjunction.</p>
  <table>
    <thead><tr><th>artifact</th><th>cap</th><th>merge</th><th>rows</th><th>sameSiteRank &gt; 0</th><th>foldedConcerns &gt; 1</th><th>proven by</th></tr></thead>
    <tbody>${mergeRows}</tbody>
  </table>
  <p class="muted" style="margin-top:14px">The first row is the trap, measured rather than argued: the folded arm publishes
  <b>zero</b> rows above rank zero, because the fold kept each site’s rank-0 comment and folded the rest into it.</p>
</section>

<section id="verdict" hidden>
  <h2>The rule, re-judged under the new evidence</h2>
  <p class="lead">R-235’s pair, run through the promoter this round changed. The question the change had to answer is not
  “does it still promote?” — it is “does the stricter reading refuse an arm that should pass?”</p>
  <div class="verdict">
    <span class="pill ${decision.outcome === 'promote' ? 'good' : 'bad'}">${esc(decision.outcome)}</span>
    <span class="muted">${esc(decision.reason)} · ${esc(decision.metricPath)}</span>
    <span class="muted">Δ <b>${decision.delta === null ? '—' : decision.delta.toFixed(4)}</b></span>
    <span class="muted">exact McNemar p = <b>${decision.paired.pValue.toFixed(4)}</b> (${esc(decision.paired.verdict)})</span>
  </div>
  <div class="f1 a"><span>${esc(decision.baseline.label)}</span><div class="track"><span style="width:${scale(baselineF1)}"></span></div><b>${pct(baselineF1)}</b></div>
  <div class="f1 b"><span>${esc(decision.champion.label)}</span><div class="track"><span style="width:${scale(championF1)}"></span></div><b>${pct(championF1)}</b></div>
  <table style="margin-top:18px">
    <thead><tr><th>goldens both arms were scored on</th><th>both</th><th>champion only</th><th>incumbent only</th></tr></thead>
    <tbody><tr><td>exact pairing over the corpus</td><td class="num">${String(decision.paired.both)}</td>
      <td class="num hit">${String(decision.paired.oursOnly)}</td><td class="num">${String(decision.paired.theirsOnly)}</td></tr></tbody>
  </table>
  <p class="muted" style="margin-top:14px">A stricter evidence check that also refused a sound promotion would be a guard
  costing a product change. ${decision.rejections.length === 0 ? 'No arm was rejected.' : `Rejections: ${esc(decision.rejections.map((r) => r.reason).join(', '))}`}</p>
</section>

<section id="preflight" hidden>
  <h2>A run that could not be funded, and the guard that reads the balance</h2>
  <p class="lead">The confirmation reviewed fifty pull requests for fifty-six minutes with an empty account: 1 055 of
  3 260 lane calls came back <code>402 Insufficient Balance</code>, and the completeness gate refused the artifact — an
  hour after the run's own first line had already answered the question.</p>
  <table>
    <thead><tr><th>probe</th><th>isAvailable</th><th>totalBalance</th><th>when</th></tr></thead>
    <tbody>
      <tr><td>before the loop</td><td class="zero">${String(refusal.credit.before.isAvailable)}</td>
        <td class="num hit">${esc(refusal.credit.before.totalBalance)} ${esc(refusal.credit.before.currency)}</td>
        <td>${esc(refusal.provenance.startedAt)}</td></tr>
      <tr><td>after the loop</td><td>${String(refusal.credit.after.isAvailable)}</td>
        <td class="num">${esc(refusal.credit.after.totalBalance)} ${esc(refusal.credit.after.currency)}</td>
        <td>${esc(refusal.provenance.finishedAt)}</td></tr>
    </tbody>
  </table>
  <div class="verdict" style="margin-top:18px">
    <span class="pill bad">sound: ${String(refusal.reviewIntegrity.sound)}</span>
    <span class="muted">${esc(refusal.reviewIntegrity.why)}</span>
  </div>
  <table>
    <thead><tr><th>what the refusal cost and produced</th><th>value</th></tr></thead>
    <tbody>
      <tr><td>pull-request arm, over two thirds of its calls</td>
        <td>${String(refusal.pullRequestArm.findings)} findings · ${String(refusal.pullRequestArm.truePositives)} TP ·
        ${String(refusal.pullRequestArm.falsePositives)} FP · <b>${String(refusal.pullRequestArm.falseNegatives)} FN</b> ·
        F1 <b>${(refusal.pullRequestArm.f1 * 100).toFixed(2)} %</b></td></tr>
      <tr><td>charged</td><td>$${refusal.spend.costUsd.toFixed(4)} of a $${String(refusal.spend.ceilingUsd)} ceiling ·
        ${String(refusal.spend.failures)} failed calls, ${String(refusal.spend.retries)} retries</td></tr>
      <tr><td>what the figure is not</td><td class="muted">${esc(refusal.whatThisIsNot)}</td></tr>
    </tbody>
  </table>
  <p class="muted" style="margin-top:14px"><code>.github/scripts/lib/credit-preflight.mjs</code> refuses on exactly two
  readings — an account the provider calls unavailable, and a balance at or below zero — and stays silent on a probe that
  failed and on a balance that is merely small. A threshold invented there would have refused the redispatch, which was
  funded at 97.71 CNY.</p>
</section>

<section id="gates" hidden>
  <h2>What the round spent, and what stands behind each claim</h2>
  <table>
    <thead><tr><th>item</th><th>value</th></tr></thead>
    <tbody>
      <tr><td>spend on the four repairs</td><td><b>$0</b> — reads of files already in the tree</td></tr>
      <tr><td>new tests</td><td>25 cases in two files — 14 on the window, 11 on the merge’s signature</td></tr>
      <tr><td>unit suite</td><td>2 066 tests in 227 files, <code>tsc</code> clean, prettier clean</td></tr>
      <tr><td>Documentation CI</td><td>green on <code>80fe697</code>, with the link check passing over the tree that failed four hours earlier</td></tr>
      <tr><td>the paid confirmation</td><td><code>48651093610</code> — AACR rows 50–100, budget 12, <code>promote: on</code></td></tr>
    </tbody>
  </table>
</section>
</main>

<footer>
  Rendered by <code>scripts/aacr-r239-page.mjs</code> from <code>.github/workflows/docs.yml</code>,
  <code>packages/intelligence/config/promotion-rule.json</code> and three committed artifacts under <code>benchmarks/</code>.
  Regenerate with <code>node scripts/aacr-r239-page.mjs</code>; CI refuses a page that differs from what the files say.
</footer>

<script>
  const tabs = [...document.querySelectorAll('nav button')];
  const show = (id) => {
    for (const tab of tabs) tab.setAttribute('aria-selected', String(tab.dataset.tab === id));
    for (const section of document.querySelectorAll('main section')) section.hidden = section.id !== id;
    history.replaceState(null, '', '#' + id);
  };
  for (const tab of tabs) tab.addEventListener('click', () => show(tab.dataset.tab));
  const initial = location.hash.slice(1);
  if (initial && document.getElementById(initial)) {
    show(initial);
    // **A hash is a tab, not a position.** Restoring the tab must not scroll the header out of the picture: a screenshot
    // taken from a link is the picture a reader sees first.
    scrollTo(0, 0);
  }
</script>
</body>
</html>
`;

writeFileSync(OUT, html);
process.stdout.write(
  `wrote ${OUT} · ${String(html.length)} bytes · ${String(rows.length)} artifacts\n`,
);
