import { mkdtempSync, readFileSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { InMemoryGraphStore } from '@code-analyzer/infra';
import { describe, expect, it } from 'vitest';

import { createTestNode } from '../../../infra/src/__tests__/helpers.js';
import {
  formatLearnText,
  learnGraphFromStore,
  learnRepository,
  renderGlossarySection,
  renderLearnHtml,
  writeLearnReport,
} from '../commands/learn.js';

import type { LearnGraph } from '@code-analyzer/intelligence';
import type { LearnTour } from '@code-analyzer/shared';

function buildStore(): InMemoryGraphStore {
  const store = new InMemoryGraphStore();
  const ids: number[] = [];
  const files: [string, string][] = [
    ['index.ts', 'src/index.ts'],
    ['orders.ts', 'src/orders.ts'],
    ['billing.ts', 'src/billing.ts'],
    ['store.ts', 'src/store.ts'],
    ['events.ts', 'src/events.ts'],
    ['config.ts', 'src/config.ts'],
  ];
  for (const [name, filePath] of files) {
    ids.push(
      store.insertNode(
        createTestNode({
          projectId: 'p1',
          label: 'File',
          name,
          qualifiedName: filePath,
          filePath,
          startLine: 1,
        }),
      ),
    );
  }
  const foreign = store.insertNode(
    createTestNode({
      projectId: 'p2',
      label: 'File',
      name: 'other.ts',
      qualifiedName: 'other/other.ts',
      filePath: 'other/other.ts',
      startLine: 1,
    }),
  );
  store.insertEdge({
    projectId: 'p1',
    sourceId: ids[0]!,
    targetId: ids[1]!,
    type: 'CALLS',
    properties: { lineNumber: 5 },
  });
  store.insertEdge({
    projectId: 'p1',
    sourceId: ids[1]!,
    targetId: ids[2]!,
    type: 'IMPORTS',
  });
  store.insertEdge({
    projectId: 'p1',
    sourceId: ids[0]!,
    targetId: ids[3]!,
    type: 'CALLS',
    properties: { lineNumber: 7 },
  });
  store.insertEdge({
    projectId: 'p1',
    sourceId: ids[0]!,
    targetId: foreign,
    type: 'CALLS',
  });
  return store;
}

function customTour(overrides: Partial<LearnTour> = {}): LearnTour {
  return {
    id: 'tour:t:junior:abc',
    projectId: 't',
    persona: 'junior',
    graphVersion: 'a'.repeat(64),
    steps: [
      {
        order: 1,
        title: 'File: a',
        goal: 'Read a.',
        nodeIds: [1, 2],
        facts: [{ filePath: 'src/a.ts', line: 1 }],
        whyHere: 'entry point',
        estimateSeconds: 50,
      },
      {
        order: 2,
        title: 'Module: b',
        goal: 'Read b.',
        nodeIds: [1, 2, 3, 99],
        facts: [{ filePath: 'src/a.ts', line: 3 }],
        whyHere: 'fan-in 2',
        estimateSeconds: 50,
      },
    ],
    ...overrides,
  };
}

describe('learn from a store', () => {
  it('reduces a store to one project and keeps only internal edges', () => {
    const graph = learnGraphFromStore(buildStore(), 'p1');
    expect(graph.nodes).toHaveLength(6);
    expect(graph.nodes.every((node) => node.qualifiedName.startsWith('src/'))).toBe(true);
    expect(graph.edges).toHaveLength(3);
    expect(
      graph.edges.map((edge) => `${edge.sourceId}>${edge.targetId}:${edge.lineNumber}`),
    ).toEqual(['1>2:5', '2>3:null', '1>4:7']);
  });

  it('reports every failure as one sentence instead of an empty tour', async () => {
    const badPersona = await learnRepository({ persona: 'guru' as never }, buildStore());
    expect(badPersona.success).toBe(false);
    expect(badPersona.error).toContain('Unknown persona: guru');
    const zeroSteps = await learnRepository({ steps: 0 }, buildStore());
    expect(zeroSteps.error).toBe('steps must be a positive number');
    const nanSteps = await learnRepository({ steps: Number.NaN }, buildStore());
    expect(nanSteps.error).toBe('steps must be a positive number');
    const noCheckout = await learnRepository({});
    expect(noCheckout.error).toBe(
      'No checkout named: pass --directory with the repository to tour',
    );
    const emptyStore = await learnRepository({}, new InMemoryGraphStore());
    expect(emptyStore.error).toBe(
      'Nothing indexed: the store is empty, so there is no graph to tour',
    );
    const throwsString = {
      getProjectIds: () => {
        // eslint-disable-next-line @typescript-eslint/only-throw-error -- a non-Error throw exercises the string branch
        throw 'boom';
      },
    } as unknown as InMemoryGraphStore;
    const stringError = await learnRepository({}, throwsString);
    expect(stringError.error).toBe('boom');
    const missing = await learnRepository({ directory: '/tmp/definitely-no-such-checkout-xyz' });
    expect(missing.success).toBe(false);
    expect(missing.error).toContain('Path does not exist');
  });

  it('prints text, JSON and HTML, honouring the project and the step budget', async () => {
    const store = buildStore();
    const text = await learnRepository({ steps: 6 }, store);
    expect(text.success).toBe(true);
    expect(text.output).toContain('Learn tour — p1 (junior), 6 steps');
    expect(text.output).toContain('1. File: index.ts');
    expect(text.output).toContain('quiz: Which file contains');
    expect(text.tour?.steps).toHaveLength(6);
    const json = await learnRepository({ projectId: 'p1', format: 'json' }, store);
    expect(json.success).toBe(true);
    expect((JSON.parse(json.output) as { steps: unknown[] }).steps).toHaveLength(6);
    const html = await learnRepository({ projectId: 'p1', persona: 'lead', format: 'html' }, store);
    expect(html.success).toBe(true);
    expect(html.output).toContain('<!DOCTYPE html>');
    expect(html.output).toContain('<svg');
    // **The report is interactive offline**: one inline viewer script, no external script and no external URL
    // other than the SVG namespace identifier.
    expect(html.output).toContain('data-viewer');
    expect(html.output).toContain('data-viewer-action="next"');
    expect(html.output).toContain('<script>');
    expect(html.output).not.toMatch(/<script[^>]+src=/u);
    expect(html.output.replace(/http:\/\/www\.w3\.org\/2000\/svg/gu, '')).not.toMatch(
      /https?:\/\//u,
    );
    expect(html.output).toContain('persona lead');
    expect(html.output).toContain('<section class="glossary" aria-label="Project glossary">');
    expect(html.output).toContain('<dt><code>index.ts</code><span class="kind">File</span></dt>');
    expect(html.output).toContain('<code>src/index.ts:1</code>');
  });

  it('indexes a checkout when no store is handed in', { timeout: 60_000 }, async () => {
    const root = mkdtempSync(join(tmpdir(), 'learn-checkout-'));
    try {
      mkdirSync(join(root, 'src'), { recursive: true });
      writeFileSync(
        join(root, 'src', 'orders.ts'),
        [
          'export function createOrder(): string {',
          '  return placeOrder();',
          '}',
          'function placeOrder(): string {',
          "  return 'ok';",
          '}',
          '',
        ].join('\n'),
      );
      const result = await learnRepository({ directory: root, projectId: 'mini' });
      expect(result.success).toBe(true);
      expect(result.output).toContain('Learn tour — mini (junior)');
      expect(result.tour?.steps.length).toBeGreaterThan(0);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('learn HTML and text rendering', () => {
  it('renders the tour diagram with a level per step and skips nodes the graph does not hold', () => {
    const graph: LearnGraph = {
      nodes: [
        {
          id: 1,
          label: 'File',
          name: 'a',
          qualifiedName: 'a',
          filePath: 'src/a.ts',
          startLine: null,
          language: 'typescript',
        },
        {
          id: 2,
          label: 'Module',
          name: 'b',
          qualifiedName: 'b',
          filePath: null,
          startLine: null,
          language: null,
        },
        {
          id: 3,
          label: 'File',
          name: 'c',
          qualifiedName: 'c',
          filePath: 'src/c.ts',
          startLine: 4,
          language: 'typescript',
        },
      ],
      edges: [
        { sourceId: 1, targetId: 2, type: 'CALLS', lineNumber: null },
        { sourceId: 1, targetId: 3, type: 'CALLS', lineNumber: null },
        { sourceId: 1, targetId: 3, type: 'CONTAINS', lineNumber: 2 },
      ],
    };
    const html = renderLearnHtml(customTour(), graph);
    expect(html).toContain('<figure class="diagram-viewer"');
    expect(html).toContain('<figcaption>3 nodes and 2 edges along the tour</figcaption>');
    expect(html).toContain('data-step="1"');
    expect(html).toContain('data-viewer-passport');
    expect(html).toContain('data-viewer-map');
    expect(html).toContain('data-viewer-data');
    expect(html).toContain('src/a.ts:3');
    expect(html).toContain('@media (prefers-reduced-motion: reduce)');
  });

  it('renders no diagram when a tour has no steps, and still shows the header', () => {
    const html = renderLearnHtml(customTour({ steps: [] }), { nodes: [], edges: [] });
    expect(html).not.toContain('<figure');
    expect(html).not.toContain('data-viewer');
    expect(html).not.toContain('Project glossary');
    expect(html).toContain('0 steps · persona junior');
    expect(html).toContain('Learn t');
  });

  it('renders the project glossary section with citations and nothing when empty', () => {
    expect(renderGlossarySection([])).toBe('');
    const html = renderGlossarySection([
      {
        term: 'createOrder',
        kind: 'Function',
        definition: '`createOrder` is a function in src/orders.ts:5 with no recorded relations.',
        whereInRepo: [{ filePath: 'src/orders.ts', line: 5, symbol: 'createOrder' }],
      },
    ]);
    expect(html).toContain('<section class="glossary" aria-label="Project glossary">');
    expect(html).toContain('<dt><code>createOrder</code><span class="kind">Function</span></dt>');
    expect(html).toContain('<code>src/orders.ts:5</code>');
    expect(html).toContain('no recorded relations');
  });

  it('formats text with the goal line and a quiz line only where a quiz exists', () => {
    const text = formatLearnText(customTour());
    expect(text).toContain('Learn tour — t (junior), 2 steps');
    expect(text).toContain('1. File: a');
    expect(text).toContain('    Read a.');
    expect(text).not.toContain('quiz:');
    const quizTour = customTour({
      steps: [
        {
          ...customTour().steps[0]!,
          quiz: { question: 'Which file?', options: ['a', 'b'], correctIndex: 0, because: 'a' },
        },
      ],
    });
    expect(formatLearnText(quizTour)).toContain('quiz: Which file?');
  });

  it('writes the report to disk when asked', () => {
    const dir = mkdtempSync(join(tmpdir(), 'learn-out-'));
    try {
      const path = join(dir, 'report.html');
      writeLearnReport(path, '<html>ok</html>');
      expect(readFileSync(path, 'utf8')).toBe('<html>ok</html>');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
