#!/usr/bin/env node
/**
 * **The defect-shape sweep verdict as one clickable page, drawn from its record rather than beside it.**
 *
 * ```
 * node scripts/martian-defect-shape-page.mjs --from benchmarks/martian-defect-shape-verdict.json --out docs/martian-defect-shape.html
 * node scripts/martian-defect-shape-page.mjs --check docs/martian-defect-shape.html
 * ```
 *
 * Every number on the page is read from the verdict record; `--check` re-draws it and refuses a byte that differs. The
 * page answers the question R-265 left open: whether one shared `DEFECT-SHAPE SWEEP` paragraph inside the five shipped
 * lanes widens what the reviewer reaches without displacing the emitted point on the same fifty pull requests and judge.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_RECORD = join(ROOT, 'benchmarks', 'martian-defect-shape-verdict.json');
const DEFAULT_OUT = join(ROOT, 'docs', 'martian-defect-shape.html');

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

function reachRow(label, cov) {
  return `<tr>
        <th scope="row">${label}</th>
        <td class="num">${num(cov.poolRows)}</td>
        <td class="num">${num(cov.emittedRows)}</td>
        <td class="num">${num(cov.poolReachable)}</td>
        <td class="num">${num(cov.emittedReachable)}</td>
        <td class="num">${num(cov.poolScored)}</td>
        <td class="num">${num(cov.emittedScored)}</td>
        <td class="num">${num(cov.cappedOnly)}</td>
      </tr>`;
}

function partitionRow(label, part) {
  return `<tr>
        <th scope="row">${label}</th>
        <td class="num">${num(part.both)}</td>
        <td class="num">${num(part.oursOnly)}</td>
        <td class="num">${num(part.competitorOnly)}</td>
        <td class="num">${num(part.neither)}</td>
      </tr>`;
}

/** The page, pure over the record: a test can call this without touching disk. */
export function defectShapePage(record) {
  const shipped = record.arms.shipped;
  const sweep = record.arms.sweep;
  const competitor = record.arms.competitor;
  const delta = record.delta;
  const coverage = record.coverage;
  const decision = record.decision;
  const verdictLabel =
    decision.verdict === 'accept'
      ? 'Accepted'
      : decision.verdict === 'reject'
        ? 'Rejected'
        : 'Tied';

  const laneRows = (record.lanes ?? [])
    .map(
      (lane) => `<tr>
        <th scope="row"><code>${esc(lane.lane)}</code></th>
        <td class="num">${num(lane.poolRows)}</td>
        <td class="num">${num(lane.emittedRows)}</td>
        <td class="num">${num(lane.poolReachable)}</td>
        <td class="num">${num(lane.poolScored)}</td>
        <td class="num">${num(lane.emittedScored)}</td>
        <td class="num">${num(lane.exclusivePool)}</td>
      </tr>`,
    )
    .join('\n');

  const categoryRows = (record.categories ?? [])
    .map(
      (entry) => `<tr>
        <th scope="row"><code>${esc(entry.category)}</code></th>
        <td class="num">${num(entry.goldens)}</td>
        <td class="num">${num(entry.both)}</td>
        <td class="num">${num(entry.oursOnly)}</td>
        <td class="num">${num(entry.competitorOnly)}</td>
        <td class="num">${num(entry.neither)}</td>
      </tr>`,
    )
    .join('\n');

  const reasonItems = decision.reasons.map((reason) => `<li>${esc(reason)}</li>`).join('\n');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>The defect-shape sweep inside the five shipped lanes, priced</title>
<style>
  :root { --ink:#12161c; --muted:#5b6673; --line:#dfe4ea; --bg:#fbfcfd; --pass:#0d7a43; --fail:#a3231b; --ours:#2f5d9e; }
  * { box-sizing:border-box; }
  body { margin:0; padding:40px 24px 72px; background:var(--bg); color:var(--ink);
         font:15px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",Inter,Helvetica,Arial,sans-serif; }
  main { max-width:1080px; margin:0 auto; }
  h1 { font-size:26px; line-height:1.25; margin:0 0 6px; letter-spacing:-0.01em; }
  .lede { color:var(--muted); margin:0 0 28px; max-width:88ch; }
  h2 { font-size:15px; text-transform:uppercase; letter-spacing:0.08em; color:var(--muted); margin:34px 0 10px; }
  table { border-collapse:collapse; width:100%; background:#fff; border:1px solid var(--line); border-radius:10px; overflow:hidden; }
  th, td { text-align:left; padding:10px 12px; border-bottom:1px solid var(--line); vertical-align:top; }
  thead th { font-size:12px; text-transform:uppercase; letter-spacing:0.06em; color:var(--muted); background:#f5f7fa; }
  tbody tr:last-child th, tbody tr:last-child td { border-bottom:0; }
  tr.ours { background:#f6f9ff; }
  .num { font-variant-numeric:tabular-nums; text-align:right; white-space:nowrap; }
  .cards { display:grid; grid-template-columns:repeat(auto-fit,minmax(220px,1fr)); gap:12px; margin-top:20px; }
  .card { background:#fff; border:1px solid var(--line); border-radius:10px; padding:14px 16px; }
  .card .k { font-size:12px; text-transform:uppercase; letter-spacing:0.06em; color:var(--muted); }
  .card .v { font-size:22px; font-variant-numeric:tabular-nums; margin-top:2px; }
  .card .v.win { color:var(--pass); }
  .card .v.loss { color:var(--fail); }
  .verdict { border:1px solid var(--line); border-left:4px solid var(--fail); background:#fff; border-radius:10px; padding:16px 18px; margin:18px 0 8px; }
  ul { margin:10px 0 0; padding-left:20px; }
  code { font-size:13px; }
  nav { margin:24px 0 0; display:flex; flex-wrap:wrap; gap:10px 18px; font-size:14px; }
  nav a { color:var(--ours); text-decoration:none; }
  footer { margin-top:36px; color:var(--muted); font-size:13px; }
</style>
</head>
<body>
<main>
  <h1>The defect-shape sweep, priced: the shipped five lanes against the same five with one shared sweep</h1>
  <p class="lede">
    One corpus, one judge, one model: <b>${num(record.corpus.pullRequests)} pull requests</b> and
    <b>${num(record.corpus.goldens)} golden review comments</b>, scored with
    <code>${esc(record.judge?.model ?? 'deepseek-chat')}</code> behind both reviewers and judge. The baseline is the
    R-263 confirmation (<code>defectShapes: off</code>, the shipped prompt); the candidate turns
    <code>defectShapes: on</code> — one shared <code>DEFECT-SHAPE SWEEP</code> paragraph prepended to every lane's
    selection contract, same five calls, same twelve-comment cap — against the decision table R-266 registered before
    the run.
  </p>

  <div class="cards">
    <div class="card"><div class="k">Verdict</div><div class="v ${decision.verdict === 'accept' ? 'win' : decision.verdict === 'reject' ? 'loss' : ''}">${esc(verdictLabel)}</div></div>
    <div class="card"><div class="k">Emitted F1 delta</div><div class="v ${delta.f1 >= 0 ? 'win' : 'loss'}">${signed(delta.f1)}</div></div>
    <div class="card"><div class="k">Pool reach</div><div class="v ${delta.poolReachable >= 0 ? 'win' : 'loss'}">${signedInt(delta.poolReachable)}</div></div>
    <div class="card"><div class="k">Comments</div><div class="v">${signedInt(delta.candidates)}</div></div>
  </div>

  <div class="verdict">
    <p><b>${esc(verdictLabel)}</b> — registered table: accept at F1 ≥ ${record.table.acceptF1.toFixed(4)} with pool reach
    above ${num(record.table.baselinePoolReach)}; reject at F1 ≤ ${record.table.rejectF1.toFixed(4)} or no gain with
    reach ≤ ${num(record.table.baselinePoolReach)}; tie between.</p>
    <ul>
${reasonItems}
    </ul>
    <p><b>Next:</b> ${esc(decision.next)}.</p>
  </div>

  <h2>The three arms</h2>
  <table>
    <thead>
      <tr><th scope="col">Arm</th><th class="num" scope="col">Comments</th><th class="num" scope="col">TP / FP / FN</th>
      <th class="num" scope="col">Precision</th><th class="num" scope="col">Recall</th><th class="num" scope="col">F1</th></tr>
    </thead>
    <tbody>
${armRow('agentix-e · <code>defectShapes: off</code> (R-263 shipped prompt)', shipped)}
${armRow('agentix-e · <code>defectShapes: on</code> (R-266 sweep)', sweep, true)}
${armRow('<code>open-code-review-deepseek</code> · replayed in the sweep run', competitor.sweep)}
${armRow('<code>open-code-review-deepseek</code> · replayed in the shipped run', competitor.baseline)}
    </tbody>
  </table>

  <h2>What each pool reaches before the cap</h2>
  <table>
    <thead>
      <tr><th scope="col">Arm</th><th class="num" scope="col">Pool rows</th><th class="num" scope="col">Emitted rows</th>
      <th class="num" scope="col">Pool reachable</th><th class="num" scope="col">Emitted reachable</th>
      <th class="num" scope="col">Pool scored</th><th class="num" scope="col">Emitted scored</th><th class="num" scope="col">Capped only</th></tr>
    </thead>
    <tbody>
${reachRow('<code>defectShapes: off</code>', coverage.shipped)}
${reachRow('<code>defectShapes: on</code>', coverage.sweep)}
    </tbody>
  </table>

  <h2>The partition of the ${num(record.corpus.goldens)} goldens</h2>
  <table>
    <thead>
      <tr><th scope="col">Reviewer</th><th class="num" scope="col">Both</th><th class="num" scope="col">Ours only</th>
      <th class="num" scope="col">Competitor only</th><th class="num" scope="col">Neither</th></tr>
    </thead>
    <tbody>
${partitionRow('<code>defectShapes: off</code>', coverage.partition.shipped)}
${partitionRow('<code>defectShapes: on</code>', coverage.partition.sweep)}
    </tbody>
  </table>

  <h2>What each lane of the swept arm reached</h2>
  <table>
    <thead>
      <tr><th scope="col">Lane</th><th class="num" scope="col">Pool rows</th><th class="num" scope="col">Emitted rows</th>
      <th class="num" scope="col">Pool reachable</th><th class="num" scope="col">Pool scored</th>
      <th class="num" scope="col">Emitted scored</th><th class="num" scope="col">Exclusive pool</th></tr>
    </thead>
    <tbody>
${laneRows}
    </tbody>
  </table>

  <h2>Goldens by the corpus's own category (swept arm)</h2>
  <table>
    <thead>
      <tr><th scope="col">Category</th><th class="num" scope="col">Goldens</th><th class="num" scope="col">Both</th>
      <th class="num" scope="col">Ours only</th><th class="num" scope="col">Competitor only</th><th class="num" scope="col">Neither</th></tr>
    </thead>
    <tbody>
${categoryRows}
    </tbody>
  </table>

  <nav>
    <a href="martian-defect-shape-generation-gap.html">Swept arm — full generation gap →</a>
    <a href="martian-pool.html">Shipped pool curve and cap pricing →</a>
    <a href="martian-generation-gap.html">Shipped generation gap →</a>
    <a href="martian-wide-lane.html">Wide lane set verdict →</a>
    <a href="martian-field.html">Martian field board →</a>
    <a href="capability-register.html">Capability register →</a>
    <a href="competitor-board.html">Competitor board →</a>
  </nav>

  <footer>
    Record: <code>benchmarks/martian-defect-shape-verdict.json</code> (runner <code>node scripts/martian-defect-shape-verdict.mjs</code>,
    rendered by <code>scripts/martian-defect-shape-page.mjs</code>; CI compares bytes with <code>--check</code>). Sources:
    <code>benchmarks/martian-field-shipped-pool.json</code> (run <code>${esc(record.runs.baseline?.id ?? '—')}</code>),
    <code>benchmarks/martian-field-defect-shapes.json</code> (run <code>${esc(record.runs.sweep?.id ?? '—')}</code>),
    <code>benchmarks/martian-generation-gap.json</code> and <code>benchmarks/martian-defect-shape-generation-gap.json</code>.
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
    process.stderr.write(`${from} does not exist; the defect-shape page reads a verdict record.\n`);
    process.exit(2);
  }
  const record = JSON.parse(readFileSync(from, 'utf8'));
  const drawn = defectShapePage(record);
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
