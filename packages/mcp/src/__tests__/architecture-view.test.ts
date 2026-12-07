// Red-first contract for the architecture view (R-223).
//
// The two source-audited documents converge on one discipline: build the architecture from the analyser's own graph with
// a stable fully-qualified name, auto-complete the specification so `validate` cannot fail on an undeclared kind, keep
// containment (package ⊃ file ⊃ symbol) so drill-down and views keep hierarchy, and let no model be published without a
// second validation pass. This file specifies that behaviour before the module exists: the projector, the validator and
// the renderer, plus the rule that the view is a section *inside* the existing single-file report — never a second file.

import { EDGE_IMPORTS, type GraphEdge, type GraphNode } from '@code-analyzer/shared';
import { describe, expect, it } from 'vitest';

import {
  projectArchitecture,
  renderArchitectureSection,
  validateArchitectureModel,
  type ArchitectureElement,
  type ArchitectureModel,
  type ArchitectureRelationship,
} from '../tools/architecture-view.js';
import { generateEvidenceGraphHtml } from '../tools/evidence-graph-report.js';

const ROOT = '/repo';

/** `noUncheckedIndexedAccess` is on, so a fixture reads the first item through a guard rather than `[0]` or `!`. */
function first<T>(items: readonly T[]): T {
  const value = items[0];
  if (value === undefined) throw new Error('expected at least one item');
  return value;
}

function elementOfKind(
  model: ArchitectureModel,
  kind: ArchitectureElement['kind'],
): ArchitectureElement {
  const found = model.elements.find((element) => element.kind === kind);
  if (found === undefined) throw new Error(`expected a ${kind} element`);
  return found;
}

const node = (over: Partial<GraphNode> = {}): GraphNode => ({
  id: 1,
  projectId: 'org/repo',
  label: 'Function',
  name: 'run',
  qualifiedName: 'svc.run',
  filePath: `${ROOT}/packages/analyzer/src/a.ts`,
  startLine: 1,
  endLine: 20,
  language: 'typescript',
  properties: {},
  signature: null,
  docstring: null,
  complexity: null,
  isExported: true,
  fingerprint: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...over,
});

const edge = (over: Partial<GraphEdge> = {}): GraphEdge => ({
  id: 1,
  projectId: 'org/repo',
  sourceId: 1,
  targetId: 2,
  type: EDGE_IMPORTS,
  properties: {},
  weight: 1,
  createdAt: '2026-01-01T00:00:00.000Z',
  ...over,
});

const twoNodes = (): GraphNode[] => [
  node({
    id: 1,
    name: 'run',
    qualifiedName: 'svc.run',
    filePath: `${ROOT}/packages/analyzer/src/a.ts`,
  }),
  node({
    id: 2,
    name: 'parse',
    qualifiedName: 'shared.parse',
    filePath: `${ROOT}/packages/shared/src/b.ts`,
  }),
];

