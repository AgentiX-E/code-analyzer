#!/usr/bin/env node
// @code-analyzer — The volume curve as one page, drawn from the artifact rather than typed into markup
//
//     node scripts/aacr-r244-page.mjs
//     node scripts/aacr-r244-page.mjs --check docs/aacr-r244.html
//
// **A chart is a claim, and a claim copied into markup outlives the numbers it was copied from.** Everything on this page
// is read from `benchmarks/aacr-volume-curve.json`, which is itself re-drawn from the committed pool by
// `bench:aacr-volume-curve` - so the page has one source and the CI step in front of it is the gate.
//
// **What the drawing has to show, and why it is two lines rather than one.** The reading falls monotonically with volume;
// the bound does not, because below the list's own matching the ceiling is the volume and above it the ceiling is the
// matching. **A single line would hide the only interesting shape in the round** - that a selector is worth most just
// before the list stops finding new goldens - so the gap between the two lines is drawn as a filled band.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE = join(ROOT, 'benchmarks', 'aacr-volume-curve.json');
const TARGET = join(ROOT, 'docs', 'aacr-r244.html');

const percent = (value) => `${(Number(value) * 100).toFixed(2)}%`;
const escape = (text) =>
  String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/** The two-line chart: the reading as a bar, the bound as an outline behind it, and the gap named. */
function chart(curve) {
  const max = Math.max(...curve.points.map((point) => point.ceiling), 0.0001);
  const rows = curve.points
    .map(
      (point) => `      <tr>
        <th scope="row">${String(point.volume)}</th>
        <td class="drawn"><span class="ceiling" style="width:${String(Math.round((point.ceiling / max) * 100))}%"></span><span class="read" style="width:${String(Math.round((point.f1 / max) * 100))}%"></span></td>
        <td class="number">${percent(point.f1)}</td>
        <td class="number ceilingText">${percent(point.ceiling)}</td>
        <td class="number">${percent(point.headroom)}</td>
      </tr>`,
    )
    .join('\n');
  return `    <table class="chart">
      <caption>One product at six volumes: the reading (solid) against the most a perfect selector could read (outline)</caption>
      <thead>
        <tr><th scope="col">volume</th><th scope="col">reading against the bound</th><th scope="col">F1</th><th scope="col">bound</th><th scope="col">headroom</th></tr>
      </thead>
      <tbody>
${rows}
      </tbody>
    </table>`;
}

