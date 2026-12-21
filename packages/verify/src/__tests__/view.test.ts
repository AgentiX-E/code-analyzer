import { describe, expect, it } from 'vitest';

import {
  applyTheme,
  applyView,
  against,
  buildCapabilityCards,
  buildReceipt,
  countEdges,
  fixed,
  fromChart,
  fromProjectedGraph,
  parseStateChart,
  renderVerifyDashboard,
  type CapabilityCard,
  type ProjectedGraph,
} from '../index.js';

const CHART = [
  'stateDiagram-v2',
  '    direction LR',
  '    [*] --> idle',
  '    idle --> paying',
  '    paying --> done',
  '    done --> paying',
].join('\n');

const VERDICT = {
  kind: 'confirmed-finding' as const,
  violations: [{ counterexample: ['idle', 'paying', 'done'] }],
};

describe('projected graphs and chart parsing', () => {
  it('renders a projected graph and round-trips it through the parser', () => {
    const graph: ProjectedGraph = {
      initial: 'idle',
      states: ['idle', 'paying', 'done'],
      edges: [
        { from: 'idle', to: 'paying' },
        { from: 'paying', to: 'done', label: 'ok' },
        { from: 'done', to: 'paying', label: 'retry again' },
      ],
      trust: 'checked',
    };
    const chart = fromProjectedGraph(graph);
    expect(chart).toContain('%% projection trust: checked');
    expect(chart).toContain('paying --> done : ok');
    expect(chart).toContain('retry_again');
    const parsed = parseStateChart(chart);
    expect(parsed.initial).toBe('idle');
    expect(parsed.states).toEqual(['idle', 'paying', 'done']);
    expect(parsed.transitions).toHaveLength(4);
    expect(() => fromProjectedGraph({ ...graph, edges: [{ from: '', to: 'idle' }] })).toThrow(
      /state id must not be empty/,
    );
    expect(() => fromProjectedGraph({ ...graph, initial: 'ghost' })).toThrow(/not in states/);
  });

  it('parses comments, notes, classDefs and ignores unknown directives', () => {
    const chart = [
      'stateDiagram',
      '    %% comment',
      '    direction TB',
      '    [*] --> a',
      '    [*] --> b',
      '    a --> b : first',
      '    b --> [*]',
      '    note right of a',
      '      ignored text',
      '    end note',
      '    classDef breaks fill:#f00',
      '    class a breaks',
      '    state "Long name" as c',
      '    stray directive',
      '    a --> c',
      '    c --> b',
    ].join('\n');
    const parsed = parseStateChart(chart);
    expect(parsed.initial).toBe('a');
    expect(parsed.states).toEqual(['a', 'b', 'c']);
    expect(parsed.transitions.map((t) => `${t.from}->${t.to}`)).toEqual([
      '[*]->a',
      '[*]->b',
      'a->b',
      'b->[*]',
      'a->c',
      'c->b',
    ]);
    expect(parsed.transitions.find((t) => t.label === 'first')).toBeDefined();
    expect(() => parseStateChart('flowchart TD\n a --> b')).toThrow(/must start with stateDiagram/);
  });

  it('skips malformed transition lines in linear time without inventing states or edges', () => {
    const chart = [
      'stateDiagram-v2',
      '    --> orphan',
      '    a:b --> c',
      '    a -->',
      '    a --> c trailing',
      '    a --> c:',
      '    a --> c : labelled : twice',
      '    a --> c',
    ].join('\n');
    const parsed = parseStateChart(chart);
    expect(parsed.states).toEqual(['a', 'c']);
    expect(parsed.transitions).toEqual([
      { from: 'a', to: 'c', label: '' },
      { from: 'a', to: 'c', label: 'labelled : twice' },
      { from: 'a', to: 'c', label: '' },
    ]);
    // A pathological arrow/space run is parsed in one pass rather than backtracking.
    const hostile = `stateDiagram-v2\n    a${' '.repeat(5000)}-->b`;
    expect(parseStateChart(hostile).transitions).toEqual([{ from: 'a', to: 'b', label: '' }]);
  });
});

