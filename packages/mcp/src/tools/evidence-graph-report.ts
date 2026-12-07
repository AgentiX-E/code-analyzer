// @code-analyzer/mcp — Single-file evidence graph report (#40)
//
// A static report tells a reader a number; an evidence graph lets the reader ask where the number came from. This
// module turns the analyser's own `GraphNode[]` and `GraphEdge[]` into one self-contained HTML document: the CSS and
// the click behaviour are inlined, no CDN and no fetch, so the file opens from disk with the network unplugged. Each
// node carries a `data-node-id` expand control and each edge carries source/target hooks; clicking a node highlights
// the edges that mention it. Every string that reaches the page is escaped, and the graph is embedded in a script
// block with `<` neutralised, so a symbol name from an analysed repository cannot break out into markup.
//
// This is a pure function: no store, no clock, no I/O. The caller owns the data and the path; the module owns only
// the rendering, which is what makes the whole surface testable without a fixture server.

import { renderArchitectureSection, type ArchitectureModel } from './architecture-view.js';

import type { GraphEdge, GraphNode } from '@code-analyzer/shared';

export interface EvidenceGraphInput {
  readonly title: string;
  readonly nodes: readonly GraphNode[];
  readonly edges: readonly GraphEdge[];
  /**
   * Optional architecture projection (R-223). When present it is rendered as a section of this same document, so the
   * package view and the symbol view are one click surface — never a second file.
   */
  readonly architecture?: ArchitectureModel;
}

/** Escape a value that is placed in text or an attribute between quotes. */
function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/** Escape a value that is placed inside a `<script>` block, so `</script>` cannot terminate it. */
function escapeScript(value: string): string {
  return value.replaceAll('<', '\\u003c');
}

/** Collapse an edge's endpoints into the names a reader recognises, not raw numeric ids. */
function endpointNames(edge: GraphEdge, names: Map<number, string>): string {
  const source = names.get(edge.sourceId) ?? String(edge.sourceId);
  const target = names.get(edge.targetId) ?? String(edge.targetId);
  return `${escapeHtml(source)} → ${escapeHtml(target)}`;
}

