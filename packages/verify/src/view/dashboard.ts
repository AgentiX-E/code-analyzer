// @code-analyzer/verify — one self-contained HTML console for the verification layer.
//
// The page renders the 34 scanner-language capability cards, the checked statechart, the numbered
// view projection and the false-proven count. Inline CSS only: no script src, no link href, no fetch,
// no clock, so it can be opened from disk or attached to a review.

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
        `<tr><td><code>${esc(card.lang)}</code></td><td><span class="trust ${esc(card.trust)}">${esc(
          card.trust,
        )}</span></td><td>${esc(card.depth)}</td><td>${esc(card.backend)}</td><td>${
          card.visualization ? esc(card.visualizationKind) : '—'
        }</td></tr>`,
    )
    .join('\n');
  const diagram = input.viewChart ?? input.chart;
  const receiptBlock =
    input.receipt === undefined
      ? ''
      : `<section id="receipt"><h2>Receipt</h2><p class="muted">obligation <code>${esc(
          input.receipt.obligationId,
        )}</code> · verdict <code>${esc(input.receipt.verdict)}</code> · digest <code>${esc(
          input.receipt.receiptDigest,
        )}</code></p></section>`;
  return [
    '<!DOCTYPE html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    `<title>${esc(input.title ?? 'Verification console')}</title>`,
    '<style>',
    ':root{--bg:#0d1117;--fg:#e6edf3;--muted:#8b949e;--line:#30363d;--accent:#58a6ff;--bad:#f85149;--good:#3fb950}',
    '*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}',
    'header{padding:22px 28px;border-bottom:1px solid var(--line)}h1{margin:0;font-size:23px}',
    'main{padding:24px 28px;max-width:1100px}h2{font-size:17px;color:var(--accent)}.muted{color:var(--muted)}',
    'table{border-collapse:collapse;width:100%;font-size:13px}th,td{border:1px solid var(--line);padding:7px 9px;text-align:left;vertical-align:top}',
    'th{background:#161b22}.trust{padding:2px 7px;border-radius:5px;border:1px solid var(--line);white-space:nowrap}',
    '.trust.checked{color:var(--good)}.trust.trusted\\/no-backend,.trust.not-applicable{color:var(--muted)}',
    'pre{background:#161b22;border:1px solid var(--line);border-radius:6px;padding:14px;overflow:auto;font-size:12px}',
    '.metric{display:inline-block;border:1px solid var(--line);border-radius:8px;padding:10px 16px;margin:0 10px 10px 0}',
    '.metric b{display:block;font-size:22px;color:var(--good)}',
    '</style>',
    '</head>',
    '<body>',
    '<header>',
    `<h1>${esc(input.title ?? 'Verification console')}</h1>`,
    '<p class="muted">Capability cards are ceilings, not aspirations. A projection never adds an edge or changes a trust class.</p>',
    '</header>',
    '<main>',
    '<section id="summary">',
    '<h2>Summary</h2>',
    `<div class="metric"><b>${input.cards.length}</b>scanner languages</div>`,
    `<div class="metric"><b>${input.cards.filter((c) => c.trust === 'checked').length}</b>checked source-level cards</div>`,
    `<div class="metric"><b>${falseProven}</b>false-proven</div>`,
    '</section>',
    '<section id="cards">',
    '<h2>Capability cards</h2>',
    '<table><thead><tr><th>Language</th><th>Trust</th><th>Depth</th><th>Backend</th><th>Visualization</th></tr></thead><tbody>',
    rows,
    '</tbody></table>',
    '</section>',
    '<section id="diagram">',
    '<h2>Statechart projection</h2>',
    `<pre>${esc(diagram)}</pre>`,
    '</section>',
    receiptBlock,
    '</main>',
    '<!-- deterministic verification console; no script src, link href or fetch -->',
    '</body>',
    '</html>',
    '',
  ].join('\n');
}
