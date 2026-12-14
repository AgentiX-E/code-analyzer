#!/usr/bin/env node
/**
 * **The pre-cap pool as one clickable page, drawn from the curve record rather than beside it.**
 *
 * ```
 * node scripts/martian-pool-page.mjs --from benchmarks/martian-pool-curve.json --out docs/martian-pool.html
 * node scripts/martian-pool-page.mjs --check docs/martian-pool.html
 * ```
 *
 * Every number on the page is read from `benchmarks/martian-pool-curve.json`; `--check` re-draws it and refuses a byte
 * that differs, the same rule the board page follows. The page answers two questions the emitted-only board could not:
 * what a ranking policy would score when its top twelve are chosen from every candidate before the cap, and what raising
 * the cap itself would buy.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_RECORD = join(ROOT, 'benchmarks', 'martian-pool-curve.json');
const DEFAULT_OUT = join(ROOT, 'docs', 'martian-pool.html');

const pct = (value) => `${(Number(value) * 100).toFixed(2)}%`;
const num = (value, digits = 4) => Number(value).toFixed(digits);
const esc = (value) =>
  String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/** The page, pure over the record: a test can call this without touching disk. */
export function poolPage(record) {
  const m = record.matrix;
  const v = record.verdict;
  const shipped = v.shipped;
  const agreement = record.arms?.agreement;
  const crowded = record.arms?.crowded;
  const legacy = record.arms?.legacy;
  const shippedCurve = record.arms?.shipped?.curve ?? [];
  const ceiling = record.ceiling ?? [];
  const at = (curve, budget) => curve.find((point) => point.budget === budget) ?? null;
  const shippedAt12 = at(shippedCurve, 12);
  const ceil12 = at(ceiling, 12);
  const agreementAt12 = agreement ? at(agreement.curve, 12) : null;
  const crowdedAt12 = crowded ? at(crowded.curve, 12) : null;

  const curveRows = shippedCurve
    .map((point, index) => {
      const top = ceiling[index] ?? point;
      const crowdedPoint = crowded?.curve?.[index] ?? point;
      const agreementPoint = agreement?.curve?.[index] ?? point;
      return `<tr${point.budget === 12 ? ' class="ours"' : ''}>
        <td class="num">${String(point.budget)}</td>
        <td class="num">${String(point.emitted)}</td>
        <td class="num">${String(point.truePositives)}</td>
        <td class="num">${pct(point.f1)}</td>
        <td class="num">${pct(crowdedPoint.f1)}</td>
        <td class="num">${pct(agreementPoint.f1)}</td>
        <td class="num">${String(top.truePositives)}</td>
        <td class="num">${pct(top.f1)}</td>
      </tr>`;
    })
    .join('\n');

  const capRows = (record.capPricing ?? [])
    .map(
      (point) => `<tr>
        <td class="num">${String(point.budget)}</td>
        <td class="num">${String(point.emitted)}</td>
        <td class="num">${String(point.truePositives)}</td>
        <td class="num">${pct(point.f1)}</td>
        <td class="num">${String(point.ceilingTruePositives)}</td>
        <td class="num">${pct(point.ceilingF1)}</td>
        <td class="num">${point.publishedGain >= 0 ? '+' : ''}${num(point.publishedGain)}</td>
      </tr>`,
    )
    .join('\n');

  const policyRow = (name, arm) => {
    if (!arm) return '';
    const cut = at(arm.curve, 12);
    return `<tr${name === 'agreement' ? ' class="ours"' : ''}>
      <th scope="row"><code>${esc(name)}</code></th>
      <td><code>${esc(arm.order)}</code></td>
      <td class="num">${cut ? pct(cut.f1) : '—'}</td>
      <td class="num">${cut ? String(cut.truePositives) : '—'}</td>
      <td class="num">k=${String(arm.bestCut.budget)} · ${num(arm.bestCut.f1)}</td>
      <td class="num">${arm.gainAtBudget12 >= 0 ? '+' : ''}${num(arm.gainAtBudget12)}</td>
    </tr>`;
  };

  const bestGain = agreementAt12 ? agreementAt12.f1 - (shippedAt12?.f1 ?? 0) : 0;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Before the cap — the Martian pool re-cut at every budget</title>
<style>
  :root { --ink:#12161c; --muted:#5b6673; --line:#dfe4ea; --bg:#fbfcfd; --pass:#0d7a43; --fail:#a3231b; --ours:#2f5d9e; }
  * { box-sizing:border-box; }
  body { margin:0; padding:40px 24px 72px; background:var(--bg); color:var(--ink);
         font:15px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",Inter,Helvetica,Arial,sans-serif; }
  main { max-width:1040px; margin:0 auto; }
  h1 { font-size:26px; line-height:1.25; margin:0 0 6px; letter-spacing:-0.01em; }
  .lede { color:var(--muted); margin:0 0 28px; max-width:82ch; }
  h2 { font-size:15px; text-transform:uppercase; letter-spacing:0.08em; color:var(--muted); margin:34px 0 10px; }
  table { border-collapse:collapse; width:100%; background:#fff; border:1px solid var(--line); border-radius:10px; overflow:hidden; }
  th, td { text-align:left; padding:10px 12px; border-bottom:1px solid var(--line); vertical-align:middle; }
  thead th { font-size:12px; text-transform:uppercase; letter-spacing:0.06em; color:var(--muted); background:#f5f7fa; }
  tbody tr:last-child th, tbody tr:last-child td { border-bottom:0; }
  tr.ours { background:#f6f9ff; }
  .num { font-variant-numeric:tabular-nums; text-align:right; }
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
  <h1>Before the cap — what ranking and the twelve-comment budget are worth</h1>
  <p class="lede">
    Our review engine ranks before the per-pull-request cap, so a ranking change alters which comments are emitted.
    This record judges <b>every candidate before the cap</b> with the field's own prompt
    (<code>step3_judge_comments</code>) and <code>${esc(record.judge?.model ?? 'deepseek-chat')}</code>, then
    re-cuts the pool at every budget. <b>${String(m.poolRows)}</b> candidates, <b>${String(m.emittedRows)}</b>
    emitted and <b>${String(m.droppedRows)}</b> dropped at the cap on <b>${String(m.pullRequests)}</b> pull requests
    (<b>${String(m.cappedPullRequests)}</b> capped above twelve). Judged pairs:
    <b>${String(m.judgedPairs)}</b>; ${String(m.prs)} pull requests; ${String(m.tools)} arm(s).
  </p>

  <div class="cards">
    <div class="card"><div class="k">Shipped at the cap</div><div class="v">${pct(shipped.f1)}</div>
      <div class="k">${String(shipped.truePositives)} tp · ${String(shipped.emitted)} comments</div></div>
    <div class="card"><div class="k">Pool reachable at any cap</div><div class="v">${String(v.reachable.truePositives)} tp</div>
      <div class="k">ceiling at k=12: ${ceil12 ? pct(ceil12.f1) : '—'}</div></div>
    <div class="card"><div class="k">Corroboration order at k=12</div>
      <div class="v ${bestGain > 0 ? 'win' : 'loss'}">${agreementAt12 ? pct(agreementAt12.f1) : '—'}</div>
      <div class="k">${bestGain >= 0 ? '+' : ''}${num(bestGain)} against shipped</div></div>
    <div class="card"><div class="k">Cap pricing, k=16</div>
      <div class="v">${(() => {
        const p = (record.capPricing ?? []).find((x) => x.budget === 16);
        return p ? pct(p.f1) : '—';
      })()}</div>
      <div class="k">${(() => {
        const p = (record.capPricing ?? []).find((x) => x.budget === 16);
        return p
          ? `${p.publishedGain >= 0 ? '+' : ''}${num(p.publishedGain)} against shipped`
          : 'no budget 16 point';
      })()}</div></div>
  </div>

  <h2>Ranking policies over the same pool</h2>
  <table>
    <thead><tr><th scope="col">Policy</th><th scope="col">Order</th><th class="num" scope="col">F1 at k=12</th>
      <th class="num" scope="col">TP at k=12</th><th class="num" scope="col">Best cut</th>
      <th class="num" scope="col">Gain at k=12</th></tr></thead>
    <tbody>
      ${policyRow('shipped', record.arms?.shipped)}
      ${policyRow('crowded', crowded)}
      ${policyRow('agreement', agreement)}
      ${policyRow('legacy', legacy)}
    </tbody>
  </table>

  <h2>Curves over the pool, at every budget</h2>
  <table>
    <thead><tr><th class="num" scope="col">k per PR</th><th class="num" scope="col">Emitted</th>
      <th class="num" scope="col">TP</th><th class="num" scope="col">Shipped F1</th>
      <th class="num" scope="col">Crowded F1</th><th class="num" scope="col">Agreement F1</th>
      <th class="num" scope="col">Ceiling TP</th><th class="num" scope="col">Ceiling F1</th></tr></thead>
    <tbody>
${curveRows}
    </tbody>
  </table>

  <h2>Pricing the cap itself</h2>
  <table>
    <thead><tr><th class="num" scope="col">k per PR</th><th class="num" scope="col">Emitted</th>
      <th class="num" scope="col">TP</th><th class="num" scope="col">Shipped F1</th>
      <th class="num" scope="col">Ceiling TP</th><th class="num" scope="col">Ceiling F1</th>
      <th class="num" scope="col">Gain vs shipped k=12</th></tr></thead>
    <tbody>
${capRows || '<tr><td colspan="7">No cap points recorded.</td></tr>'}
    </tbody>
  </table>

  <nav>
    <a href="martian-generation-gap.html">Before generation — reach and misses →</a>
    <a href="martian-field.html">Martian field board →</a>
    <a href="capability-register.html">Capability register →</a>
    <a href="competitor-board.html">Competitor board →</a>
  </nav>

  <footer>
    Record: <code>${esc(record.matrix?.path ?? 'benchmarks/martian-pool-matrix.json')}</code> ·
    comparison: <code>${esc(record.comparison ?? 'none')}</code> ·
    judge <code>${esc(record.judge?.model ?? '—')}</code> at <code>${esc(record.judge?.endpoint ?? '—')}</code> ·
    measured ${esc(record.measuredAt)} ·
    shipped order reproduced from recorded keys: <b>${String(record.shippedOrderReproduced)}</b> ·
    budget 12 matches published emitted point: <b>${String(Boolean(record.arms?.shipped?.matchesShippedAtBudget12))}</b>.
    This page is derived from its record by <code>scripts/martian-pool-page.mjs</code> and checked byte for byte.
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
    process.stderr.write(`${from} does not exist; the pool page reads a pool curve record.\n`);
    process.exit(2);
  }
  const record = JSON.parse(readFileSync(from, 'utf8'));
  const drawn = poolPage(record);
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