describe('R-223 architecture view — projection', () => {
  it('rolls symbols up to files and files up to packages', () => {
    const model = projectArchitecture(twoNodes(), [], { rootPath: ROOT });
    const kinds = model.elements.map((e) => e.kind).sort();
    expect(kinds).toContain('package');
    expect(kinds).toContain('file');
    const packages = model.elements
      .filter((e) => e.kind === 'package')
      .map((e) => e.fqn)
      .sort();
    expect(packages).toEqual(['packages.analyzer', 'packages.shared']);
  });

  it('keeps containment: every file names its package parent and every package is a root', () => {
    const model = projectArchitecture(twoNodes(), [], { rootPath: ROOT });
    const byFqn = new Map(model.elements.map((e) => [e.fqn, e]));
    for (const element of model.elements) {
      if (element.kind === 'package') expect(element.parent).toBeNull();
      if (element.kind === 'file') {
        expect(element.parent).not.toBeNull();
        const parent = element.parent === null ? undefined : byFqn.get(element.parent);
        expect(parent?.kind).toBe('package');
      }
    }
  });

  it('emits a stable FQN that matches the id grammar and never a drifting numeric id', () => {
    const model = projectArchitecture(twoNodes(), [], { rootPath: ROOT });
    for (const element of model.elements) {
      expect(element.fqn).toMatch(/^[A-Za-z0-9_.-]+$/);
    }
    // The relationship id is a function of (source, target, kind), not of array position.
    const forward = projectArchitecture(twoNodes(), [edge()], { rootPath: ROOT });
    const reversed = projectArchitecture(twoNodes().reverse(), [edge()], { rootPath: ROOT });
    expect(first(forward.relationships).id).toBe(first(reversed.relationships).id);
  });

  it('auto-completes the specification from the labels and edge types it saw', () => {
    const model = projectArchitecture(twoNodes(), [edge()], { rootPath: ROOT });
    expect(model.specification.elements).toContain('package');
    expect(model.specification.elements).toContain('file');
    expect(model.specification.relationships).toContain(EDGE_IMPORTS);
  });

  it('keeps only cross-package edges and folds same-package edges away', () => {
    const samePkg = node({ id: 3, name: 'helper', filePath: `${ROOT}/packages/analyzer/src/c.ts` });
    const model = projectArchitecture(
      [...twoNodes(), samePkg],
      [edge({ id: 1, sourceId: 1, targetId: 2 }), edge({ id: 2, sourceId: 1, targetId: 3 })],
      { rootPath: ROOT },
    );
    expect(model.relationships).toHaveLength(1);
    expect(first(model.relationships).source).toBe('packages.analyzer');
    expect(first(model.relationships).target).toBe('packages.shared');
  });

  it('carries the source file and line as evidence on every cross-package relationship', () => {
    const model = projectArchitecture(twoNodes(), [edge({ properties: { lineNumber: 3 } })], {
      rootPath: ROOT,
    });
    expect(first(first(model.relationships).evidence)).toEqual({
      path: `${ROOT}/packages/analyzer/src/a.ts`,
      line: 3,
    });
  });

  it('produces an empty, still-valid model for a graph with no packages', () => {
    const model = projectArchitecture([], [], { rootPath: ROOT });
    expect(model.elements).toHaveLength(0);
    expect(model.relationships).toHaveLength(0);
    expect(validateArchitectureModel(model)).toEqual([]);
  });
});

describe('R-223 architecture view — validation (generate ≠ self-consistent)', () => {
  const valid = (): ArchitectureModel =>
    projectArchitecture(twoNodes(), [edge()], { rootPath: ROOT });

  it('accepts a model the projector built', () => {
    expect(validateArchitectureModel(valid())).toEqual([]);
  });

  it('rejects an undeclared relationship kind', () => {
    const model = valid();
    const broken: ArchitectureModel = {
      ...model,
      specification: { ...model.specification, relationships: [] },
    };
    expect(validateArchitectureModel(broken).map((i) => i.code)).toContain(
      'undeclared-relationship-kind',
    );
  });

  it('rejects an undeclared element kind', () => {
    const model = valid();
    const broken: ArchitectureModel = {
      ...model,
      specification: { ...model.specification, elements: [] },
    };
    expect(validateArchitectureModel(broken).map((i) => i.code)).toContain(
      'undeclared-element-kind',
    );
  });

  it('rejects a relationship whose endpoint is not an element', () => {
    const model = valid();
    const relationship: ArchitectureRelationship = {
      ...first(model.relationships),
      target: 'packages.ghost',
    };
    const broken: ArchitectureModel = { ...model, relationships: [relationship] };
    expect(validateArchitectureModel(broken).map((i) => i.code)).toContain('dangling-reference');
  });

  it('rejects a duplicate fully-qualified name', () => {
    const model = valid();
    const duplicate = first(model.elements);
    const broken: ArchitectureModel = { ...model, elements: [...model.elements, duplicate] };
    expect(validateArchitectureModel(broken).map((i) => i.code)).toContain('duplicate-fqn');
  });

  it('rejects a containment cycle', () => {
    const model = valid();
    const pkg = elementOfKind(model, 'package');
    const file = elementOfKind(model, 'file');
    // Point the package at its own child to close a loop.
    const broken: ArchitectureModel = {
      ...model,
      elements: model.elements.map((e) => (e.fqn === pkg.fqn ? { ...e, parent: file.fqn } : e)),
    };
    expect(validateArchitectureModel(broken).map((i) => i.code)).toContain('containment-cycle');
  });

  it('rejects a relationship with no evidence at all', () => {
    const model = valid();
    const relationship: ArchitectureRelationship = { ...first(model.relationships), evidence: [] };
    const broken: ArchitectureModel = { ...model, relationships: [relationship] };
    expect(validateArchitectureModel(broken).map((i) => i.code)).toContain('missing-evidence');
  });

  it('rejects an FQN outside the id grammar', () => {
    const model = valid();
    const broken: ArchitectureModel = {
      ...model,
      elements: [{ ...first(model.elements), fqn: 'has space/and:colon' }],
    };
    expect(validateArchitectureModel(broken).map((i) => i.code)).toContain('invalid-fqn');
  });
});