describe('view projection', () => {
  it('adds labels and numbered bug paths without adding edges or changing the verdict', () => {
    const edges = countEdges(CHART);
    const result = applyView(CHART, {
      verdict: VERDICT,
      labels: { idle: 'waiting\nfor payment', '[*]': 'ignored' },
      bugPathClass: true,
    });
    expect(result.verdictKind).toBe('confirmed-finding');
    expect(result.edgesBefore).toBe(edges);
    expect(result.edgesAfter).toBe(edges);
    expect(result.unchanged).toBe(true);
    expect(result.labelsApplied).toBe(1);
    expect(result.chart).toContain('idle : waiting for payment');
    expect(result.chart).toContain('%% BUG-1: idle -> paying -> done');
    expect(result.chart).toContain('%% BUG-1.2: paying -> done');
    expect(result.chart).toContain('classDef bugPath');
    expect(result.chart).toContain('class done bugPath');
    expect(result.chart).not.toContain('[*] : ignored');
  });

  it('never paints a suppressed or non-confirmed verdict with a bug path', () => {
    const result = applyView(CHART, {
      verdict: { kind: 'holds' },
      bugPathClass: true,
    });
    expect(result.labelsApplied).toBe(0);
    expect(result.chart).not.toContain('bugPath');
    expect(result.chart).not.toContain('BUG-1');
    const noViolations = applyView(CHART, {
      verdict: { kind: 'confirmed-finding' },
      bugPathClass: true,
    });
    expect(noViolations.chart).not.toContain('BUG-1');
    const off = applyView(CHART, { verdict: VERDICT, bugPathClass: false });
    expect(off.chart).not.toContain('BUG-1');
    expect(() => applyView('flowchart TD\n a --> b', { verdict: VERDICT })).toThrow(
      /must be a stateDiagram/,
    );
  });

  it('themes keep the grammar parseable and unknown themes fail', () => {
    for (const theme of ['default', 'blueprint', 'sketch'] as const) {
      const themed = applyTheme(CHART, theme);
      expect(themed).toContain(`%% theme: ${theme}`);
      expect(themed).toContain('classDef viewTheme');
      expect(parseStateChart(themed).states).toEqual(['idle', 'paying', 'done']);
    }
    expect(() => applyTheme(CHART, 'neon' as never)).toThrow(/unknown theme/);
  });

  it('fromChart builds a runnable machine skeleton and refuses no-initial charts', () => {
    const ir = fromChart(CHART, 'payment');
    expect(ir).toMatchObject({
      name: 'payment',
      initial: 'idle',
      states: ['idle', 'paying', 'done'],
      invariants: [],
    });
    expect(ir.transitions).toEqual([
      { from: 'idle', to: 'paying', label: '' },
      { from: 'paying', to: 'done', label: '' },
      { from: 'done', to: 'paying', label: '' },
    ]);
    expect(fromChart(CHART).name).toBe('from-chart');
    expect(() => fromChart('stateDiagram-v2\n a --> b')).toThrow(/no initial state/);
  });
});

describe('against and fixed', () => {
  const spec = {
    initial: 'idle',
    states: ['idle', 'paying', 'done'],
    transitions: [
      { from: 'idle', to: 'paying' },
      { from: 'paying', to: 'done' },
      { from: 'done', to: 'paying' },
    ],
    invariantIds: ['NoDoubleCharge'],
  };
  const sarif = { runs: [{ results: [{ ruleId: 'NoDoubleCharge' }] }] };

  it('reports agreement and every class of disagreement', () => {
    expect(against(spec, CHART, sarif)).toEqual({
      ok: true,
      issues: [],
      stateCount: 3,
      edgeCount: 3,
      ruleCount: 1,
    });
    expect(against({ ...spec, initial: 'other' }, CHART, sarif).issues[0]).toMatch(
      /initial state differs/,
    );
    expect(against({ ...spec, states: ['idle'] }, CHART, sarif).issues).toContain(
      "chart state 'paying' is not declared in spec",
    );
    expect(against({ ...spec, transitions: [] }, CHART, sarif).issues).toContain(
      'chart transition idle->paying is not declared in spec',
    );
    expect(against(spec, CHART, { runs: [{ results: [{ ruleId: 'Ghost' }] }] }).issues).toContain(
      "SARIF rule 'Ghost' is not declared in spec",
    );
    expect(
      against({ initial: 'idle', invariantIds: [] }, CHART, {
        runs: [{ results: [{ ruleId: 'X' }] }, { results: [] }],
      }).issues,
    ).toEqual([
      "SARIF rule 'X' is not declared in spec",
      'SARIF carries results although the spec declares no invariants',
    ]);
    expect(
      against({ initial: 'idle', states: ['idle'], invariantIds: [] }, CHART, { runs: [] })
        .stateCount,
    ).toBe(3);
  });

  it('describes resolved, introduced and unchanged defect sets', () => {
    const finding = { verdict: { kind: 'confirmed-finding', violations: [{}, {}] } };
    const clean = { verdict: { kind: 'holds' } };
    expect(fixed(finding, clean)).toEqual({
      beforeKind: 'confirmed-finding',
      afterKind: 'holds',
      beforeDefects: 2,
      afterDefects: 0,
      delta: -2,
      resolved: true,
      introduced: false,
    });
    expect(fixed(clean, finding)).toMatchObject({ introduced: true, resolved: false, delta: 2 });
    expect(fixed(clean, clean)).toMatchObject({ resolved: false, introduced: false, delta: 0 });
    expect(fixed({ verdict: { kind: 'confirmed-finding' } }, clean).beforeDefects).toBe(0);
  });
});

