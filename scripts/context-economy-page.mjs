#!/usr/bin/env node
/**
 * **The context-economy conformance record as one clickable page, drawn from the record rather than beside it.**
 *
 * ```
 * node scripts/context-economy-page.mjs --from benchmarks/context-economy-conformance.json --out docs/context-economy.html
 * node scripts/context-economy-page.mjs --check
 * ```
 *
 * Every number on the page is read from the conformance record; `--check` re-draws the page and refuses a byte that
 * differs. The page states the eight invariants borrowed from TokenWise's tested architecture contract and shows
 * which corpus case proves each one, including every conservative fallback reason.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_RECORD = join(ROOT, 'benchmarks', 'context-economy-conformance.json');
const DEFAULT_OUT = join(ROOT, 'docs', 'context-economy.html');

const esc = (value) =>
  String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const nav = [
  ['capability-register.html', 'Capability register'],
  ['martian-defect-shape.html', 'Defect-shape sweep verdict'],
  ['martian-pool.html', 'Martian pool'],
  ['comparison-dashboard.html', 'Comparison dashboard'],
];

function invariantRow(invariant) {
  return `<tr>
        <td class="num">${esc(invariant.id)}</td>
        <th scope="row"><code>${esc(invariant.name)}</code></th>
        <td>${esc(invariant.statement)}</td>
        <td>${esc(invariant.enforcedBy)}</td>
        <td>${(invariant.cases ?? []).map((id) => `<code>${esc(id)}</code>`).join(' ')}</td>
      </tr>`;
}

function caseRow(row) {
  const detail = [];
  if (row.kind === 'project') {
    detail.push(`spans ${esc(row.spansChecked)}`);
    if (row.projectedSha256) detail.push(`sha ${esc(row.projectedSha256)}`);
    if (row.textIsOriginal) detail.push('text = original');
  } else if (row.kind === 'checkpoint') {
    detail.push(`selected ${esc(row.selected)}`);
  } else if (row.kind === 'recall') {
    detail.push(
      `exact ${esc(row.exact)} · truncated ${esc(row.truncated)} · bytes ${esc(row.bytes)}`,
    );
  } else {
    detail.push(
      `admitted ${esc(row.admitted)} · held back ${esc(row.heldBack)}/${esc(row.observations)}`,
    );
  }
  const bytes = (value) => (typeof value === 'number' ? String(value) : '—');
  return `<tr>
        <th scope="row"><code>${esc(row.id)}</code></th>
        <td>${esc(row.kind)}</td>
        <td>${esc(row.outcome ?? row.selected ?? (row.admitted === undefined ? '—' : row.admitted ? 'admitted' : 'refused'))}</td>
        <td><code>${esc(row.reason ?? '—')}</code></td>
        <td class="num">${bytes(row.originalBytes)}</td>
        <td class="num">${bytes(row.projectedBytes)}</td>
        <td class="num">${bytes(row.savedBytes)}</td>
        <td>${detail.join(' · ')}</td>
      </tr>`;
}

/** The page, pure over the record: a test can call this without touching disk. */
export function contextEconomyPage(record) {
  const summary = record.summary;
  const reasonRows = Object.entries(summary.reasons ?? {})
    .map(
      ([reason, count]) =>
        `<tr><th scope="row"><code>${esc(reason)}</code></th><td class="num">${esc(count)}</td></tr>`,
    )
    .join('\n      ');
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Context economy · conformance · code-analyzer</title>
  <style>
    :root { --bg:#0f1117; --panel:#171a23; --ink:#e6e8ef; --muted:#98a0b3; --line:#2a2f3c; --accent:#6ea8fe; --ok:#7ee787; }
    * { box-sizing: border-box; }
    body { margin:0; background:var(--bg); color:var(--ink); font: 15px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif; }
    header, main { max-width: 1140px; margin: 0 auto; padding: 20px; }
    nav a { color: var(--accent); margin-right: 14px; }
    h1 { font-size: 26px; margin: 8px 0; }
    h2 { font-size: 18px; margin-top: 28px; }
    .lede { color: var(--muted); max-width: 900px; }
    .cards { display:flex; flex-wrap:wrap; gap:12px; margin:18px 0; }
    .card { background:var(--panel); border:1px solid var(--line); border-radius:10px; padding:12px 16px; min-width:140px; }
    .card b { display:block; font-size:22px; }
    .card span { color:var(--muted); font-size:12px; text-transform:uppercase; letter-spacing:.04em; }
    table { width:100%; border-collapse:collapse; background:var(--panel); border:1px solid var(--line); border-radius:10px; overflow:hidden; }
    th, td { padding:8px 10px; border-bottom:1px solid var(--line); text-align:left; vertical-align:top; font-size:13px; }
    thead th { color:var(--muted); font-weight:600; }
    .num { text-align:right; font-variant-numeric: tabular-nums; }
    code { color: var(--ok); }
    footer { color:var(--muted); margin-top:28px; font-size:12px; }
  </style>
</head>
<body>
<header>
  <nav>${nav.map(([href, label]) => `<a href="${esc(href)}">${esc(label)}</a>`).join('')}</nav>
  <h1>Context economy: byte-level projection invariants</h1>
  <p class="lede">The projection contract borrowed from TokenWise 2.0.0's eight tested invariants (R-267): a projection is
  never larger than its original in UTF-8 bytes or approximate tokens, copied spans match byte for byte, and every
  disabled, observe or failing path returns the original with a named reason. Drawn from
  <code>${esc(record.expected.file)}</code> v${esc(record.expected.version)} over a ${esc(record.corpus.cases)}-case corpus.</p>
</header>
<main>
  <section class="cards">
    <div class="card"><b>${esc(summary.cases)}</b><span>corpus cases</span></div>
    <div class="card"><b>${esc(summary.projectedCases)}</b><span>projected</span></div>
    <div class="card"><b>${esc(summary.fallbackCases)}</b><span>conservative fallbacks</span></div>
    <div class="card"><b>${esc(summary.savedBytes)}</b><span>bytes saved</span></div>
    <div class="card"><b>${esc(record.invariants.length)}</b><span>invariants held</span></div>
  </section>

  <h2>The eight invariants</h2>
  <table>
    <thead><tr><th class="num">#</th><th>Name</th><th>Statement</th><th>Enforced by</th><th>Cases</th></tr></thead>
    <tbody>
      ${record.invariants.map(invariantRow).join('\n      ')}
    </tbody>
  </table>

  <h2>Corpus cases</h2>
  <table>
    <thead><tr><th>Case</th><th>Kind</th><th>Outcome</th><th>Reason</th><th class="num">Orig bytes</th><th class="num">Proj bytes</th><th class="num">Saved</th><th>Detail</th></tr></thead>
    <tbody>
      ${record.cases.map(caseRow).join('\n      ')}
    </tbody>
  </table>

  <h2>Fallback and verdict reasons</h2>
  <table>
    <thead><tr><th>Reason</th><th class="num">Cases</th></tr></thead>
    <tbody>
      ${reasonRows}
    </tbody>
  </table>
</main>
<footer>
  Generated from <code>benchmarks/context-economy-conformance.json</code> (measured ${esc(record.measuredAt)}, corpus SHA-256
  <code>${esc(String(record.corpus.sha256).slice(0, 16))}</code>). Re-run <code>pnpm conformance:context-economy -- --check</code>
  and <code>pnpm docs:context-economy -- --check</code>; a byte that differs is a red build.
</footer>
</body>
</html>
`;
}

function valueOf(argv, flag) {
  const at = argv.indexOf(flag);
  return at >= 0 ? argv[at + 1] : undefined;
}

function main(argv) {
  const check = argv.includes('--check');
  const from = resolve(valueOf(argv, '--from') ?? DEFAULT_RECORD);
  const out = resolve(valueOf(argv, '--out') ?? DEFAULT_OUT);
  if (!existsSync(from)) {
    process.stderr.write(
      `${from} does not exist; the context-economy page reads a conformance record.\n`,
    );
    process.exit(2);
  }
  const record = JSON.parse(readFileSync(from, 'utf8'));
  const drawn = contextEconomyPage(record);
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