describe('R-223 architecture view — rendering', () => {
  it('renders a self-contained section with a diagram and the evidence table', () => {
    const model = projectArchitecture(twoNodes(), [edge({ properties: { lineNumber: 3 } })], {
      rootPath: ROOT,
    });
    const html = renderArchitectureSection(model);
    expect(html).toContain('<section class="architecture"');
    expect(html).toContain('<svg');
    expect(html).toContain('packages.analyzer');
    expect(html).toContain('packages.shared');
    expect(html).toContain('a.ts');
    expect(html).not.toMatch(/https?:\/\//);
  });

  it('sanitises a hostile package name and escapes a hostile relationship kind', () => {
    // The package FQN is normalised to the id grammar (so `<` cannot survive), and the relationship kind is escaped
    // on the way into the table. Both defences are asserted, because either alone would be a single point of failure.
    const hostileNode = node({ id: 1, filePath: `${ROOT}/pkg<img src=x>/a.ts` });
    const model = projectArchitecture(
      [hostileNode, node({ id: 2, filePath: `${ROOT}/other/b.ts` })],
      [edge({ type: '<img src=x onerror=alert(1)>' as never })],
      { rootPath: ROOT },
    );
    const html = renderArchitectureSection(model);
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;img');
    for (const element of model.elements) expect(element.fqn).toMatch(/^[A-Za-z0-9_.-]+$/);
  });

  it('reports validation issues in the section rather than hiding them', () => {
    const model = projectArchitecture(twoNodes(), [edge()], { rootPath: ROOT });
    const broken: ArchitectureModel = {
      ...model,
      specification: { ...model.specification, relationships: [] },
    };
    const html = renderArchitectureSection(broken);
    expect(html).toContain('undeclared-relationship-kind');
  });
});

describe('R-223 architecture view — edge cases that keep the model honest', () => {
  it('merges evidence from two edges over the same package pair', () => {
    const model = projectArchitecture(
      [
        node({ id: 1, filePath: `${ROOT}/packages/a/x.ts` }),
        node({ id: 2, filePath: `${ROOT}/packages/b/y.ts` }),
        node({ id: 3, filePath: `${ROOT}/packages/a/z.ts` }),
      ],
      [
        edge({ id: 1, sourceId: 1, targetId: 2, properties: { lineNumber: 1 } }),
        edge({ id: 2, sourceId: 3, targetId: 2, properties: { lineNumber: 5 } }),
      ],
      { rootPath: ROOT },
    );
    expect(model.relationships).toHaveLength(1);
    expect(first(model.relationships).evidence).toHaveLength(2);
  });

  it('sorts two distinct relationships deterministically by id', () => {
    const model = projectArchitecture(
      [
        node({ id: 1, filePath: `${ROOT}/p/a.ts` }),
        node({ id: 2, filePath: `${ROOT}/q/b.ts` }),
        node({ id: 3, filePath: `${ROOT}/r/c.ts` }),
      ],
      [edge({ id: 1, sourceId: 1, targetId: 2 }), edge({ id: 2, sourceId: 1, targetId: 3 })],
      { rootPath: ROOT },
    );
    expect(model.relationships).toHaveLength(2);
    const ids = model.relationships.map((r) => r.id);
    expect([...ids].sort()).toEqual(ids);
  });

  it('works without a root and puts a bare filename in the root package', () => {
    const model = projectArchitecture([node({ id: 1, filePath: 'bare.ts' })], []);
    expect(model.rootPath).toBeNull();
    expect(model.elements.map((e) => e.fqn)).toContain('root');
  });

  it('skips a node the analyser could not place on disk', () => {
    const model = projectArchitecture([node({ id: 1, filePath: null })], []);
    expect(model.elements).toHaveLength(0);
  });

  it('skips structural container nodes so a directory never becomes a file', () => {
    const model = projectArchitecture(
      [
        node({ id: 1, label: 'Folder', name: 'src', filePath: `${ROOT}/packages/a/src` }),
        node({ id: 2, label: 'File', name: 'x.ts', filePath: `${ROOT}/packages/a/src/x.ts` }),
      ],
      [],
      { rootPath: ROOT },
    );
    const files = model.elements.filter((e) => e.kind === 'file').map((e) => e.fqn);
    expect(files).toEqual(['packages.a.src.x.ts']);
    expect(files).not.toContain('packages.a.src');
  });

  it('skips an edge whose endpoint the analyser could not place on disk', () => {
    const model = projectArchitecture(
      [node({ id: 1, filePath: `${ROOT}/packages/a/x.ts` }), node({ id: 2, filePath: null })],
      [edge({ id: 1, sourceId: 1, targetId: 2 })],
      { rootPath: ROOT },
    );
    expect(model.relationships).toHaveLength(0);
  });

  it('does not duplicate evidence when the same import line is seen twice', () => {
    const model = projectArchitecture(
      twoNodes(),
      [
        edge({ id: 1, properties: { lineNumber: 7 } }),
        edge({ id: 2, properties: { lineNumber: 7 } }),
      ],
      { rootPath: ROOT },
    );
    expect(model.relationships).toHaveLength(1);
    expect(first(model.relationships).evidence).toHaveLength(1);
  });

  it('renders an empty model, a bare file path and a dangling parent without inventing data', () => {
    const empty = renderArchitectureSection(projectArchitecture([], [], { rootPath: ROOT }));
    expect(empty).toContain('No packages captured');
    expect(empty).toContain('No cross-package relationships');

    // A file-level edge with no recorded line renders the path alone, never `:null`.
    const noLine = projectArchitecture(twoNodes(), [edge({ properties: {} })], { rootPath: ROOT });
    const noLineHtml = renderArchitectureSection(noLine);
    expect(noLineHtml).not.toContain(':null');
    expect(noLineHtml).toContain('a.ts');

    // A parent that is not in the model stops the cycle walk rather than looping forever.
    const pkg = elementOfKind(projectArchitecture(twoNodes(), [], { rootPath: ROOT }), 'package');
    const orphan: ArchitectureModel = {
      elements: [{ ...pkg, parent: 'packages.ghost' }],
      relationships: [],
      specification: { elements: ['package'], relationships: [] },
      rootPath: ROOT,
    };
    expect(validateArchitectureModel(orphan)).toEqual([]);
  });

  it('renders a relationship that carries no evidence without hiding the gap', () => {
    const model = projectArchitecture(twoNodes(), [edge()], { rootPath: ROOT });
    const relationship: ArchitectureRelationship = { ...first(model.relationships), evidence: [] };
    const broken: ArchitectureModel = { ...model, relationships: [relationship] };
    const html = renderArchitectureSection(broken);
    expect(html).toContain('no evidence');
    expect(html).toContain('missing-evidence');
  });

  it('does not draw a line for a relationship whose endpoint is not a known package', () => {
    const model = projectArchitecture(twoNodes(), [edge()], { rootPath: ROOT });
    const relationship: ArchitectureRelationship = {
      ...first(model.relationships),
      target: 'packages.ghost',
    };
    const broken: ArchitectureModel = { ...model, relationships: [relationship] };
    const html = renderArchitectureSection(broken);
    // The dangling edge is listed (and flagged) but no SVG line is emitted for it.
    expect(html).toContain('dangling-reference');
    expect(html).not.toContain('data-rel-id="' + relationship.id + '" x1');
  });
});

describe('R-223 architecture view — one file, not a second one', () => {
  it('embeds the architecture as a section inside the existing evidence report', () => {
    const model = projectArchitecture(twoNodes(), [edge()], { rootPath: ROOT });
    const html = generateEvidenceGraphHtml({
      title: 'Audit',
      nodes: twoNodes(),
      edges: [edge()],
      architecture: model,
    });
    expect(html).toMatch(/^<!DOCTYPE html>/);
    expect(html).toContain('class="architecture"');
    expect(html).toContain('packages.analyzer');
    // Still one document — the embedded graph and the click script remain.
    expect(html).toContain('<script>');
  });

  it('stays backwards compatible when no architecture is supplied', () => {
    const html = generateEvidenceGraphHtml({ title: 'Audit', nodes: twoNodes(), edges: [edge()] });
    expect(html).not.toContain('class="architecture"');
    expect(html).not.toMatch(/https?:\/\//);
    expect(html).toMatch(/^<!DOCTYPE html>/);
  });
});
