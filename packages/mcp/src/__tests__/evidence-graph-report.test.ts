// Red-first contract for #40: a single-file, clickable report that carries the evidence graph.
//
// The generator exists (reports.ts) but emits a static table with no interactivity and has no tests at all.
// This file specifies the product capability the register row names: one self-contained HTML file, with no network
// dependency, in which a reader can expand a node to see what the analyser actually captured and click it to light
// up the edges that connect it. Every figure in the page comes from the nodes and edges passed in — nothing is
// fabricated, and nothing is fetched at view time.

import { EDGE_CALLS, EDGE_IMPORTS, type GraphEdge, type GraphNode } from '@code-analyzer/shared';
import { describe, expect, it } from 'vitest';

import { generateEvidenceGraphHtml } from '../tools/evidence-graph-report.js';

const node = (over: Partial<GraphNode> = {}): GraphNode => ({
  id: 1,
  projectId: 'org/repo',
  label: 'Function',
  name: 'doWork',
  qualifiedName: 'core.doWork',
  filePath: '/app/src/core/work.ts',
  startLine: 1,
  endLine: 30,
  language: 'typescript',
  properties: {},
  signature: 'doWork(): void',
  docstring: null,
  complexity: 8,
  isExported: true,
  fingerprint: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...over,
});

const edge = (over: Partial<GraphEdge> = {}): GraphEdge => ({
  id: 10,
  projectId: 'org/repo',
  sourceId: 1,
  targetId: 2,
  type: EDGE_CALLS,
  properties: {},
  weight: 1,
  createdAt: '2026-01-01T00:00:00.000Z',
  ...over,
});

