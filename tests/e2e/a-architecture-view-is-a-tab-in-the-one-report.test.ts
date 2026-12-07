// The user story R-223 names: an engineer indexes a multi-package checkout and hands a reviewer ONE file that shows the
// architecture — package boxes, the cross-package imports between them, and the file:line each edge came from — in the
// same document as the symbol evidence, not a second HTML file.
//
// This is an end-to-end scenario, not a renderer unit test: it writes a real two-package checkout, indexes it through the
// same `analyze_repository` registry the server exposes, projects the architecture from the graph the pipeline actually
// produced, and generates the report through the package's public entry point. Nothing is hand-inserted into the store.

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { InMemoryGraphStore } from '@code-analyzer/infra';
import {
  createToolRegistry,
  generateEvidenceGraphHtml,
  projectArchitecture,
  ToolContextImpl,
  validateArchitectureModel,
  type ArchitectureModel,
  type ToolRegistry,
} from '@code-analyzer/mcp';

let checkout: string;
let html: string;
let model: ArchitectureModel;

beforeAll(async () => {
  checkout = mkdtempSync(join(tmpdir(), 'architecture-view-'));
  mkdirSync(join(checkout, 'packages', 'core', 'src'), { recursive: true });
  mkdirSync(join(checkout, 'packages', 'app', 'src'), { recursive: true });
  writeFileSync(
    join(checkout, 'packages', 'core', 'src', 'math.ts'),
    [
      'export function clamp(value: number, max: number): number {',
      '  return Math.min(value, max);',
      '}',
      '',
    ].join('\n'),
  );
  writeFileSync(
    join(checkout, 'packages', 'app', 'src', 'main.ts'),
    [
      "import { clamp } from '../../core/src/math';",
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
    { path: checkout, projectId: 'arch-repo' },
    context,
  );
  expect(result.isError).not.toBe(true);

  const nodes = store.getAllNodes();
  const edges = store.getAllEdges();
  model = projectArchitecture(nodes, edges, { rootPath: checkout });
  html = generateEvidenceGraphHtml({
    title: 'Architecture and evidence for arch-repo',
    nodes,
    edges,
    architecture: model,
  });
});

afterAll(() => {
  rmSync(checkout, { recursive: true, force: true });
});

describe('R-223 user story: the architecture is a view in the one report, not a second file', () => {
  it('projects the two real packages the checkout contains', () => {
    const packages = model.elements
      .filter((e) => e.kind === 'package')
      .map((e) => e.fqn)
      .sort();
    expect(packages).toContain('packages.app');
    expect(packages).toContain('packages.core');
  });

  it('keeps a cross-package relationship with the source file that carries it', () => {
    expect(model.relationships.length).toBeGreaterThan(0);
    const relationship = model.relationships[0];
    if (relationship === undefined) throw new Error('expected a cross-package relationship');
    expect(relationship.source).not.toBe(relationship.target);
    expect(relationship.evidence.length).toBeGreaterThan(0);
    const evidence = relationship.evidence[0];
    if (evidence === undefined) throw new Error('expected evidence');
    expect(evidence.path).toContain('main.ts');
  });

  it('publishes only a model that passes the second validation pass', () => {
    expect(validateArchitectureModel(model)).toEqual([]);
  });

  it('is one self-contained file that carries both the symbol view and the architecture view', () => {
    const out = join(checkout, 'report.html');
    writeFileSync(out, html, 'utf8');
    const reread = readFileSync(out, 'utf8');
    expect(reread).toMatch(/^<!DOCTYPE html>/);
    expect(reread).not.toMatch(/https?:\/\//);
    // Symbol evidence and the architecture section live in the same document.
    expect(reread).toContain('Captured symbols');
    expect(reread).toContain('class="architecture"');
    expect(reread).toContain('packages.app');
    expect(reread).toContain('packages.core');
    // One embedded graph script, not two pages.
    expect(reread.match(/const graph =/g)).toHaveLength(1);
  });
});