export function generateEvidenceGraphHtml(input: EvidenceGraphInput): string {
  const { title, nodes, edges, architecture } = input;
  const names = new Map<number, string>(nodes.map((n) => [n.id, n.name]));

  // The label distribution is measured from the nodes passed in, not declared by the caller.
  const distribution = new Map<string, number>();
  for (const n of nodes) distribution.set(n.label, (distribution.get(n.label) ?? 0) + 1);
  const distributionHtml =
    [...distribution.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([label, count]) => `<li>${escapeHtml(label)}: ${count}</li>`)
      .join('') || '<li>none</li>';

  const nodeHtml =
    nodes.length === 0
      ? '<p class="empty">No captured symbols</p>'
      : nodes
          .map((n) => {
            const location =
              n.filePath !== null && n.startLine !== null && n.endLine !== null
                ? `<span class="loc">${escapeHtml(n.filePath)}:${n.startLine}-${n.endLine}</span>`
                : '';
            const complexity =
              n.complexity !== null ? `<span class="cx">complexity ${n.complexity}</span>` : '';
            const signature = n.signature !== null ? `<code>${escapeHtml(n.signature)}</code>` : '';
            const language = n.language !== null ? escapeHtml(n.language) : '';
            return `<li class="node" data-node-id="${n.id}">
      <button type="button" class="toggle" aria-expanded="false">${escapeHtml(n.name)}</button>
      <span class="label">${escapeHtml(n.label)}</span>${location}${complexity}
      <div class="detail" hidden>${escapeHtml(n.qualifiedName)}${language ? ` · ${language}` : ''}${signature ? `<br>${signature}` : ''}</div>
    </li>`;
          })
          .join('');

  const edgeHtml =
    edges.length === 0
      ? '<p class="empty">No captured relationships</p>'
      : edges
          .map((e) => {
            const line =
              typeof e.properties.lineNumber === 'number'
                ? ` <span class="loc">line ${e.properties.lineNumber}</span>`
                : '';
            return `<li class="edge" data-edge-source="${e.sourceId}" data-edge-target="${e.targetId}">
      <span class="rel">${escapeHtml(e.type)}</span> ${endpointNames(e, names)}${line}
    </li>`;
          })
          .join('');

  // The embedded graph is the same data the page renders, so the click behaviour needs no second source.
  const embedded = escapeScript(
    JSON.stringify({
      nodes: nodes.map((n) => ({ id: n.id, name: n.name, label: n.label })),
      edges: edges.map((e) => ({ source: e.sourceId, target: e.targetId, type: e.type })),
    }),
  );

  return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><title>${escapeHtml(title)}</title>
<style>
body{font-family:system-ui,sans-serif;max-width:960px;margin:0 auto;padding:1.5rem;color:#1b1b1b}
h1{font-size:1.4rem}.summary{display:flex;gap:1.5rem;list-style:none;padding:0}
.node,.edge{margin:.3rem 0;padding:.35rem .5rem;border:1px solid #e2e2e2;border-radius:5px}
.toggle{background:none;border:0;cursor:pointer;font:inherit;font-weight:600;padding:0;color:#0645ad}
.label{color:#555;font-size:.85rem;margin-left:.5rem}.loc,.cx{color:#666;font-size:.8rem;margin-left:.5rem}
.detail{margin-top:.35rem;font-size:.85rem;color:#333}code{background:#f5f5f5;padding:.1rem .3rem}
.edge .rel{color:#8a3ffc;font-weight:600}.edge.dim{opacity:.25}.edge.lit{background:#fff3cd}
.empty{color:#888;font-style:italic}
.architecture{margin-top:2rem;border-top:2px solid #e2e2e2;padding-top:1rem}
.arch-rel{width:100%;border-collapse:collapse;margin-top:.75rem;font-size:.85rem}
.arch-rel th,.arch-rel td{text-align:left;padding:.3rem .5rem;border-bottom:1px solid #eee}
.architecture svg{max-width:100%;height:auto;background:#fafafa;border:1px solid #eee;border-radius:6px}
.pkg circle{fill:#e8e0ff;stroke:#8a3ffc;stroke-width:2}
.pkg text{font-size:10px;fill:#333}
line.rel{stroke:#8a3ffc;stroke-width:2}
.muted{color:#888}.ok{color:#1a7f37}.issues{color:#b42318}
</style></head>
<body>
<h1>${escapeHtml(title)}</h1>
<ul class="summary"><li>Nodes: ${nodes.length}</li><li>Edges: ${edges.length}</li></ul>
<h2>Captured symbols</h2>
<ul class="nodes">${nodeHtml}</ul>
<h2>Relationships</h2>
<ul class="edges">${edgeHtml}</ul>
<h2>Label distribution</h2>
<ul class="distribution">${distributionHtml}</ul>
${architecture === undefined ? '' : renderArchitectureSection(architecture)}
<script>
const graph = ${embedded};
for (const button of document.querySelectorAll('.toggle')) {
  button.addEventListener('click', () => {
    const li = button.closest('.node');
    const detail = li.querySelector('.detail');
    const open = button.getAttribute('aria-expanded') === 'true';
    button.setAttribute('aria-expanded', String(!open));
    detail.hidden = open;
    const id = Number(li.getAttribute('data-node-id'));
    for (const e of document.querySelectorAll('.edge')) {
      const touches = Number(e.getAttribute('data-edge-source')) === id || Number(e.getAttribute('data-edge-target')) === id;
      e.classList.toggle('lit', !open && touches);
      e.classList.toggle('dim', !open && !touches);
    }
  });
}
</script>
</body></html>`;
}
