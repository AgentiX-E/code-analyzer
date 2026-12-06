// @code-analyzer/intelligence — R-215: the fifth surface of the single gated delivery, a self-contained Web view.
//
// **Why this exists.** R-202 gave the maintainer a Markdown report, a Mermaid chart and a replay test; R-203 bundled
// them with SARIF; R-213 put the verdict in an agent's tool surface. None of them is a file a reviewer can open from
// disk and click through from the verdict to the exact source line that grounds it. This renderer is that surface.
//
// **Single gate, no second analysis.** It consumes ONLY an already-gated `FormalDelivery` (R-203 = R-198 cross-check
// + R-200 replay). It re-derives nothing: `hasDefect` is copied, not recomputed, and a downgraded verdict can never be
// painted as a finding. The five panels are views over the same bytes, pinned by `sourceSha`.
//
// **Self-contained by rule.** Inline `<style>`, no `<script src>`, no `<link href>`, no `fetch`, no URL: the page
// survives being emailed or opened from `file://`. Tabs use CSS `:target`, so it is clickable without JavaScript.

import type { FormalDelivery } from './deliver.js';

/** Caller identity, language selection and the DECLARED reader sentences for each invariant id. */
export interface WebViewMeta {
  readonly machine: string;
  readonly file: string;
  readonly toolName: string;
  readonly toolVersion: string;
  readonly language: string;
  readonly invariantSentences: Readonly<Record<string, string>>;
}

/** Escape every character that could break out of a text node or an attribute value. */
function esc(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** A declared reader sentence, falling back to the invariant id when none was supplied. */
function sentenceFor(id: string, meta: WebViewMeta): string {
  return meta.invariantSentences[id] ?? id;
}

const STYLE = `
:root{--bg:#0d1117;--fg:#e6edf3;--muted:#8b949e;--line:#30363d;--accent:#58a6ff;--bad:#f85149;--good:#3fb950;--panel:#161b22}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
header{padding:20px 28px;border-bottom:1px solid var(--line)}h1{margin:0;font-size:22px}header small{color:var(--muted)}
nav{display:flex;gap:6px;padding:12px 28px;border-bottom:1px solid var(--line);flex-wrap:wrap}
nav a{color:var(--muted);text-decoration:none;padding:6px 12px;border:1px solid var(--line);border-radius:6px}
nav a:hover{color:var(--accent);border-color:var(--accent)}
section{display:none;padding:24px 28px;max-width:1000px}section:target{display:block}section#verdict{display:block}
section:target~#verdict{display:none}
h2{margin-top:0;font-size:17px;color:var(--accent)}
.kind{display:inline-block;padding:4px 10px;border-radius:6px;font-weight:600;background:var(--panel);border:1px solid var(--line)}
.kind.confirmed-finding{color:var(--bad);border-color:var(--bad)}
.kind.holds{color:var(--good);border-color:var(--good)}
.finding{border-left:3px solid var(--bad);padding:10px 16px;margin:14px 0;background:var(--panel)}
.hop{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:13px;padding:6px 0;border-bottom:1px solid var(--line)}
.hop a{color:var(--accent)}pre{background:var(--panel);padding:14px;border-radius:6px;overflow:auto;border:1px solid var(--line)}
code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace}.muted{color:var(--muted)}
.banner{padding:12px 16px;background:var(--panel);border:1px solid var(--line);border-radius:6px}
`;

function verdictBanner(delivery: FormalDelivery): string {
  const kind = delivery.verdict.kind;
  const cls = kind === 'confirmed-finding' ? 'confirmed-finding' : kind === 'holds' ? 'holds' : '';
  const parts = [`<span class="kind ${cls}">${esc(kind)}</span>`];
  if (kind === 'confirmed-finding' || kind === 'holds') {
    parts.push(
      `<span class="muted"> reachable states: ${(delivery.verdict as { reachableCount: number }).reachableCount}</span>`,
    );
  }
  if (delivery.verdict.kind === 'model-false-positive') {
    parts.push(`<p class="muted">${esc(delivery.verdict.reason)}</p>`);
  }
  if (delivery.verdict.kind === 'disagree') {
    parts.push(
      `<p class="muted">${delivery.verdict.reasons.map((r) => esc(`${r.field}: ${r.detail}`)).join('<br>')}</p>`,
    );
  }
  if (delivery.verdict.kind === 'budget-exceeded') {
    parts.push(`<p class="muted">state budget cap ${delivery.verdict.cap} exceeded</p>`);
  }
  return parts.join('\n');
}

function evidencePanel(delivery: FormalDelivery, meta: WebViewMeta): string {
  if (delivery.verdict.kind !== 'confirmed-finding') {
    return '<div class="banner">no grounded defect was confirmed; there is no evidence path to show</div>';
  }
  const blocks: string[] = [];
  for (const violation of delivery.verdict.violations) {
    blocks.push(`<div class="finding"><h3>${esc(sentenceFor(violation.invariantId, meta))}</h3>`);
    blocks.push(`<p class="muted">path: ${esc(violation.counterexample.join(' → '))}</p>`);
    for (const hop of violation.groundedHops) {
      const anchor = hop.anchor;
      blocks.push(
        `<div class="hop"><a href="#evidence">${esc(anchor.file)}:${anchor.line}</a> ` +
          `<code>${esc(anchor.text)}</code></div>`,
      );
    }
    blocks.push('</div>');
  }
  return blocks.join('\n');
}

/** Render a single gated delivery as one self-contained, clickable HTML file. Deterministic. */
export function toFormalWebView(delivery: FormalDelivery, meta: WebViewMeta): string {
  const kind = delivery.verdict.kind;
  const safe = !delivery.hasDefect;
  const headline = safe
    ? 'no grounded defect was confirmed'
    : 'a grounded defect was confirmed and replayed against the source';
  return [
    '<!DOCTYPE html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    `<title>${esc(meta.machine)} — formal verdict</title>`,
    `<style>${STYLE}</style>`,
    '</head>',
    `<body data-language="${esc(meta.language)}">`,
    '<header>',
    `<h1>${esc(meta.machine)}</h1>`,
    `<small>${esc(meta.file)} · ${esc(meta.toolName)} ${esc(meta.toolVersion)} · source sha <code>${esc(delivery.sourceSha)}</code></small>`,
    '</header>',
    '<nav>',
    '<a href="#verdict">Verdict</a>',
    '<a href="#evidence">Evidence</a>',
    '<a href="#diagram">Diagram</a>',
    '<a href="#replay">Replay</a>',
    '<a href="#sarif">SARIF</a>',
    '</nav>',
    '<section id="verdict">',
    '<h2>Verdict</h2>',
    verdictBanner(delivery),
    `<p>${esc(headline)}</p>`,
    '</section>',
    '<section id="evidence">',
    '<h2>Grounded evidence — source lines the replay oracle re-read</h2>',
    evidencePanel(delivery, meta),
    '</section>',
    '<section id="diagram">',
    '<h2>State machine</h2>',
    `<pre>${esc(delivery.chart)}</pre>`,
    '</section>',
    '<section id="replay">',
    '<h2>Replay test</h2>',
    `<pre>${esc(delivery.replay)}</pre>`,
    '</section>',
    '<section id="sarif">',
    '<h2>SARIF 2.1.0</h2>',
    `<pre>${esc(JSON.stringify(delivery.sarif, null, 2))}</pre>`,
    '</section>',
    `<!-- verdict kind ${esc(kind)}; rendered from one gated delivery; no model call -->`,
    '</body>',
    '</html>',
    '',
  ].join('\n');
}
