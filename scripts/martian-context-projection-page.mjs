#!/usr/bin/env node
/**
 * **The context-projection verdict as one clickable page, drawn from its record rather than beside it.**
 *
 * ```
 * node scripts/martian-context-projection-page.mjs --from benchmarks/martian-context-projection-verdict.json --out docs/martian-context-projection.html
 * node scripts/martian-context-projection-page.mjs --check docs/martian-context-projection.html
 * ```
 *
 * Every number on the page is read from the verdict record; `--check` re-draws it and refuses a byte that differs.
 * The page answers the question R-267 left open: whether projecting long unchanged diff context lines under the eight
 * context-economy invariants saves prompt bytes without costing the emitted point on the same fifty pull requests.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_RECORD = join(ROOT, 'benchmarks', 'martian-context-projection-verdict.json');
const DEFAULT_OUT = join(ROOT, 'docs', 'martian-context-projection.html');

const esc = (value) =>
  String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
const num = (value) => esc(value ?? 0);
const pct = (value) => `${(Number(value) * 100).toFixed(2)}%`;
const signed = (value) => {
  const numeric = Number(value);
  return `${numeric > 0 ? '+' : numeric < 0 ? '−' : ''}${Math.abs(numeric).toFixed(4)}`;
};
const signedInt = (value) => {
  const numeric = Number(value);
  return `${numeric > 0 ? '+' : numeric < 0 ? '−' : ''}${Math.abs(numeric)}`;
};

function armRow(label, arm, highlight = false) {
  return `<tr${highlight ? ' class="ours"' : ''}>
        <th scope="row">${label}</th>
        <td class="num">${num(arm.candidates)}</td>
        <td class="num">${num(arm.tp)} / ${num(arm.fp ?? '—')} / ${num(arm.fn ?? '—')}</td>
        <td class="num">${pct(arm.precision)}</td>
        <td class="num">${pct(arm.recall)}</td>
        <td class="num"><b>${pct(arm.f1)}</b></td>
      </tr>`;
}

/** The page, pure over the record: a test can call this without touching disk. */
export function contextProjectionPage(record) {
  const shipped = record.arms.shipped;
  const projected = record.arms.projected;
  const competitor = record.arms.competitor;
  const delta = record.delta;
  const projection = record.projection;
  const decision = record.decision;
  const verdictLabel =
    decision.verdict === 'accept'
      ? 'Accepted'
      : decision.verdict === 'reject'
        ? 'Rejected'
        : 'Inconclusive';
  const reasonItems = decision.reasons.map((reason) => `<li>${esc(reason)}</li>`).join('\n');
  const reasonRows = Object.entries(projection.reasons ?? {})
    .map(
      ([reason, count]) => `<tr>
        <th scope="row"><code>${esc(reason)}</code></th>
        <td class="num">${num(count)}</td>
      </tr>`,
    )
    .join('\n');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Context-projection arm — Martian Code Review Bench</title>
<style>
  :root { color-scheme: light dark; --ink: #14212b; --muted: #5a6b78; --line: #d7dee5; --bg: #ffffff; --panel: #f5f8fa; --ours: #e8f4ff; --accent: #1769aa; --bad: #b3261e; --good: #146c2e; }
  @media (prefers-color-scheme: dark) { :root { --ink: #e6edf3; --muted: #9fb0bf; --line: #303a44; --bg: #0d1117; --panel: #161b22; --ours: #13283d; --accent: #58a6ff; --bad: #ff7b72; --good: #3fb950; } }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--ink); font: 16px/1.55 system-ui, -apple-system, "Segoe UI", sans-serif; }
  main { max-width: 1080px; margin: 0 auto; padding: 2rem 1.25rem 4rem; }
  h1 { font-size: 1.8rem; line-height: 1.2; margin: 0 0 .5rem; }
  h2 { font-size: 1.2rem; margin: 2rem 0 .6rem; }
  p { margin: .5rem 0; }
  .lede { color: var(--muted); max-width: 70ch; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: .75rem; margin: 1.25rem 0; }
  .card { border: 1px solid var(--line); border-radius: 10px; padding: .9rem 1rem; background: var(--panel); }
  .card b { display: block; font-size: 1.55rem; }
  .card span { color: var(--muted); font-size: .85rem; }
  .verdict { border-left: 4px solid var(--accent); padding-left: .75rem; }
  .verdict.accept { border-color: var(--good); }
  .verdict.reject { border-color: var(--bad); }
  table { width: 100%; border-collapse: collapse; margin: .75rem 0; font-variant-numeric: tabular-nums; }
  th, td { text-align: left; padding: .45rem .55rem; border-bottom: 1px solid var(--line); }
  th[scope="row"] { font-weight: 600; }
  td.num, th.num { text-align: right; }
  tr.ours { background: var(--ours); }
  code { font-size: .9em; }
  nav { display: flex; flex-wrap: wrap; gap: .6rem 1rem; margin: 2rem 0 1rem; }
  a { color: var(--accent); }
  footer { color: var(--muted); font-size: .85rem; border-top: 1px solid var(--line); padding-top: .75rem; }
</style>
</head>
<body>
<main>
  <h1>Context-projection arm on the Martian corpus</h1>
  <p class="lede">R-268 wired the context-economy projection into the review prompt behind an off-by-default switch. Long unchanged diff context runs collapse to one line-numbered marker; every added and removed line is copied verbatim. This page reads the pre-registered verdict from the run's own records.</p>

  <div class="grid">
    <div class="card"><span>Verdict</span><b>${esc(verdictLabel)}</b></div>
    <div class="card"><span>Shipped F1 (§297)</span><b>${pct(shipped.f1)}</b></div>
    <div class="card"><span>Projected F1</span><b>${pct(projected.f1)}</b></div>
    <div class="card"><span>Saved bytes</span><b>${num(projection.savedBytes)}</b></div>
    <div class="card"><span>Saved approx. tokens</span><b>${num(projection.savedTokens)}</b></div>
  </div>

  <p class="verdict ${esc(decision.verdict)}"><b>${esc(verdictLabel)}.</b> ${esc(decision.next)}</p>
  <ul>
${reasonItems}
  </ul>

  <h2>Emitted point, one judge on the same 50 pull requests</h2>
  <table>
    <thead><tr><th>arm</th><th class="num">comments</th><th class="num">TP / FP / FN</th><th class="num">precision</th><th class="num">recall</th><th class="num">F1</th></tr></thead>
    <tbody>
${armRow(`agentix-e · shipped (§297, run ${esc(record.runs.baseline?.id ?? '—')})`, shipped)}
${armRow(`agentix-e · context projection on (run ${esc(record.runs.arm?.id ?? '—')})`, projected, true)}
${competitor.baseline === null || competitor.baseline === undefined ? '' : armRow('open-code-review-deepseek · replayed in baseline', competitor.baseline)}
${
  competitor.arm === null || competitor.arm === undefined
    ? `<tr><th scope="row">open-code-review-deepseek · not re-bought in arm (competitor off, §300)</th><td class="num">—</td><td class="num">—</td><td class="num">—</td><td class="num">—</td><td class="num">—</td></tr>`
    : armRow('open-code-review-deepseek · replayed in arm', competitor.arm)
}
    </tbody>
  </table>

  <h2>Paired delta against the shipped point</h2>
  <table>
    <tbody>
      <tr><th scope="row">F1</th><td class="num">${signed(delta.f1)}</td></tr>
      <tr><th scope="row">precision</th><td class="num">${signed(delta.precision)}</td></tr>
      <tr><th scope="row">recall</th><td class="num">${signed(delta.recall)}</td></tr>
      <tr><th scope="row">comments</th><td class="num">${signedInt(delta.candidates)}</td></tr>
      <tr><th scope="row">true positives</th><td class="num">${signedInt(delta.truePositives)}</td></tr>
    </tbody>
  </table>

  <h2>Projection receipts</h2>
  <p>${num(projection.calls)} calls · ${num(projection.projected)} projected · ${num(projection.fallback)} fallback · ${num(projection.originalBytes)} → ${num(projection.projectedBytes)} bytes (${num(projection.savedBytes)} saved) · ${num(projection.originalTokens)} → ${num(projection.projectedTokens)} approximate tokens (${num(projection.savedTokens)} saved)</p>
  <table>
    <thead><tr><th>receipt reason</th><th class="num">calls</th></tr></thead>
    <tbody>
${reasonRows}
    </tbody>
  </table>

  <nav>
    <a href="context-economy.html">Context economy — eight invariants and the versioned corpus →</a>
    <a href="martian-defect-shape.html">Defect-shape sweep verdict →</a>
    <a href="martian-pool.html">Shipped pool curve and cap pricing →</a>
    <a href="martian-field.html">Martian field board →</a>
    <a href="capability-register.html">Capability register →</a>
  </nav>

  <footer>
    Record: <code>benchmarks/martian-context-projection-verdict.json</code> (runner <code>node scripts/martian-context-projection-verdict.mjs</code>,
    rendered by <code>scripts/martian-context-projection-page.mjs</code>; CI compares bytes with <code>--check</code>). Sources:
    <code>benchmarks/martian-field-defect-shapes.json</code> (run <code>${esc(record.runs.baseline?.id ?? '—')}</code>),
    <code>benchmarks/martian-field-context-projection.json</code> (run <code>${esc(record.runs.arm?.id ?? '—')}</code>) and
    <code>benchmarks/martian-harness-context-projection.json</code>. Pre-registration: <code>docs/EVAL-CONTRACT.md</code> §300.
  </footer>
</main>
</body>
</html>
`;
}

function main(argv) {
  const valueOf = (flag) => {
    const at = argv.indexOf(flag);
    return at < 0 ? null : argv[at + 1];
  };
  const check = argv.includes('--check');
  const from = resolve(valueOf('--from') ?? DEFAULT_RECORD);
  const out = resolve(valueOf('--out') ?? DEFAULT_OUT);
  if (!existsSync(from)) {
    process.stderr.write(
      `${from} does not exist; the context-projection page reads a verdict record.\n`,
    );
    process.exit(2);
  }
  const record = JSON.parse(readFileSync(from, 'utf8'));
  const drawn = contextProjectionPage(record);
  if (check) {
    if (!existsSync(out)) {
      process.stderr.write(`${out} does not exist; write it with --from ${from} --out ${out}\n`);
      process.exit(1);
    }
    const committed = readFileSync(out, 'utf8');
    if (committed !== drawn) {
      process.stderr.write(
        `${out} is not what ${from} draws; re-run with --out to regenerate it\n`,
      );
      process.exit(1);
    }
    return;
  }
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, drawn);
  process.stdout.write(`wrote ${out}\n`);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href)
  main(process.argv.slice(2));