describe('verify dashboard', () => {
  const receipt = buildReceipt({
    obligationId: 'o1',
    verdict: 'holds',
    sourceSha: 'sha',
    backend: { id: 'b', digest: 'd'.repeat(64), source: 'repo', kind: 'in-repo' },
    evidence: { ok: true },
  });

  it('renders a self-contained console, including false-proven and receipt details', () => {
    const cards = buildCapabilityCards();
    const falseCard: CapabilityCard = {
      ...cards[0]!,
      lang: 'ghost',
      trust: 'proven',
      soundness: undefined,
    };
    const partialCard: CapabilityCard = {
      ...cards[0]!,
      lang: 'half',
      trust: 'proven',
      soundness: { frontend: true, backend: false },
    };
    const provenCard: CapabilityCard = {
      ...cards[0]!,
      lang: 'solid',
      trust: 'proven',
      soundness: { frontend: true, backend: true },
    };
    const html = renderVerifyDashboard({
      cards: [...cards, falseCard, partialCard, provenCard],
      chart: CHART,
      viewChart: applyView(CHART, { verdict: VERDICT, bugPathClass: true }).chart,
      receipt,
      title: 'Formal <console>',
    });
    expect(html).toContain('<title>Formal &lt;console&gt;</title>');
    expect(html).toContain('BUG-1');
    expect(html).toContain('false-proven');
    expect(html).toContain(receipt.receiptDigest);
    expect(html).not.toMatch(/<script\b/i);
    expect(html).not.toMatch(/fetch\s*\(/);
    expect(html).not.toMatch(/<link\b/i);
    expect(html).not.toMatch(/href="https?:/);
    // CSS-only interaction: trust chips filter the table, the panel switch shows the numbered path.
    expect(html).toContain('id="trust-all" checked');
    expect(html).toContain('id="trust-checked"');
    expect(html).toContain('data-trust="checked"');
    expect(html).toContain('data-trust="trusted/no-backend"');
    expect(html).toContain('for="trust-trusted-no-backend"');
    expect(html).toContain('id="panel-path"');
    expect(html).toContain('class="panel panel-path">BUG-1: idle -&gt; paying -&gt; done</pre>');
    expect(html).toContain('<details open><summary>Verdict and pinned digests</summary>');
    expect(html).toContain('<a href="#receipt">receipt</a>');
    // Accessibility: skip link, main landmark, scoped headers, caption, labels and focus styles.
    expect(html).toContain('<a class="skip-link" href="#main">Skip to main content</a>');
    expect(html).toContain('<main id="main">');
    expect(html).toContain(
      '<caption class="sr-only">Capability cards by language and trust class</caption>',
    );
    expect(html.match(/<th scope="col">/g)).toHaveLength(5);
    expect(html).toContain('aria-label="Sections"');
    expect(html).toContain('aria-label="Filter capability cards by trust class"');
    expect(html).toContain('aria-label="Projection panel"');
    expect(html).toContain('.skip-link:focus{');
    expect(html).toContain(':focus-visible');
    expect(html).toContain('@media (prefers-reduced-motion: reduce)');
    expect(html).toContain('body:has(#trust-checked:focus-visible) label[for="trust-checked"]');
    const minimal = renderVerifyDashboard({ cards, chart: CHART });
    expect(minimal).toContain('<title>Verification console</title>');
    expect(minimal).not.toContain('<section id="receipt">');
    expect(minimal).not.toContain('id="panel-path"');
    const emptyPath = renderVerifyDashboard({
      cards,
      chart: CHART,
      viewChart: 'stateDiagram-v2\n    %% BUG-1:   ',
    });
    expect(emptyPath).not.toContain('id="panel-path"');
  });
});
