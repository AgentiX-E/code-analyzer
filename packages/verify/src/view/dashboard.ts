// @code-analyzer/verify — one self-contained HTML console for the verification layer.
//
// The page renders the 34 scanner-language capability cards, the checked statechart, the numbered
// view projection and the false-proven count. Inline CSS only: no script, no external src/link, no
// fetch, no clock, so it can be opened from disk or attached to a review. Interaction is CSS-only
// (radio/checkbox inputs and <details>) so the page stays self-contained and script-free.

import type { VerificationReceipt } from '../evidence/receipt.js';
import type { CapabilityCard } from '../vir/capability.js';

export interface VerifyDashboardInput {
  readonly cards: readonly CapabilityCard[];
  readonly chart: string;
  readonly viewChart?: string;
  readonly receipt?: VerificationReceipt;
  readonly title?: string;
}

function esc(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function bugPathOf(chart: string): string | undefined {
  const marker = '%% BUG-1: ';
  for (const line of chart.split('\n')) {
    const trimmed = line.trim();
    if (trimmed.startsWith(marker)) {
      return trimmed.slice(marker.length).trim();
    }
  }
  return undefined;
}

function countTrust(cards: readonly CapabilityCard[], trust: string): number {
  return cards.filter((card) => card.trust === trust).length;
}

/** Render the verification console deterministically from already-computed cards and charts. */
export function renderVerifyDashboard(input: VerifyDashboardInput): string {
  const falseProven = input.cards.filter(
    (card) =>
      card.trust === 'proven' &&
      !(card.soundness?.frontend === true && card.soundness?.backend === true),
  ).length;
  const rows = [...input.cards]
    .sort((a, b) => a.lang.localeCompare(b.lang))
    .map(
      (card) =>
        `<tr data-trust="${esc(card.trust)}"><td><code>${esc(card.lang)}</code></td><td><span class="trust ${esc(
          card.trust,
        )}">${esc(
          card.trust,
        )}</span></td><td>${esc(card.depth)}</td><td>${esc(card.backend)}</td><td>${
          card.visualization ? esc(card.visualizationKind) : '—'
        }</td></tr>`,
    )
    .join('\n');
  const diagram = input.viewChart ?? input.chart;
  const bugPath = bugPathOf(diagram);
  const receiptLink = input.receipt === undefined ? '' : '<a href="#receipt">receipt</a>';
  const receiptBlock =
    input.receipt === undefined
      ? ''
      : `<section id="receipt"><h2>Receipt</h2><details open><summary>Verdict and pinned digests</summary><p class="muted">obligation <code>${esc(
          input.receipt.obligationId,
        )}</code> · verdict <code>${esc(input.receipt.verdict)}</code> · digest <code>${esc(
          input.receipt.receiptDigest,
        )}</code></p><p><a href="#diagram">Back to statechart projection</a></p></details></section>`;
  const filterChips = [
    ['trust-all', 'All', input.cards.length],
    ['trust-checked', 'Checked', countTrust(input.cards, 'checked')],
    ['trust-trusted-no-backend', 'Trusted', countTrust(input.cards, 'trusted/no-backend')],
    ['trust-schema-checked', 'Schema', countTrust(input.cards, 'schema-checked')],
    ['trust-not-applicable', 'N/A', countTrust(input.cards, 'not-applicable')],
  ] as const;
  const filterInputs = filterChips
    .map(
      ([id], index) =>
        `<input class="filter-input" type="radio" name="trust-filter" id="${id}"${
          index === 0 ? ' checked' : ''
        }>`,
    )
    .join('\n');
  const filterLabels = filterChips
    .map(
      ([id, label, count]) =>
        `<label class="filter" for="${id}">${label} <span class="count">${count}</span></label>`,
    )
    .join('\n');
  const diagramBlock =
    bugPath === undefined
      ? `<section id="diagram"><h2>Statechart projection</h2><pre>${esc(diagram)}</pre></section>`
      : `<section id="diagram"><h2>Statechart projection</h2>
<input class="filter-input" type="radio" name="panel" id="panel-chart" checked>
<input class="filter-input" type="radio" name="panel" id="panel-path">
<div class="filters" role="group" aria-label="Projection panel"><label class="filter" for="panel-chart">Statechart</label><label class="filter" for="panel-path">Bug path <span class="count">1</span></label></div>
<pre class="panel panel-chart">${esc(diagram)}</pre>
<pre class="panel panel-path">BUG-1: ${esc(bugPath)}</pre></section>`;
  const trustSelectors = [
    ['trust-checked', 'checked'],
    ['trust-trusted-no-backend', 'trusted/no-backend'],
    ['trust-schema-checked', 'schema-checked'],
    ['trust-not-applicable', 'not-applicable'],
  ] as const;
  const hideRows = trustSelectors
    .map(
      ([id, trust]) => `#${id}:checked ~ table tbody tr:not([data-trust="${trust}"]){display:none}`,
    )
    .join('\n');
  const activeChips = filterChips
    .map(([id]) => `#${id}:checked ~ .filters label[for="${id}"]`)
    .join(',\n');
  const focusIds: readonly string[] = [
    ...filterChips.map(([id]) => id),
    'panel-chart',
    'panel-path',
  ];
  const focusLabels = focusIds
    .map(
      (id) =>
        `body:has(#${id}:focus-visible) label[for="${id}"]{outline:2px solid var(--accent);outline-offset:2px}`,
    )
    .join('\n');
  return [
    '<!DOCTYPE html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    `<title>${esc(input.title ?? 'Verification console')}</title>`,
    '<style>',
    ':root{--bg:#0d1117;--fg:#e6edf3;--muted:#8b949e;--line:#30363d;--accent:#58a6ff;--bad:#f85149;--good:#3fb950}',
    '.skip-link{position:absolute;left:-999px;top:8px;background:var(--accent);color:#0d1117;padding:6px 10px;border-radius:4px;z-index:1}',
    '.skip-link:focus{left:8px}',
    '.sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}',
    'a:focus-visible,.filter:focus-visible,summary:focus-visible{outline:2px solid var(--accent);outline-offset:2px}',
    '*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}',
    'header{padding:22px 28px;border-bottom:1px solid var(--line)}h1{margin:0;font-size:23px}',
    'main{padding:24px 28px;max-width:1100px}h2{font-size:17px;color:var(--accent)}.muted{color:var(--muted)}',
    'nav.jump{display:flex;gap:14px;margin-top:8px;font-size:13px}nav.jump a{color:var(--accent)}',
    'table{border-collapse:collapse;width:100%;font-size:13px}th,td{border:1px solid var(--line);padding:7px 9px;text-align:left;vertical-align:top}',
    'th{background:#161b22}.trust{padding:2px 7px;border-radius:5px;border:1px solid var(--line);white-space:nowrap}',
    '.trust.checked{color:var(--good)}.trust.trusted\\/no-backend,.trust.not-applicable{color:var(--muted)}',
    'pre{background:#161b22;border:1px solid var(--line);border-radius:6px;padding:14px;overflow:auto;font-size:12px}',
    '.metric{display:inline-block;border:1px solid var(--line);border-radius:8px;padding:10px 16px;margin:0 10px 10px 0}',
    '.metric b{display:block;font-size:22px;color:var(--good)}',
    '.filter-input{position:absolute;opacity:0;width:1px;height:1px;pointer-events:none}',
    '.filters{display:flex;flex-wrap:wrap;gap:8px;margin:10px 0 14px}',
    '.filter{border:1px solid var(--line);border-radius:999px;padding:4px 12px;cursor:pointer;font-size:13px;user-select:none}',
    '.filter .count{color:var(--muted);font-variant-numeric:tabular-nums}',
    `${activeChips}{border-color:var(--accent);color:var(--accent);background:#161b22}`,
    hideRows,
    '.panel-path{display:none}',
    '#panel-path:checked ~ .panel-chart{display:none}',
    '#panel-path:checked ~ .panel-path{display:block}',
    'details summary{cursor:pointer;color:var(--accent);font-size:13px}',
    '@media (prefers-reduced-motion: reduce){*{scroll-behavior:auto;transition:none;animation:none}}',
    focusLabels,
    '</style>',
    '</head>',
    '<body>',
    '<a class="skip-link" href="#main">Skip to main content</a>',
    '<header>',
    `<h1>${esc(input.title ?? 'Verification console')}</h1>`,
    '<p class="muted">Capability cards are ceilings, not aspirations. A projection never adds an edge or changes a trust class.</p>',
    `<nav class="jump" aria-label="Sections"><a href="#cards">Cards</a><a href="#diagram">Statechart</a>${receiptLink}</nav>`,
    '</header>',
    '<main id="main">',
    '<section id="summary">',
    '<h2>Summary</h2>',
    `<div class="metric"><b>${input.cards.length}</b>scanner languages</div>`,
    `<div class="metric"><b>${input.cards.filter((c) => c.trust === 'checked').length}</b>checked source-level cards</div>`,
    `<div class="metric"><b>${falseProven}</b>false-proven</div>`,
    '</section>',
    '<section id="cards">',
    '<h2>Capability cards</h2>',
    filterInputs,
    `<div class="filters" role="group" aria-label="Filter capability cards by trust class">`,
    filterLabels,
    '</div>',
    '<table><caption class="sr-only">Capability cards by language and trust class</caption><thead><tr><th scope="col">Language</th><th scope="col">Trust</th><th scope="col">Depth</th><th scope="col">Backend</th><th scope="col">Visualization</th></tr></thead><tbody>',
    rows,
    '</tbody></table>',
    '</section>',
    diagramBlock,
    receiptBlock,
    '</main>',
    '<!-- deterministic verification console; no script, external src/link or fetch -->',
    '</body>',
    '</html>',
    '',
  ].join('\n');
}
