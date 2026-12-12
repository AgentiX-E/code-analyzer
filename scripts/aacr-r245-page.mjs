#!/usr/bin/env node
// @code-analyzer — The text selector's reading as one page, drawn from the artifact rather than typed beside it
//
//     node scripts/aacr-r245-page.mjs
//     node scripts/aacr-r245-page.mjs --check docs/aacr-r245.html
//
// **The page draws two orderings of one list, not two products.** Every bar and number is read from
// `benchmarks/aacr-text-selector.json`, which is recomputed from the committed pool by `bench:text-selector`; the CI step
// in front of it is the gate. The final row is deliberately equal, because at the list's own size a selector has nothing
// left to reject and the page draws that anchor instead of hiding it.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE = join(ROOT, 'benchmarks', 'aacr-text-selector.json');
const TARGET = join(ROOT, 'docs', 'aacr-r245.html');
const percent = (value) => `${(Number(value) * 100).toFixed(2)}%`;

export function page(reading) {
  const first = reading.points[0];
  const best = reading.points.reduce((winner, point) =>
    point.deltaF1 > winner.deltaF1 ? point : winner,
  );
  const max = Math.max(
    ...reading.points.map((point) => Math.max(point.baseline.f1, point.text.f1)),
    0.0001,
  );
  const rows = reading.points
    .map(
      (point) => `      <tr>
        <th scope="row">${String(point.volume)}</th>
        <td class="bars">
          <span class="label">shipped</span><span class="track"><span class="base" style="width:${String(Math.round((point.baseline.f1 / max) * 100))}%"></span></span><b>${percent(point.baseline.f1)}</b>
          <span class="label">text</span><span class="track"><span class="text" style="width:${String(Math.round((point.text.f1 / max) * 100))}%"></span></span><b>${percent(point.text.f1)}</b>
        </td>
        <td class="tp">${String(point.baseline.tp)} → ${String(point.text.tp)}</td>
        <td class="delta ${point.deltaF1 > 0 ? 'up' : ''}">${point.deltaF1 > 0 ? '+' : ''}${(point.deltaF1 * 100).toFixed(2)}</td>
      </tr>`,
    )
    .join('\n');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>R-245 — the comment's words are a signal</title>
<style>
  :root { color-scheme: light dark; --ink:#16181d; --paper:#fbfbfd; --muted:#5c6470; --line:#d7dbe3; --base:#8b93a1; --text:#1f6feb; --up:#0b7a53; }
  @media (prefers-color-scheme: dark) { :root { --ink:#e8eaf0; --paper:#14161a; --muted:#9aa3b2; --line:#2b2f38; --base:#6d7685; --text:#6ea8ff; --up:#54c99a; } }
  * { box-sizing:border-box; }
  body { margin:0; background:var(--paper); color:var(--ink); font:15px/1.6 ui-sans-serif,-apple-system,"Segoe UI",system-ui,sans-serif; }
  main { max-width:62rem; margin:0 auto; padding:3rem 1.5rem 5rem; }
  h1 { font-size:1.9rem; line-height:1.25; margin:0 0 .5rem; letter-spacing:-.01em; }
  h2 { font-size:1.1rem; margin:2.6rem 0 .6rem; }
  p { margin:.7rem 0; }
  .lede,.note { color:var(--muted); }
  .cards { display:grid; grid-template-columns:repeat(auto-fit,minmax(11rem,1fr)); gap:.9rem; margin:1.6rem 0; }
  .card { border:1px solid var(--line); border-radius:.7rem; padding:.9rem 1rem; }
  .card b { display:block; font-size:1.45rem; font-variant-numeric:tabular-nums; }
  .card span { color:var(--muted); font-size:.82rem; }
  table { width:100%; border-collapse:collapse; margin:1rem 0; font-variant-numeric:tabular-nums; }
  caption { text-align:left; color:var(--muted); font-size:.84rem; padding-bottom:.5rem; }
  th,td { text-align:left; padding:.55rem .6rem; border-bottom:1px solid var(--line); vertical-align:middle; }
  thead th { font-size:.78rem; text-transform:uppercase; letter-spacing:.04em; color:var(--muted); }
  .bars { min-width:24rem; }
  .label { display:inline-block; width:4.2rem; color:var(--muted); font-size:.78rem; }
  .track { display:inline-block; width:52%; height:.55rem; background:color-mix(in oklab,var(--line) 55%,transparent); border-radius:.2rem; vertical-align:middle; }
  .track span { display:block; height:100%; border-radius:.2rem; }
  .base { background:var(--base); } .text { background:var(--text); }
  .bars b { display:inline-block; width:4.2rem; text-align:right; font-size:.82rem; }
  .tp,.delta { text-align:right; white-space:nowrap; }
  .delta.up { color:var(--up); font-weight:700; }
  .note { border-left:3px solid var(--text); padding:.2rem 0 .2rem .9rem; }
  code { font:.88em ui-monospace,SFMono-Regular,Menlo,monospace; background:color-mix(in oklab,var(--line) 45%,transparent); padding:.1rem .35rem; border-radius:.25rem; }
  footer { margin-top:3rem; color:var(--muted); font-size:.84rem; border-top:1px solid var(--line); padding-top:1rem; }
</style>
</head>
<body>
<main>
  <h1>The comment's words are a signal</h1>
  <p class="lede">R-245. One list, two orderings. The text model is a Bernoulli naive-Bayes classifier over unigrams and
  bigrams, and every score is leave-one-pull-request-out: the ranked pull request never trains the model that ranks it.</p>
  <div class="cards">
    <div class="card"><b>+${(first.deltaF1 * 100).toFixed(2)}</b><span>F1 points at ${String(first.volume)} comments</span></div>
    <div class="card"><b>+${(best.deltaF1 * 100).toFixed(2)}</b><span>largest gain, at ${String(best.volume)} comments</span></div>
    <div class="card"><b>${String(reading.folds)}</b><span>held-out pull requests with findings</span></div>
    <div class="card"><b>$0</b><span>model calls; labels were already paid for</span></div>
  </div>
  <h2>The reading</h2>
  <table>
    <caption>Same ${String(reading.posted)} posted comments, same ${String(reading.goldens)} goldens, same allocator; only the ordering changes</caption>
    <thead><tr><th>volume</th><th>F1, drawn to the same scale</th><th>true positives</th><th>delta</th></tr></thead>
    <tbody>
${rows}
    </tbody>
  </table>
  <p class="note">The last row is equal on purpose. At ${String(reading.posted)} comments the whole list is emitted, so a
  selector has nothing left to reject; the anchor is evidence that the instrument is honest, not a sixth improvement.</p>
  <h2>What this is not</h2>
  <p>It is <b>not a promoted product score</b>. The model is fitted on other pull requests of the same artifact. Before it
  ships, it must be frozen on this pool and scored on a new paid artifact without refitting; a non-positive external delta
  retires it. The tests also change a held-out pull request's labels and require its own scores to stay byte-identical.</p>
  <footer>R-245, §264. Reproduce with <code>npm run bench:text-selector</code>; this page is
  <code>git diff --exit-code</code> gated against <code>benchmarks/aacr-text-selector.json</code>.</footer>
</main>
</body>
</html>
`;
}

export function main(tokens, io = { log: console.log, error: console.error }) {
  if (!existsSync(SOURCE)) {
    io.error(`no selector reading at ${SOURCE}; run npm run bench:text-selector first`);
    return 1;
  }
  const text = page(JSON.parse(readFileSync(SOURCE, 'utf8')));
  if (tokens.includes('--check')) {
    if (!existsSync(TARGET) || readFileSync(TARGET, 'utf8') !== text) {
      io.error('docs/aacr-r245.html no longer matches the selector reading; regenerate it');
      return 1;
    }
    io.log('the selector page matches the artifact');
    return 0;
  }
  writeFileSync(TARGET, text);
  io.log(`wrote docs/aacr-r245.html (${String(text.length)} bytes)`);
  return 0;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href)
  process.exitCode = main(process.argv.slice(2));

export { SOURCE, TARGET };
