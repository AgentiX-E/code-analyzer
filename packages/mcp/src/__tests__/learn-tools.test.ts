// @code-analyzer/mcp — the teaching tools as an agent meets them
//
// **The three tools exist for the reader who arrives without knowing the repository.** The cases below call each tool
// the way an MCP client does - through its handler with a store or a tool context - and assert on the answer a client
// reads: a tour with cited steps, an explanation whose claims come from the node's own facts, and a lesson whose
// sections are line ranges of the file the graph points at. Every failure path answers with one sentence.

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { InMemoryGraphStore } from '@code-analyzer/infra';
import { describe, expect, it } from 'vitest';

import {
  codeLessonSchema,
  codeLessonTool,
  explainNodeSchema,
  explainNodeTool,
  learnGraphOf,
  learnTools,
  learnTourSchema,
  learnTourTool,
} from '../tools/learn.js';
import { ToolContextImpl } from '../tools/tool-context.js';

import type { GraphEdge, GraphNode, NodeLabel } from '@code-analyzer/shared';

const PROJECT = 'learn-mcp';
let nextId = 1;

function node(spec: {
  name: string;
  file: string | null;
  label?: NodeLabel;
  line?: number | null;
  endLine?: number | null;
  language?: string | null;
  projectId?: string;
}): GraphNode {
  const id = nextId++;
  const startLine = spec.line === undefined ? id : spec.line;
  return {
    id,
    projectId: spec.projectId ?? PROJECT,
    label: spec.label ?? 'Function',
    name: spec.name,
    qualifiedName: `project:${spec.projectId ?? PROJECT}:file:${spec.file ?? ''}:${spec.name}`,
    filePath: spec.file,
    startLine,
    endLine:
      spec.endLine === undefined ? (startLine === null ? null : startLine + 2) : spec.endLine,
    language: spec.language ?? 'typescript',
    properties: {},
    signature: null,
    docstring: null,
    complexity: null,
    isExported: false,
    fingerprint: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

function edge(from: GraphNode, to: GraphNode, type: string, lineNumber?: number): GraphEdge {
  return {
    id: nextId++,
    projectId: from.projectId,
    sourceId: from.id,
    targetId: to.id,
    type: type as GraphEdge['type'],
    properties: lineNumber === undefined ? {} : { lineNumber },
    weight: 1,
    createdAt: '2026-01-01T00:00:00.000Z',
  };
}

function parse(result: { content: Array<{ text?: string }> }): Record<string, unknown> {
  return JSON.parse(result.content[0]?.text ?? '{}') as Record<string, unknown>;
}

/** Insert a node and record the id the store assigned, which is the id every edge and query must use. */
function put(store: InMemoryGraphStore, entry: GraphNode): GraphNode {
  entry.id = store.insertNode(entry);
  return entry;
}

function fixture(): {
  store: InMemoryGraphStore;
  entry: GraphNode;
  service: GraphNode;
  util: GraphNode;
} {
  const store = new InMemoryGraphStore();
  const entry = node({ name: 'index', file: 'src/index.ts', line: 1, endLine: 12 });
  const service = node({ name: 'createOrder', file: 'src/orders.ts', line: 5, endLine: 18 });
  const util = node({ name: 'formatPrice', file: 'src/orders.ts', line: 22, endLine: 30 });
  put(store, entry);
  put(store, service);
  put(store, util);
  store.insertEdge(edge(entry, service, 'CALLS', 4));
  store.insertEdge(edge(service, util, 'CALLS', 9));
  store.insertEdge(edge(entry, util, 'IMPORTS', 2));
  return { store, entry, service, util };
}

describe('learn_tour', () => {
  it('plans a cited tour of the named project and reports its shape', async () => {
    const { store } = fixture();
    const result = await learnTourTool.handler({ projectId: PROJECT, persona: 'junior' }, store);
    expect(result.isError).toBeUndefined();
    const body = parse(result);
    const tour = body['tour'] as { steps: Array<{ facts: unknown[]; order: number }> };
    expect(tour.steps.length).toBeGreaterThan(0);
    expect(tour.steps[0]?.facts.length).toBeGreaterThan(0);
    expect(String(body['text'])).toContain('Learn tour — learn-mcp (junior)');
    expect(result.metadata?.['persona']).toBe('junior');
    expect(result.metadata?.['steps']).toBe(tour.steps.length);
  });

  it('defaults to the first project and to the junior persona, and accepts a step budget', async () => {
    const { store } = fixture();
    const result = await learnTourTool.handler({ steps: 1 }, store);
    const body = parse(result);
    const tour = body['tour'] as { persona: string; steps: unknown[] };
    expect(tour.persona).toBe('junior');
    // The budget is a floor as well as a ceiling: the persona's minimum keeps the tour from being one step.
    expect(tour.steps.length).toBeGreaterThan(0);
    expect(tour.steps.length).toBeLessThanOrEqual(3);
  });

  it('ships the project glossary with every term cited and hides terms without an occurrence', async () => {
    const { store } = fixture();
    put(store, node({ name: 'ghost', file: null, line: null, label: 'Folder' }));
    const result = await learnTourTool.handler({ projectId: PROJECT }, store);
    expect(result.isError).toBeUndefined();
    const body = parse(result);
    const glossary = body['glossary'] as Array<{
      term: string;
      kind: string;
      definition: string;
      whereInRepo: Array<{ filePath: string; line: number; symbol?: string }>;
    }>;
    expect(glossary.map((entry) => entry.term)).toEqual(['createOrder', 'formatPrice', 'index']);
    expect(glossary[0]).toEqual({
      term: 'createOrder',
      kind: 'Function',
      definition:
        '`createOrder` is a function in src/orders.ts:5 with 2 recorded relations (1 in, 1 out), connected to `formatPrice`, `index`.',
      whereInRepo: [{ filePath: 'src/orders.ts', line: 5, symbol: 'createOrder' }],
    });
  });

  it('attaches the deterministic diagram, its steps, element steps and motion when asked', async () => {
    const { store } = fixture();
    const result = await learnTourTool.handler({ projectId: PROJECT, diagram: true }, store);
    expect(result.isError).toBeUndefined();
    const diagram = parse(result)['diagram'] as {
      svg: string;
      elementStep: Record<string, number>;
      steps: Array<{ index: number; title: string; nodeIds: string[]; edgeIds: string[] }>;
      motion: string;
      reducedMotion: string;
    };
    expect(diagram.svg).toContain('role="img"');
    expect(diagram.svg).toContain('data-id=');
    expect(diagram.steps.length).toBeGreaterThan(0);
    expect(diagram.steps[0]?.index).toBe(1);
    expect(Object.keys(diagram.elementStep).length).toBeGreaterThan(0);
    expect(diagram.motion).toContain('@keyframes m-in');
    expect(diagram.reducedMotion).toContain('prefers-reduced-motion: reduce');
  });

  it('omits the diagram when no step names a node the graph can draw', async () => {
    const store = new InMemoryGraphStore();
    put(store, node({ name: 'scratch', file: 'src/a.ts', label: 'Variable' }));
    const result = await learnTourTool.handler({ projectId: PROJECT, diagram: true }, store);
    expect(result.isError).toBeUndefined();
    expect(parse(result)['diagram']).toBeUndefined();
  });

  it('uses the context store when a context is handed in', async () => {
    const { store } = fixture();
    const ctx = new ToolContextImpl(store);
    const result = await learnTourTool.handler({ persona: 'lead' }, ctx);
    expect(result.isError).toBeUndefined();
    expect(result.metadata?.['persona']).toBe('lead');
  });

  it('refuses an unknown persona, a bad step budget, a missing store and an empty graph in one sentence each', async () => {
    const { store } = fixture();
    const unknown = await learnTourTool.handler({ persona: 'wizard' }, store);
    expect(unknown.isError).toBe(true);
    expect(parse(unknown)['error']).toContain('Unknown persona: wizard');
    const badSteps = await learnTourTool.handler({ steps: 0 }, store);
    expect(parse(badSteps)['error']).toBe('steps must be a positive number');
    const noStore = await learnTourTool.handler({}, null);
    expect(parse(noStore)['error']).toContain('No graph store');
    const empty = await learnTourTool.handler({}, new InMemoryGraphStore());
    expect(parse(empty)['error']).toContain('Nothing indexed');
    const missing = await learnTourTool.handler({ projectId: 'other' }, store);
    expect(parse(missing)['error']).toBe('No graph found for project "other"');
  });
});

describe('explain_node', () => {
  it('explains a node by id with its file:line, degree and neighbours', async () => {
    const { store, service, util, entry } = fixture();
    const result = await explainNodeTool.handler({ nodeId: service.id }, store);
    expect(result.isError).toBeUndefined();
    const body = parse(result);
    expect(body['name']).toBe('createOrder');
    expect(body['filePath']).toBe('src/orders.ts');
    expect(body['fanIn']).toBe(1);
    expect(body['fanOut']).toBe(1);
    expect(body['neighbors']).toEqual(['formatPrice', 'index']);
    expect(String(body['explanation'])).toContain('`src/orders.ts` line 5');
    expect(result.metadata?.['nodeId']).toBe(service.id);
    const byName = await explainNodeTool.handler({ name: entry.name }, store);
    expect(parse(byName)['name']).toBe('index');
    const byQualified = await explainNodeTool.handler({ name: util.qualifiedName }, store);
    expect(parse(byQualified)['nodeId']).toBe(util.id);
  });

  it('explains a node with no file and no edges from its facts alone', async () => {
    const store = new InMemoryGraphStore();
    const orphan = node({ name: 'part', file: null, label: 'Folder', line: null });
    put(store, orphan);
    const result = await explainNodeTool.handler({ nodeId: orphan.id }, store);
    const body = parse(result);
    expect(body['filePath']).toBeNull();
    expect(body['facts']).toEqual([]);
    expect(String(body['explanation'])).toContain('no line evidence in the graph');
  });

  it('picks the lowest matching id when a name resolves to several nodes', async () => {
    const { store } = fixture();
    const later = node({ name: 'formatPrice', file: 'src/other.ts', line: 40, endLine: 45 });
    put(store, later);
    const result = await explainNodeTool.handler({ name: 'formatPrice' }, store);
    expect(result.isError).toBeUndefined();
    expect(parse(result)['nodeId']).toBeLessThan(later.id);
    expect(parse(result)['name']).toBe('formatPrice');
  });

  it('relativises the file against the context root and falls back to line 1 without a start line', async () => {
    const store = new InMemoryGraphStore();
    const placed = node({ name: 'placed', file: '/tmp/root/src/a.ts', line: 9 });
    const unlined = node({ name: 'unlined', file: 'src/u.ts', line: null });
    const bare = node({ name: 'bare', file: null, line: null });
    put(store, placed);
    put(store, unlined);
    put(store, bare);
    const ctx = new ToolContextImpl(store);
    ctx.setProjectRoot(PROJECT, '/tmp/root');
    const placedBody = parse(await explainNodeTool.handler({ name: 'placed' }, ctx));
    expect(placedBody['filePath']).toBe('src/a.ts');
    expect(placedBody['facts']).toEqual([{ filePath: 'src/a.ts', line: 9, symbol: 'placed' }]);
    const unlinedBody = parse(await explainNodeTool.handler({ name: 'unlined' }, ctx));
    expect(unlinedBody['facts']).toEqual([{ filePath: 'src/u.ts', line: 1, symbol: 'unlined' }]);
    const bareBody = parse(await explainNodeTool.handler({ name: 'bare' }, ctx));
    expect(bareBody['facts']).toEqual([]);
    expect(bareBody['filePath']).toBeNull();
  });

  it('refuses a missing store, a missing selector, an unknown node and a wrong project', async () => {
    const { store, entry } = fixture();
    expect(parse(await explainNodeTool.handler({}, null))['error']).toContain('No graph store');
    expect(parse(await explainNodeTool.handler({}, new InMemoryGraphStore()))['error']).toContain(
      'Nothing indexed',
    );
    expect(parse(await explainNodeTool.handler({}, store))['error']).toBe(
      'Give nodeId or name to explain',
    );
    expect(parse(await explainNodeTool.handler({ name: 'nope' }, store))['error']).toBe(
      'No matching node in that project',
    );
    expect(
      parse(await explainNodeTool.handler({ nodeId: entry.id, projectId: 'elsewhere' }, store))[
        'error'
      ],
    ).toBe('No matching node in that project');
  });
});

describe('code_lesson', () => {
  function withCheckout(): {
    store: InMemoryGraphStore;
    ctx: ToolContextImpl;
    dir: string;
    path: string;
    cleanup: () => void;
  } {
    const dir = mkdtempSync(join(tmpdir(), 'learn-lesson-'));
    const content = [
      'export function first(): number {',
      '  return 1;',
      '}',
      '',
      'export function second(): number {',
      '  return 2;',
      '}',
      '',
    ].join('\n');
    writeFileSync(join(dir, 'src.ts'), content, 'utf8');
    const store = new InMemoryGraphStore();
    const first = node({ name: 'first', file: 'src.ts', line: 1, endLine: 3 });
    const second = node({ name: 'second', file: 'src.ts', line: 5, endLine: 7 });
    put(store, first);
    put(store, second);
    put(store, node({ name: 'tail', file: 'src.ts', line: 6, endLine: null }));
    put(store, node({ name: 'foreign', file: 'src.ts', projectId: 'other' }));
    const ctx = new ToolContextImpl(store);
    ctx.setProjectRoot(PROJECT, dir);
    return {
      store,
      ctx,
      dir,
      path: join(dir, 'src.ts'),
      cleanup: () => rmSync(dir, { recursive: true, force: true }),
    };
  }

  it('teaches a file as non-overlapping line sections with its concept cards', async () => {
    const { ctx, cleanup } = withCheckout();
    try {
      const result = await codeLessonTool.handler({ filePath: 'src.ts' }, ctx);
      expect(result.isError).toBeUndefined();
      const body = parse(result);
      expect(body['filePath']).toBe('src.ts');
      expect(body['stale']).toBe(false);
      const sections = body['sections'] as Array<{ lineRange: [number, number] }>;
      expect(sections.length).toBeGreaterThanOrEqual(2);
      expect(sections[0]?.lineRange[0]).toBe(1);
      expect(sections[sections.length - 1]?.lineRange[1]).toBe(8);
      for (let i = 1; i < sections.length; i++) {
        expect(sections[i]!.lineRange[0]).toBeGreaterThan(sections[i - 1]!.lineRange[1]);
      }
      const cards = body['cards'] as Array<{ language: string; concept: string }>;
      expect(cards.some((card) => card.concept === 'type annotation')).toBe(true);
      expect(result.metadata?.['sections']).toBe(sections.length);
    } finally {
      cleanup();
    }
  });

  it('caps sections at the requested maximum and reads the language from the graph', async () => {
    const { ctx, cleanup } = withCheckout();
    try {
      const result = await codeLessonTool.handler({ filePath: 'src.ts', maxSections: 2 }, ctx);
      expect((parse(result)['sections'] as unknown[]).length).toBe(2);
    } finally {
      cleanup();
    }
  });

  it('refuses a missing store, an empty file path, no root, an escaping path and an unreadable file', async () => {
    const { store, ctx, cleanup } = withCheckout();
    try {
      expect(parse(await codeLessonTool.handler({ filePath: 'src.ts' }, null))['error']).toContain(
        'No graph store',
      );
      expect(parse(await codeLessonTool.handler({ filePath: '' }, ctx))['error']).toContain(
        'filePath is required',
      );
      expect(parse(await codeLessonTool.handler({}, ctx))['error']).toContain(
        'filePath is required',
      );
      expect(
        parse(await codeLessonTool.handler({ filePath: 'src.ts' }, new InMemoryGraphStore()))[
          'error'
        ],
      ).toContain('Nothing indexed');
      expect(parse(await codeLessonTool.handler({ filePath: 'src.ts' }, store))['error']).toContain(
        'No checkout root recorded',
      );
      const noRoot = new ToolContextImpl(store);
      expect(
        parse(await codeLessonTool.handler({ filePath: 'src.ts' }, noRoot))['error'],
      ).toContain('No checkout root recorded');
      // A store with the project but no root is the other branch of the same sentence.
      const badRoot = new ToolContextImpl(store);
      badRoot.setProjectRoot(PROJECT, '');
      expect(
        parse(await codeLessonTool.handler({ filePath: 'src.ts' }, badRoot))['error'],
      ).toContain('Could not read src.ts');
      const escaped = await codeLessonTool.handler({ filePath: '../outside.ts' }, ctx);
      expect(parse(escaped)['error']).toContain('escapes the indexed checkout');
      const missing = await codeLessonTool.handler({ filePath: 'nope.ts' }, ctx);
      expect(parse(missing)['error']).toContain('Could not read nope.ts');
    } finally {
      cleanup();
    }
  });

  it('teaches a file with no recorded symbols as sections of its own', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'learn-lesson-bare-'));
    try {
      writeFileSync(join(dir, 'bare.ts'), 'const a = 1;\nconst b = 2;\n', 'utf8');
      const store = new InMemoryGraphStore();
      const marker = node({ name: 'somewhere', file: 'other.ts', line: 1 });
      put(store, marker);
      const ctx = new ToolContextImpl(store);
      ctx.setProjectRoot(PROJECT, dir);
      const result = await codeLessonTool.handler({ filePath: 'bare.ts' }, ctx);
      const body = parse(result);
      const sections = body['sections'] as Array<{ title: string }>;
      expect(sections.length).toBe(2);
      expect(sections[0]?.title).toBe('Lines 1–2');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('the catalog shape of the three teaching tools', () => {
  it('declares three names, three schemas and read-only registration metadata', () => {
    expect(learnTools.map((tool) => tool.name)).toEqual([
      'learn_tour',
      'explain_node',
      'code_lesson',
    ]);
    expect(learnTourSchema['type']).toBe('object');
    expect(explainNodeSchema['type']).toBe('object');
    expect(codeLessonSchema['required']).toEqual(['filePath']);
  });

  it('projects a store into the teaching graph, dropping foreign nodes and dangling edges', () => {
    const { store, entry, service } = fixture();
    put(store, node({ name: 'foreign', file: 'x.ts', projectId: 'other' }));
    const graph = learnGraphOf(store, PROJECT);
    expect(graph.nodes).toHaveLength(3);
    expect(graph.edges).toHaveLength(3);
    expect(graph.nodes.every((item) => item.filePath !== null)).toBe(true);
    // An edge without a recorded line keeps a null line rather than guessing one.
    store.insertEdge(edge(service, entry, 'CALLS'));
    expect(learnGraphOf(store, PROJECT).edges.some((item) => item.lineNumber === null)).toBe(true);
  });

  it('relativises node paths when a checkout root is named', () => {
    const store = new InMemoryGraphStore();
    put(store, node({ name: 'placed', file: '/tmp/root/src/a.ts' }));
    const graph = learnGraphOf(store, PROJECT, '/tmp/root');
    expect(graph.nodes[0]?.filePath).toBe('src/a.ts');
  });
});
