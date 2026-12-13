#!/usr/bin/env node
// @code-analyzer — The three looks as one page, drawn from the artifact rather than typed beside it
//
//     node scripts/aacr-confirm-page.mjs
//     node scripts/aacr-confirm-page.mjs --check docs/aacr-confirm.html
//
// **The page draws a sequence of decisions, not a result.** Three dispatches were bought against one rule and the third
// one cleared a ceiling a third as large as the first one's; a page that showed only the run that passed would make the
// two refusals invisible, and a page that showed only the p-values would hide the arithmetic that made `0.0042` enough.
// So every row carries four numbers - the movers, `p`, the ceiling it was judged at, and the budget that ceiling spends -
// and the last panel is the budget itself, because **a family-wise correction is the one device on this page a reader
// cannot check from a single row**.
//
// Every number is read from `benchmarks/aacr-grounded-confirm.json`, which `scripts/aacr-grounded-confirm.mjs` derives from
// the three held-out artifacts. The `--check` mode is what the CI step runs beside the artifact's own `--check`.

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE = join(ROOT, 'benchmarks', 'aacr-grounded-confirm.json');
const TARGET = join(ROOT, 'docs', 'aacr-confirm.html');
const percent = (value) => `${(Number(value) * 100).toFixed(2)}%`;
const four = (value) => Number(value).toFixed(4);
const signed = (value) => `${value >= 0 ? '+' : ''}${(Number(value) * 100).toFixed(2)}`;

/**
 * **The page**, as one string, from one reading. Pure, so the test that checks it does not need a browser and the CI check
 * compares bytes rather than trusting a renderer.
 */
