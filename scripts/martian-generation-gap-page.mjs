#!/usr/bin/env node
/**
 * **The generation gap as one clickable page, drawn from the gap record rather than beside it.**
 *
 * ```
 * node scripts/martian-generation-gap-page.mjs --from benchmarks/martian-generation-gap.json --out docs/martian-generation-gap.html
 * node scripts/martian-generation-gap-page.mjs --check docs/martian-generation-gap.html
 * ```
 *
 * Every number on the page is read from `benchmarks/martian-generation-gap.json`; `--check` re-draws it and refuses a
 * byte that differs, the same rule the board and pool pages follow. The page answers the question the pool curve left:
 * which goldens can each reviewer's pool reach at all, what does each lane contribute, and which shapes only the
 * competitor or neither reviewer reaches.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_RECORD = join(ROOT, 'benchmarks', 'martian-generation-gap.json');
const DEFAULT_OUT = join(ROOT, 'docs', 'martian-generation-gap.html');

const num = (value) => String(value ?? 0);
const esc = (value) =>
  String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/** The page, pure over the record: a test can call this without touching disk. */
export function generationGapPage(record) {
  const corpus = record.corpus;
  const coverage = record.coverage;
  const partition = coverage.partition;
  const repositories = record.repositories ?? [];
  const categories = record.categories ?? [];
  const lanes = record.lanes ?? [];
  const competitorOnly = record.misses?.competitorOnly ?? [];
  const neither = record.misses?.neither ?? [];

  const repositoryRows = repositories
    .map(
      (entry) => `<tr>
        <th scope="row"><code>${esc(entry.repository)}</code></th>
        <td class="num">${num(entry.goldens)}</td>
        <td class="num">${num(entry.oursPoolReachable)}</td>
        <td class="num">${num(entry.competitorPoolReachable)}</td>
        <td class="num">${num(entry.both)}</td>
        <td class="num">${num(entry.oursOnly)}</td>
        <td class="num">${num(entry.competitorOnly)}</td>
        <td class="num">${num(entry.neither)}</td>
      </tr>`,
    )
    .join('\n');

  const laneRows = lanes
    .map(
      (lane) => `<tr${lane.exclusivePool > 0 && lane.emittedScored > 0 ? ' class="ours"' : ''}>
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

  const categoryRows = categories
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

  const missRows = (items) =>
    items.length === 0
      ? '<tr><td colspan="5">None.</td></tr>'
      : items
          .map(
            (miss) => `<tr>
        <td><code>${esc(miss.repository)}</code></td>
        <td class="num">${num(miss.index)}</td>
        <td><code>${esc(miss.category)}</code></td>
        <td>${esc(miss.severity)}</td>
        <td>${esc(miss.text)}</td>
      </tr>`,
          )
          .join('\n');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Before generation — the goldens each pool reaches and the shapes left over</title>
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
  .cards { display:grid; grid-template-columns:repeat(auto-fit,minmax(210px,1fr)); gap:12px; }
  .card { background:#fff; border:1px solid var(--line); border-radius:10px; padding:14px 16px; }
  .card .k { font-size:12px; text-transform:uppercase; letter-spacing:0.06em; color:var(--muted); }
  .card .v { font-size:22px; font-variant-numeric:tabular-nums; margin-top:2px; }
  .card .v.win { color:var(--pass); }
  .card .v.loss { color:var(--fail); }
  code { font-size:13px; }
  nav { margin-top:26px; font-size:13px; color:var(--muted); }
  nav a { color:var(--ours); text-decoration:none; margin-right:14px; }
  footer { margin-top:36px; color:var(--muted); font-size:13px; }
  footer a { color:var(--ours); }
</style>
</head>
<body>
<main>
  <h1>Before generation — which goldens each reviewer can reach, and what is left over</h1>
  <p class="lede">
    Every candidate in the pre-cap pool was judged against the same reference goldens the field board scores. A golden is
    <b>reachable</b> when at least one candidate of an arm's pool matched it, and <b>scored</b> when the maximum matching
    over that arm's emitted comments credits it. This record reads that partition over <b>${num(corpus.pullRequests)}</b>
    pull requests carrying <b>${num(corpus.goldens)}</b> goldens with one judge
    (<code>${esc(record.judge?.model ?? 'deepseek-chat')}</code>, <code>step3_judge_comments</code>), groups the misses by
    the category and severity the corpus itself assigns, and attributes our pool and emission credit to the lane each
    matching comment came from.
  </p>

  <div class="cards">
    <div class="card"><div class="k">Reference goldens</div><div class="v">${num(corpus.goldens)}</div>
      <div class="k">${num(corpus.pullRequests)} pull requests</div></div>
    <div class="card"><div class="k">Ours, pool reachable</div><div class="v">${num(coverage.ours.poolReachable)}</div>
      <div class="k">${num(coverage.ours.emittedScored)} scored from ${num(coverage.ours.emittedRows)} emitted · ${num(coverage.ours.cappedOnly)} capped-only</div></div>
    <div class="card"><div class="k">Competitor, pool reachable</div><div class="v">${num(coverage.competitor.poolReachable)}</div>
      <div class="k">${num(coverage.competitor.emittedScored)} scored from ${num(coverage.competitor.emittedRows)} emitted</div></div>
    <div class="card"><div class="k">Competitor-only / neither</div>
      <div class="v loss">${num(partition.competitorOnly)} / ${num(partition.neither)}</div>
      <div class="k">both ${num(partition.both)} · ours-only ${num(partition.oursOnly)}</div></div>
  </div>

  <h2>Partition of the goldens</h2>
  <table>
    <thead><tr><th scope="col">Partition</th><th class="num" scope="col">Goldens</th><th scope="col">Meaning</th></tr></thead>
    <tbody>
      <tr><th scope="row">Both</th><td class="num">${num(partition.both)}</td><td>Reached by at least one candidate in both pools.</td></tr>
      <tr><th scope="row">Ours only</th><td class="num">${num(partition.oursOnly)}</td><td>Reached by our pool, not by the competitor's comments.</td></tr>
      <tr><th scope="row">Competitor only</th><td class="num">${num(partition.competitorOnly)}</td><td>Reached by the competitor, not by any candidate our lanes produced.</td></tr>
      <tr><th scope="row">Neither</th><td class="num">${num(partition.neither)}</td><td>Reached by neither reviewer.</td></tr>
    </tbody>
  </table>

  <h2>By repository</h2>
  <table>
    <thead><tr><th scope="col">Repository</th><th class="num" scope="col">Goldens</th>
      <th class="num" scope="col">Ours pool</th><th class="num" scope="col">Competitor pool</th>
      <th class="num" scope="col">Both</th><th class="num" scope="col">Ours only</th>
      <th class="num" scope="col">Competitor only</th><th class="num" scope="col">Neither</th></tr></thead>
    <tbody>
${repositoryRows || '<tr><td colspan="8">No repositories recorded.</td></tr>'}
    </tbody>
  </table>

  <h2>Our lanes over the pool</h2>
  <table>
    <thead><tr><th scope="col">Lane</th><th class="num" scope="col">Pool rows</th>
      <th class="num" scope="col">Emitted rows</th><th class="num" scope="col">Reachable</th>
      <th class="num" scope="col">Pool scored</th><th class="num" scope="col">Emitted scored</th>
      <th class="num" scope="col">Exclusive pool</th></tr></thead>
    <tbody>
${laneRows || '<tr><td colspan="7">No lanes recorded.</td></tr>'}
    </tbody>
  </table>

  <h2>By the corpus's own category</h2>
  <table>
    <thead><tr><th scope="col">Category</th><th class="num" scope="col">Goldens</th>
      <th class="num" scope="col">Both</th><th class="num" scope="col">Ours only</th>
      <th class="num" scope="col">Competitor only</th><th class="num" scope="col">Neither</th></tr></thead>
    <tbody>
${categoryRows || '<tr><td colspan="6">No categories recorded.</td></tr>'}
    </tbody>
  </table>

  <h2>What only the competitor reaches (${num(competitorOnly.length)})</h2>
  <table>
    <thead><tr><th scope="col">Repository</th><th class="num" scope="col">Golden</th>
      <th scope="col">Category</th><th scope="col">Severity</th><th scope="col">Reference comment</th></tr></thead>
    <tbody>
${missRows(competitorOnly)}
    </tbody>
  </table>

  <h2>What neither reaches (${num(neither.length)})</h2>
  <table>
    <thead><tr><th scope="col">Repository</th><th class="num" scope="col">Golden</th>
      <th scope="col">Category</th><th scope="col">Severity</th><th scope="col">Reference comment</th></tr></thead>
    <tbody>
${missRows(neither)}
    </tbody>
  </table>

  <nav>
    <a href="martian-pool.html">Before the cap — pool curve and cap pricing →</a>
    <a href="martian-field.html">Martian field board →</a>
    <a href="capability-register.html">Capability register →</a>
    <a href="competitor-board.html">Competitor board →</a>
  </nav>

  <footer>
    Record: <code>${esc(record.matrix?.path ?? 'benchmarks/martian-pool-matrix.json')}</code> ·
    golden corpus: <code>${esc(record.goldens?.path ?? '—')}</code> (${num(record.goldens?.files)} files) ·
    tools: <code>${esc(record.tools?.ours ?? '—')}</code> against <code>${esc(record.tools?.competitor ?? '—')}</code> ·
    measured ${esc(record.measuredAt)}.
    Goldens are partitioned by the corpus's own <code>category</code> and <code>severity</code> fields; lane credit is
    attributed through the same maximum matching as the published score. This page is derived from its record by
    <code>scripts/martian-generation-gap-page.mjs</code> and checked byte for byte.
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
    process.stderr.write(`${from} does not exist; the gap page reads a generation gap record.\n`);
    process.exit(2);
  }
  const record = JSON.parse(readFileSync(from, 'utf8'));
  const drawn = generationGapPage(record);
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
