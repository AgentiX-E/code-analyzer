// The user story #40 names: an engineer indexes a checkout and wants to hand a reviewer ONE file that opens from
// disk — no server, no CDN, no network — and lets the reviewer click a symbol to see where an edge came from. A static
// table of counts cannot answer "show me the evidence"; this report can, because each node expands and each edge
// lights up when the node it touches is clicked.
//
// This is an end-to-end scenario, not a unit test of the renderer: it writes a real two-file checkout, indexes it
// through the same `analyze_repository` registry the server exposes, reads the graph the pipeline actually produced,
// and generates the report through the package's public entry point. Nothing is hand-inserted into the store and no
// node or edge is fabricated, so a claim in the page is traceable to code the analyser really read.

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { InMemoryGraphStore } from '@code-analyzer/infra';
import {
  createToolRegistry,
  generateEvidenceGraphHtml,
  ToolContextImpl,
  type ToolRegistry,
} from '@code-analyzer/mcp';

let checkout: string;
let html: string;
let nodeCount: number;
let edgeCount: number;
let capturedNames: string[];

beforeAll(async () => {
  checkout = mkdtempSync(join(tmpdir(), 'report-one-file-'));
  mkdirSync(join(checkout, 'src'), { recursive: true });
  writeFileSync(
    join(checkout, 'src', 'limits.ts'),
    [
      'export function clamp(value: number, max: number): number {',
      '  return Math.min(value, max);',
      '}',
      '',
    ].join('\n'),
  );
  writeFileSync(
    join(checkout, 'src', 'handlers.ts'),
    [
      "import { clamp } from './limits';",
      '',
      'export function apply(input: number): number {',
      '  return clamp(input, 10);',
      '}',
      '',
    ].join('\n'),
  );

  const registry: ToolRegistry = createToolRegistry();
  const store = new InMemoryGraphStore();
  const context = new ToolContextImpl(store, { llm: null });
  const result = await registry.execute(
    'analyze_repository',
    { path: checkout, projectId: 'report-repo' },
    context,
  );
  expect(result.isError).not.toBe(true);

  const nodes = store.getAllNodes();
  const edges = store.getAllEdges();
  nodeCount = nodes.length;
  edgeCount = edges.length;
  capturedNames = nodes.map((n) => n.name);

  html = generateEvidenceGraphHtml({
    title: 'Evidence report for report-repo',
    nodes,
    edges,
  });
});

afterAll(() => {
  rmSync(checkout, { recursive: true, force: true });
});

describe('#40 user story: one clickable report you can hand to a reviewer', () => {
  it('is produced from a graph the real pipeline indexed', () => {
    // The pipeline found symbols and relationships; the report is driven by exactly those, not a fixture.
    expect(nodeCount).toBeGreaterThan(0);
    expect(edgeCount).toBeGreaterThan(0);
    expect(capturedNames).toContain('clamp');
    expect(capturedNames).toContain('apply');
  });

  it('is one self-contained file that opens with no network', () => {
    const out = join(checkout, 'evidence.html');
    writeFileSync(out, html, 'utf8');
    const reread = readFileSync(out, 'utf8');
    expect(reread).toBe(html);
    expect(reread).toMatch(/^<!DOCTYPE html>/);
    expect(reread).not.toMatch(/https?:\/\//);
    expect(reread).not.toMatch(/<script[^>]+src=/i);
    expect(reread).toContain('<style>');
  });

  it('states the real figures the pipeline measured', () => {
    expect(html).toContain(`Nodes: ${nodeCount}`);
    expect(html).toContain(`Edges: ${edgeCount}`);
  });

  it('lets the reviewer expand any captured symbol', () => {
    expect(html).toContain('class="toggle"');
    expect(html).toContain('classList');
    expect(html).toContain('data-node-id=');
    for (const name of ['clamp', 'apply']) expect(html).toContain(name);
  });

  it('lights the relationships that touch the expanded symbol', () => {
    expect(html).toContain('data-edge-source=');
    expect(html).toContain('data-edge-target=');
    // The real graph contains a call from apply to clamp; the report names that relationship type.
    expect(html).toContain('CALLS');
  });

  it('carries the graph as embedded data so the click needs no second request', () => {
    expect(html).toMatch(/const graph = \{"nodes":\[[\s\S]*"edges":\[/);
  });
});