describe('#40 single-file evidence graph report', () => {
  it('emits a complete standalone HTML document', () => {
    const html = generateEvidenceGraphHtml({ title: 'Audit', nodes: [], edges: [] });
    expect(html).toMatch(/^<!DOCTYPE html>/);
    expect(html).toContain('<html lang="en">');
    expect(html).toContain('<meta charset="UTF-8">');
    expect(html).toContain('</html>');
  });

  it('is self-contained: no network fetch, no external stylesheet or script', () => {
    const html = generateEvidenceGraphHtml({
      title: 'Audit',
      nodes: [node()],
      edges: [edge()],
    });
    expect(html).not.toMatch(/https?:\/\//);
    expect(html).not.toMatch(/<link\b/i);
    expect(html).not.toMatch(/<script[^>]+src=/i);
    expect(html).toContain('<style>');
    expect(html).toContain('<script>');
  });

  it('puts the title and both figures in the page', () => {
    const html = generateEvidenceGraphHtml({
      title: 'Architecture review of org/repo',
      nodes: [node(), node({ id: 2, name: 'validate' })],
      edges: [edge()],
    });
    expect(html).toContain('Architecture review of org/repo');
    expect(html).toContain('Nodes: 2');
    expect(html).toContain('Edges: 1');
  });

  it('renders every captured node with its qualified name and language', () => {
    const html = generateEvidenceGraphHtml({
      title: 'Audit',
      nodes: [node({ qualifiedName: 'svc.Handler.run', language: 'go' })],
      edges: [],
    });
    expect(html).toContain('svc.Handler.run');
    expect(html).toContain('go');
    expect(html).toContain('Function');
  });

  it('renders source location and complexity when the analyser captured them', () => {
    const html = generateEvidenceGraphHtml({
      title: 'Audit',
      nodes: [node({ filePath: '/app/svc/run.go', startLine: 12, endLine: 44, complexity: 15 })],
      edges: [],
    });
    expect(html).toContain('/app/svc/run.go');
    expect(html).toContain('12-44');
    expect(html).toContain('complexity 15');
  });

  it('does not invent a location or complexity the analyser did not capture', () => {
    const html = generateEvidenceGraphHtml({
      title: 'Audit',
      nodes: [node({ filePath: null, startLine: null, endLine: null, complexity: null })],
      edges: [],
    });
    expect(html).not.toContain('undefined');
    expect(html).not.toContain('null');
    expect(html).not.toContain('complexity');
  });

  it('renders the signature when present and stays quiet when absent', () => {
    const withSig = generateEvidenceGraphHtml({
      title: 'Audit',
      nodes: [node({ signature: 'doWork(x: number): void' })],
      edges: [],
    });
    expect(withSig).toContain('doWork(x: number): void');
    const without = generateEvidenceGraphHtml({
      title: 'Audit',
      nodes: [node({ signature: null })],
      edges: [],
    });
    expect(without).not.toContain('doWork(): void');
  });

  it('renders every relationship with its type and endpoints', () => {
    const html = generateEvidenceGraphHtml({
      title: 'Audit',
      nodes: [node({ id: 1, name: 'a' }), node({ id: 2, name: 'b' })],
      edges: [
        edge({ id: 1, sourceId: 1, targetId: 2, type: EDGE_CALLS }),
        edge({ id: 2, sourceId: 2, targetId: 1, type: EDGE_IMPORTS }),
      ],
    });
    expect(html).toContain(EDGE_CALLS);
    expect(html).toContain(EDGE_IMPORTS);
    // Both endpoints resolve to their captured names, so a reader never has to decode a raw id.
    expect(html).toContain('a → b');
    expect(html).toContain('b → a');
  });

  it('names the source line of an edge when the analyser recorded one', () => {
    const html = generateEvidenceGraphHtml({
      title: 'Audit',
      nodes: [node({ id: 1 }), node({ id: 2 })],
      edges: [edge({ properties: { lineNumber: 42 } })],
    });
    expect(html).toContain('line 42');
  });

  it('leaves an unrecorded edge line out of the page', () => {
    const html = generateEvidenceGraphHtml({
      title: 'Audit',
      nodes: [node({ id: 1 }), node({ id: 2 })],
      edges: [edge({ properties: {} })],
    });
    expect(html).not.toContain('line ');
  });

  it('gives each node an expand control and each edge a highlight hook', () => {
    const html = generateEvidenceGraphHtml({
      title: 'Audit',
      nodes: [node({ id: 7 })],
      edges: [edge({ sourceId: 7, targetId: 7 })],
    });
    expect(html).toContain('data-node-id="7"');
    expect(html).toContain('data-edge-source="7"');
    expect(html).toContain('data-edge-target="7"');
    expect(html).toMatch(/<script>[\s\S]*classList[\s\S]*<\/script>/);
  });

  it('escapes a hostile title, node name and edge type rather than injecting markup', () => {
    const html = generateEvidenceGraphHtml({
      title: '<img src=x onerror=alert(1)>',
      nodes: [node({ name: '</script><script>alert(1)</script>' })],
      edges: [edge({ type: 'CALLS' as never })],
    });
    expect(html).not.toContain('<img');
    expect(html).not.toContain('</script><script>alert(1)</script>');
    expect(html).toContain('&lt;img');
    // Inside the script block only `<` needs neutralising: `</script>` cannot close it once the `<` is escaped.
    expect(html).toContain('\\u003c/script>');
  });

  it('embeds the graph as data so the click behaviour works without a network', () => {
    const html = generateEvidenceGraphHtml({
      title: 'Audit',
      nodes: [node({ id: 3, name: 'onlyNode' })],
      edges: [],
    });
    expect(html).toMatch(/<script>[\s\S]*onlyNode[\s\S]*<\/script>/);
  });

  it('still produces a valid, readable page for an empty graph', () => {
    const html = generateEvidenceGraphHtml({ title: 'Empty', nodes: [], edges: [] });
    expect(html).toContain('Nodes: 0');
    expect(html).toContain('Edges: 0');
    expect(html).toContain('No captured symbols');
  });

  it('renders a language-less cross-repo node and an edge to an uncaptured endpoint', () => {
    // Cross-repo module nodes are indexed without a language or source location; an edge can also point at an
    // endpoint this checkout did not capture. Neither should invent a label — the raw id is the honest fallback.
    const html = generateEvidenceGraphHtml({
      title: 'Audit',
      nodes: [node({ id: 1, label: 'CrossRepoModule', language: null, name: 'remotePkg' })],
      edges: [edge({ sourceId: 1, targetId: 999 })],
    });
    expect(html).toContain('remotePkg');
    expect(html).not.toContain('undefined');
    // The uncaptured endpoint is shown by its id rather than dropped or fabricated.
    expect(html).toContain('remotePkg → 999');
    // The fallback also holds when the source endpoint itself was not captured.
    const orphan = generateEvidenceGraphHtml({
      title: 'Audit',
      nodes: [node({ id: 1, name: 'remotePkg' })],
      edges: [edge({ sourceId: 888, targetId: 1 })],
    });
    expect(orphan).toContain('888 → remotePkg');
  });

  it('counts each label once in the distribution summary', () => {
    const html = generateEvidenceGraphHtml({
      title: 'Audit',
      nodes: [
        node({ id: 1, label: 'Function' }),
        node({ id: 2, label: 'Function' }),
        node({ id: 3, label: 'Class' }),
      ],
      edges: [],
    });
    expect(html).toContain('Function: 2');
    expect(html).toContain('Class: 1');
  });
});