export function page(reading) {
  const { family, rule, record, conditions, holds, confirmedOn, pooled, records } = reading;
  // **The widest `p` on the page sets the scale**, because a bar drawn against a fixed maximum would put two refusals and
  // one clearance in the same width and the reader would have to read the numbers anyway.
  const widest = Math.max(...family.looks.map((look) => look.p), family.alpha);
  const looks = family.looks
    .map((look, at) => {
      const ceiling = Math.round((family.alpha / widest) * 100);
      const observed = Math.round((look.p / widest) * 100);
      const cleared = look.verdict;
      return `      <tr class="${cleared ? 'passes' : 'refuses'}">
        <th scope="row">${String(at + 1)}</th>
        <td class="run"><code>${look.runId}</code></td>
        <td class="num">${String(look.rows)}</td>
        <td class="num">${String(look.better)} / ${String(look.worse)}</td>
        <td class="plot">
          <span class="track"><span class="ceiling" style="width:${String(ceiling)}%"></span><span class="p" style="width:${String(observed)}%"></span></span>
          <b>${four(look.p)}</b>
        </td>
        <td class="num">${four(family.alpha)}</td>
        <td class="verdict">${cleared ? 'holds' : 'refused'}</td>
      </tr>`;
    })
    .join('\n');

  const sentences = conditions
    .map(
      (condition) => `      <tr class="${condition.passes ? 'passes' : 'refuses'}">
        <td>${condition.name}</td>
        <td class="num">${condition.value.map((value) => four(value)).join(', ')}</td>
        <td class="verdict">${condition.passes ? 'passes' : 'fails'}</td>
      </tr>`,
    )
    .join('\n');

  // **The budget, as the arithmetic a reader can redo**: `n` looks at `alpha` cost `1 - (1 - alpha)^n`, and the number the
  // rule was written against was `familyWise`. A page that printed only `alpha` would leave the divisor looking like a
  // convention.
  const spent = 1 - (1 - family.alpha) ** family.draws;
  const pct = (value) => `${(Number(value) * 100).toFixed(2)} %`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Grounded lane — three looks, one budget</title>
<style>
  :root { --ink:#12161c; --muted:#5b6673; --line:#dfe4ea; --bg:#fbfcfd; --pass:#0d7a43; --fail:#a3231b; --bar:#c8d3e0; --accent:#2f5d9e; }
  * { box-sizing:border-box; }
  body { margin:0; padding:40px 24px 72px; background:var(--bg); color:var(--ink);
         font:15px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",Inter,Helvetica,Arial,sans-serif; }
  main { max-width:1040px; margin:0 auto; }
  h1 { font-size:26px; line-height:1.25; margin:0 0 6px; letter-spacing:-0.01em; }
  .lede { color:var(--muted); margin:0 0 28px; max-width:74ch; }
  h2 { font-size:15px; text-transform:uppercase; letter-spacing:0.08em; color:var(--muted); margin:34px 0 10px; }
  table { border-collapse:collapse; width:100%; background:#fff; border:1px solid var(--line); border-radius:10px; overflow:hidden; }
  th, td { text-align:left; padding:10px 12px; border-bottom:1px solid var(--line); vertical-align:middle; }
  thead th { font-size:12px; text-transform:uppercase; letter-spacing:0.06em; color:var(--muted); background:#f5f7fa; }
  tbody tr:last-child td, tbody tr:last-child th { border-bottom:none; }
  td.num, th.num { text-align:right; font-variant-numeric:tabular-nums; white-space:nowrap; }
  .run code { font-size:12.5px; }
  .plot { min-width:260px; }
  .track { position:relative; display:block; height:14px; background:#eef1f5; border-radius:7px; overflow:hidden; }
  .track .ceiling { position:absolute; inset:0 auto 0 0; background:var(--bar); }
  .track .p { position:absolute; inset:0 auto 0 0; background:var(--accent); opacity:0.85; }
  .plot b { display:block; margin-top:4px; font-size:12.5px; color:var(--muted); font-variant-numeric:tabular-nums; }
  tr.passes .verdict { color:var(--pass); font-weight:600; }
  tr.refuses .verdict { color:var(--fail); font-weight:600; }
  .badge { display:inline-block; padding:4px 10px; border-radius:999px; font-size:12.5px; font-weight:600; }
  .badge.yes { background:#e3f4ea; color:var(--pass); }
  .badge.no { background:#fbe9e7; color:var(--fail); }
  .cards { display:grid; grid-template-columns:repeat(auto-fit,minmax(210px,1fr)); gap:12px; }
  .card { background:#fff; border:1px solid var(--line); border-radius:10px; padding:14px 16px; }
  .card .k { font-size:12px; text-transform:uppercase; letter-spacing:0.06em; color:var(--muted); }
  .card .v { font-size:22px; font-variant-numeric:tabular-nums; margin-top:4px; }
  .card .s { font-size:12.5px; color:var(--muted); margin-top:4px; }
  p.note { color:var(--muted); font-size:13.5px; max-width:78ch; }
  footer { margin-top:40px; color:var(--muted); font-size:12.5px; }
</style>
</head>
<body>
<main>
  <h1>Three looks, one budget</h1>
  <p class="lede">Run <code>${record.runId}</code> is the third dispatch bought against <code>${rule.name}</code>. It cleared
  <b>${four(family.alpha)}</b>, which is the rule's <b>${family.familyWise}</b> split across the <b>${String(family.draws)}</b>
  looks that have now been read. This page draws the sequence and the arithmetic; both are read from
  <code>benchmarks/aacr-grounded-confirm.json</code>.</p>

  <div class="cards">
    <div class="card"><div class="k">the field</div><div class="v"><span class="badge ${holds ? 'yes' : 'no'}">${confirmedOn === null ? 'not confirmed' : 'confirmed'}</span></div><div class="s">confirmedOn <code>${confirmedOn ?? 'null'}</code></div></div>
    <div class="card"><div class="k">rows nobody chose</div><div class="v">${String(record.rows)}</div><div class="s">${String(record.goldens)} goldens, budget ${String(record.budget)}</div></div>
    <div class="card"><div class="k">precision</div><div class="v">${signed(record.scoped.delta.precision)}</div><div class="s">${percent(record.base.precision)} → ${percent(record.scoped.point.precision)}</div></div>
    <div class="card"><div class="k">F1</div><div class="v">${signed(record.scoped.delta.f1)}</div><div class="s">${percent(record.base.f1)} → ${percent(record.scoped.point.f1)}</div></div>
    <div class="card"><div class="k">comments spent</div><div class="v">${String(record.removed.comments)}</div><div class="s">${String(record.exemptKept.comments)} kept by the exemption</div></div>
  </div>

  <h2>Every look, at the ceiling the family had</h2>
  <table>
    <thead><tr><th>#</th><th>run</th><th class="num">rows</th><th class="num">better / worse</th><th>p against the ceiling</th><th class="num">ceiling</th><th>verdict</th></tr></thead>
    <tbody>
${looks}
    </tbody>
  </table>
  <p class="note">The bar behind each row is the ceiling and the bar in front of it is the dispatch's own <code>p</code>. The first
  two dispatches are refusals at <b>${four(family.alpha)}</b> as well as at <b>${family.familyWise}</b> - the correction cost the
  campaign nothing it had already won - and the family closed on look <b>${String(family.closedAt)}</b>, so a fourth dispatch is a
  new family and the construction refuses one.</p>

  <h2>The four sentences, on the dispatch that answered</h2>
  <table>
    <thead><tr><th>condition</th><th class="num">value</th><th>verdict</th></tr></thead>
    <tbody>
${sentences}
    </tbody>
  </table>

  <h2>What the ceiling is</h2>
  <div class="cards">
    <div class="card"><div class="k">rule's budget</div><div class="v">${String(family.familyWise)}</div><div class="s">the ceiling one look may use</div></div>
    <div class="card"><div class="k">looks read</div><div class="v">${String(family.draws)}</div><div class="s">${String(records.length)} dispatches on file</div></div>
    <div class="card"><div class="k">per look</div><div class="v">${four(family.alpha)}</div><div class="s">${family.familyWise} / ${String(family.draws)}</div></div>
    <div class="card"><div class="k">spent at that rate</div><div class="v">${pct(spent)}</div><div class="s">1 − (1 − ${four(family.alpha)})^${String(family.draws)}</div></div>
  </div>
  <p class="note">Three reads at a flat <b>${family.familyWise}</b> would spend <b>${pct(1 - (1 - family.familyWise) ** family.draws)}</b>
  of a family budget on one rule, which is why the divisor exists. <b>The pooled figure below is a sensitivity and not a verdict</b>:
  it cannot fill <code>confirmedOn</code>, because it contains the records that chose the rule.</p>

  <h2>The sensitivity, for a reader who wants the effect at the pool's resolution</h2>
  <div class="cards">
    <div class="card"><div class="k">pooled rows</div><div class="v">${String(pooled.rows)}</div><div class="s">${String(pooled.better)} better / ${String(pooled.worse)} worse</div></div>
    <div class="card"><div class="k">pooled p</div><div class="v">${four(pooled.p)}</div><div class="s">${pooled.holds ? 'clears the four sentences' : 'does not clear them'} - and still cannot decide</div></div>
  </div>

  <footer>Drawn from <code>benchmarks/aacr-grounded-confirm.json</code>, which
  <code>node scripts/aacr-grounded-confirm.mjs</code> derives from the three held-out artifacts. The page buys nothing: no model
  call, no secret, no network.</footer>
</main>
</body>
</html>
`;
}

function main() {
  const args = process.argv.slice(2);
  const reading = JSON.parse(readFileSync(SOURCE, 'utf8'));
  const rendered = page(reading);
  const at = args.indexOf('--check');
  if (at !== -1) {
    const target = args[at + 1] ?? TARGET;
    if (readFileSync(target, 'utf8') !== rendered)
      throw new Error(`${target} is not what the artifact draws, so the page is stale`);
    process.stdout.write(`${target} is what the artifact draws\n`);
    return;
  }
  writeFileSync(TARGET, rendered);
  process.stdout.write(`wrote ${TARGET}\n`);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href)
  main();