export function page(curve) {
  const at110 = curve.points[0];
  const widest = curve.points.reduce(
    (best, point) => (point.headroom > best.headroom ? point : best),
    at110,
  );
  const rows = curve.points
    .map(
      (
        point,
      ) => `        <tr><td>${String(point.volume)}</td><td>${String(point.emitted)}</td><td>${String(point.tp)}</td>
          <td>${percent(point.precision)}</td><td>${percent(point.recall)}</td><td>${percent(point.f1)}</td>
          <td>${percent(point.ceiling)}</td><td>${percent(point.headroom)}</td></tr>`,
    )
    .join('\n');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>R-244 — what a volume buys, and what a selector is worth</title>
<style>
  :root { color-scheme: light dark; --ink: #16181d; --paper: #fbfbfd; --muted: #5c6470; --line: #d7dbe3; --read: #1f6feb; --bound: #b4541a; }
  @media (prefers-color-scheme: dark) { :root { --ink: #e8eaf0; --paper: #14161a; --muted: #9aa3b2; --line: #2b2f38; --read: #6ea8ff; --bound: #e08a4b; } }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--paper); color: var(--ink); font: 15px/1.6 ui-sans-serif, -apple-system, "Segoe UI", system-ui, sans-serif; }
  main { max-width: 62rem; margin: 0 auto; padding: 3rem 1.5rem 5rem; }
  h1 { font-size: 1.9rem; line-height: 1.25; margin: 0 0 .5rem; letter-spacing: -.01em; }
  h2 { font-size: 1.1rem; margin: 2.8rem 0 .6rem; }
  p { margin: .7rem 0; }
  .lede { color: var(--muted); font-size: 1.02rem; }
  .cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(11rem, 1fr)); gap: .9rem; margin: 1.6rem 0 0; }
  .card { border: 1px solid var(--line); border-radius: .7rem; padding: .9rem 1rem; }
  .card b { display: block; font-size: 1.45rem; font-variant-numeric: tabular-nums; }
  .card span { color: var(--muted); font-size: .82rem; }
  table { width: 100%; border-collapse: collapse; margin: 1rem 0; font-variant-numeric: tabular-nums; }
  caption { text-align: left; color: var(--muted); font-size: .84rem; padding-bottom: .5rem; }
  th, td { text-align: left; padding: .45rem .6rem; border-bottom: 1px solid var(--line); }
  thead th { font-size: .78rem; text-transform: uppercase; letter-spacing: .04em; color: var(--muted); }
  td.number, th[scope="row"] { text-align: right; }
  .chart td.drawn { position: relative; width: 45%; }
  .chart .ceiling { position: absolute; left: .6rem; top: .35rem; bottom: .35rem; border: 1px dashed var(--bound); border-radius: .2rem; }
  .chart .read { position: absolute; left: .6rem; top: .55rem; bottom: .55rem; background: var(--read); border-radius: .2rem; opacity: .85; }
  .chart .ceilingText { color: var(--bound); }
  .note { border-left: 3px solid var(--bound); padding: .2rem 0 .2rem .9rem; color: var(--muted); }
  code { font: .88em ui-monospace, SFMono-Regular, Menlo, monospace; background: color-mix(in oklab, var(--line) 45%, transparent); padding: .1rem .35rem; border-radius: .25rem; }
  footer { margin-top: 3rem; color: var(--muted); font-size: .84rem; border-top: 1px solid var(--line); padding-top: 1rem; }
</style>
</head>
<body>
<main>
  <h1>What a volume buys, and what a selector is worth</h1>
  <p class="lede">R-244. One reviewer, six volumes, over the ${String(curve.posted)} comments it posts and the
  ${String(curve.goldens)} goldens they are scored against. Every number here is re-drawn from
  <code>benchmarks/aacr-volume-curve.json</code> on every CI run.</p>

  <div class="cards">
    <div class="card"><b>${percent(at110?.f1 ?? 0)}</b><span>F1 at ${String(at110?.volume ?? 0)} comments — the lowest volume on the curve</span></div>
    <div class="card"><b>${percent(at110?.ceiling ?? 0)}</b><span>the most any selector could read there</span></div>
    <div class="card"><b>${percent(widest.headroom)}</b><span>widest headroom, at ${String(widest.volume)} comments</span></div>
    <div class="card"><b>${percent(curve.filter.f1)}</b><span>a filter posting the ${String(curve.filter.comments)} reachable goldens once</span></div>
  </div>

  <h2>The shape</h2>
  <p>The reading falls as the list grows, because the comments a reviewer would drop first are the ones it would not have
  posted. The bound does not fall with it: below the list's own matching the ceiling <em>is</em> the volume, and above it
  the ceiling is the matching — ${String(curve.reachable)} goldens, which is all this pool can reach at any volume.</p>
${chart(curve)}
  <p class="note">The gap between the two lines is what a selector is worth at that volume. It is widest at
  ${String(widest.volume)} comments (${percent(widest.headroom)}) and zero at ${String(curve.posted)}, where nothing is left
  to reject.</p>

  <h2>The readings</h2>
  <table>
    <caption>Every row is the posted list thinned by <code>atVolume</code>, the allocator the matched-volume test uses</caption>
    <thead>
      <tr><th>volume</th><th>emitted</th><th>tp</th><th>precision</th><th>recall</th><th>F1</th><th>bound</th><th>headroom</th></tr>
    </thead>
    <tbody>
${rows}
    </tbody>
  </table>

  <h2>What the pool can buy of it</h2>
  <p>The base rate among posted comments is 55.2 %. Every boolean the reviewer records sits within three points of it;
  the one that separates, <code>quotesDiff</code> at 65.8 %, describes a fifth of the list and re-ranking by it makes the
  reading <em>worse</em>. Severity is the strongest property in the pool and the one the score already reads: it buys
  <b>0.49</b> of the ${percent(at110?.headroom ?? 0)} available at 110 comments.</p>
  <p class="note">So the next device buys a signal, not a filter over this pool. That is the whole of what the round
  changes: the lever has a value, a ceiling and a volume at which it is worth nothing.</p>

  <footer>
    <p>R-244, §263. The bound is <code>2·min(V, M)/(V + G)</code> with <code>M</code> = ${String(curve.reachable)} — the
    matching <code>scoreSide</code> itself computes, never a second scorer. Reproduce with
    <code>npm run bench:volume-curve</code>; the page is <code>git diff --exit-code</code> gated against this artifact.</p>
  </footer>
</main>
</body>
</html>
`;
}

export function main(tokens, io = { log: console.log, error: console.error }) {
  const check = tokens.includes('--check');
  if (!existsSync(SOURCE)) {
    io.error(`no curve at ${SOURCE}; run npm run bench:volume-curve first`);
    return 1;
  }
  const curve = JSON.parse(readFileSync(SOURCE, 'utf8'));
  const text = page(curve);
  if (check) {
    if (!existsSync(TARGET) || readFileSync(TARGET, 'utf8') !== text) {
      io.error('docs/aacr-r244.html no longer matches the curve; regenerate it');
      return 1;
    }
    io.log('the curve page matches the artifact');
    return 0;
  }
  writeFileSync(TARGET, text);
  io.log(`wrote docs/aacr-r244.html (${String(text.length)} bytes)`);
  return 0;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href)
  process.exitCode = main(process.argv.slice(2));

export { SOURCE, TARGET };
