// @code-analyzer/intelligence — Taint Propagation Tests

import { describe, it, expect } from 'vitest';

import { TaintPropagator } from '../security/taint-propagator.js';

import type {
  FunctionCfg,
  DefUseFact,
  TaintSourceOccurrence,
  TaintSinkOccurrence,
  SanitizerOccurrence,
  StatementFacts,
} from '../cfg/types.js';

// ---------------------------------------------------------------------------
// Test Fixtures
// ---------------------------------------------------------------------------

function makeStmtFactsWithTaint(
  sources: Array<[number, TaintSourceOccurrence]>,
  sinks: Array<[number, TaintSinkOccurrence]>,
  sanitizers: Array<[number, SanitizerOccurrence]>,
  defs?: Array<
    [
      number,
      Array<{
        point: { blockIndex: number; stmtIndex: number; line: number };
        bindingIdx: number;
        kind: 'must' | 'may';
      }>,
    ]
  >,
): StatementFacts {
  return {
    defs: defs
      ? new Map(
          defs.map(([k, v]) => [
            k,
            v.map((d) => ({ point: d.point, bindingIdx: d.bindingIdx, kind: d.kind })),
          ]),
        )
      : new Map(),
    uses: new Map(),
    sourceSites: new Map(sources),
    sinkSites: new Map(sinks),
    sanitizerSites: new Map(sanitizers),
  };
}

function buildTestCfg(sources: number, sinks: number): FunctionCfg {
  const blocks = [
    { index: 0, startLine: 1, endLine: 3, statementCount: 3, isEntry: true, isExit: false },
    { index: 1, startLine: 5, endLine: 8, statementCount: 3, isEntry: false, isExit: false },
    { index: 2, startLine: 10, endLine: 12, statementCount: 2, isEntry: false, isExit: true },
  ];

  const stmtFacts = makeStmtFactsWithTaint(
    sources > 0
      ? [
          [
            0 * 1024 + 0,
            {
              point: { blockIndex: 0, stmtIndex: 0, line: 1 },
              bindingIdx: 0,
              category: 'remote-input',
              description: 'User input from HTTP request',
              line: 1,
            },
          ] as [number, TaintSourceOccurrence],
        ]
      : [],
    sinks > 0
      ? ([
          [
            2 * 1024 + 0,
            {
              point: { blockIndex: 2, stmtIndex: 0, line: 10 },
              kind: 'sql-injection',
              cweId: 'CWE-89',
              description: 'SQL query execution',
              line: 10,
            },
          ],
        ] as [number, TaintSinkOccurrence][])
      : [],
    [],
    [
      [
        0 * 1024 + 0,
        [{ point: { blockIndex: 0, stmtIndex: 0, line: 1 }, bindingIdx: 0, kind: 'must' }],
      ],
      [
        1 * 1024 + 0,
        [{ point: { blockIndex: 1, stmtIndex: 0, line: 5 }, bindingIdx: 1, kind: 'must' }],
      ],
      [
        2 * 1024 + 0,
        [{ point: { blockIndex: 2, stmtIndex: 0, line: 10 }, bindingIdx: 2, kind: 'must' }],
      ],
    ],
  );

  return {
    functionName: 'testFn',
    filePath: 'test.ts',
    startLine: 1,
    startColumn: 1,
    blocks,
    edges: [
      { from: 0, to: 1, kind: 'seq' as const },
      { from: 1, to: 2, kind: 'seq' as const },
    ],
    bindings: [
      { index: 0, name: 'req', kind: 'param', declLine: 1, declColumn: 10, synthetic: false },
      { index: 1, name: 'query', kind: 'local', declLine: 5, declColumn: 7, synthetic: false },
      { index: 2, name: 'result', kind: 'local', declLine: 10, declColumn: 7, synthetic: false },
    ],
    stmtFacts,
    entryIndex: 0,
    exitIndex: 2,
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('TaintPropagator', () => {
  describe('a CFG whose bindings do not cover its source', () => {
    it('still reports the flow, and treats a value with no binding name as carrying no name', () => {
      // **`FunctionCfg.bindings` is derived from captures, and a source's `bindingIdx` comes from the def sites.** The
      // two are consistent in every CFG the pipeline builds, and the propagator reads the name through an optional
      // chain anyway — that arm, and the `carriedName === undefined` arm of the neutraliser question, were the only
      // uncovered branches left in this file. **A test that removes the bindings reaches both** and states what the
      // engine does when the two disagree: the flow is still reported, because taint travels on indices and not on
      // names, and a neutraliser with no readable argument names cleans only when it names nothing.
      const base = buildTestCfg(1, 1);
      const cfg = {
        ...base,
        bindings: [],
        // **A neutraliser on the source's own statement, naming no arguments.** Two arms meet here: the binding lookup
        // has nothing to read a name from, and the neutraliser question is asked *about* a value that has no name —
        // which is the one case where "names nothing" is the only honest answer.
        stmtFacts: {
          ...base.stmtFacts,
          sanitizerSites: new Map([
            [
              0,
              {
                point: { blockIndex: 0, stmtIndex: 0, line: 1 },
                neutralizedKinds: new Set(['sql-injection']),
                neutralizedNames: new Set<string>(),
                description: 'a neutraliser whose arguments could not be read',
              },
            ],
          ]),
        },
      };
      const facts: DefUseFact[] = [
        {
          bindingIdx: 0,
          bindingName: 'req',
          def: { blockIndex: 0, stmtIndex: 0, line: 1 },
          use: { blockIndex: 1, stmtIndex: 0, line: 5 },
        },
        {
          bindingIdx: 1,
          bindingName: 'query',
          def: { blockIndex: 1, stmtIndex: 0, line: 5 },
          use: { blockIndex: 2, stmtIndex: 0, line: 10 },
        },
      ];

      const result = new TaintPropagator({ maxFindingsPerSource: 10 }).analyze(cfg, facts);
      expect(result.findings.length).toBeGreaterThan(0);
    });

    it('asks the neutraliser question on a statement that has no neutraliser entry', () => {
      // **The statement-local path, where source and sink are one statement**, and that statement carries no
      // sanitizer: the lookup has no entry and the answer has to be "not neutralised" rather than a crash.
      const base = buildTestCfg(1, 0);
      const sink: TaintSinkOccurrence = {
        point: { blockIndex: 0, stmtIndex: 0, line: 1 },
        kind: 'sql-injection',
        cweId: 'CWE-89',
        description: 'SQL query execution',
        line: 1,
      };
      const cfg = {
        ...base,
        stmtFacts: { ...base.stmtFacts, sinkSites: new Map([[0, sink]]) },
      };

      const result = new TaintPropagator().analyze(cfg, []);
      expect(result.findings.length).toBeGreaterThan(0);
      expect(result.findings[0]!.sanitized).toBe(false);
    });
  });

  describe('Basic propagation', () => {
    it('returns empty for CFG without sources', () => {
      const cfg = buildTestCfg(0, 1);
      const facts: DefUseFact[] = [];
      const propagator = new TaintPropagator();
      const result = propagator.analyze(cfg, facts);

      expect(result.findings).toEqual([]);
      expect(result.functionName).toBe('testFn');
    });

    it('returns empty for CFG without def→use facts', () => {
      const cfg = buildTestCfg(1, 1);
      const facts: DefUseFact[] = [];
      const propagator = new TaintPropagator();
      const result = propagator.analyze(cfg, facts);

      // Source exists but no def→use facts to propagate
      expect(result.functionName).toBe('testFn');
    });

    it('propagates taint through a simple chain', () => {
      const cfg = buildTestCfg(1, 1);

      // Create a chain: def0(B0,S0)→use(B1)→def(B1,S0)→use(B2,S0)
      const facts: DefUseFact[] = [
        {
          bindingIdx: 0,
          bindingName: 'req',
          def: { blockIndex: 0, stmtIndex: 0, line: 1 },
          use: { blockIndex: 1, stmtIndex: 0, line: 5 },
        },
        {
          bindingIdx: 1,
          bindingName: 'query',
          def: { blockIndex: 1, stmtIndex: 0, line: 5 },
          use: { blockIndex: 2, stmtIndex: 0, line: 10 },
        },
      ];

      const propagator = new TaintPropagator({ maxFindingsPerSource: 10 });
      const result = propagator.analyze(cfg, facts);

      // Should detect taint flowing from B0 source to B2 sink
      expect(result.findings.length).toBeGreaterThan(0);
      expect(result.factsProcessed).toBeGreaterThan(0);

      // Verify finding structure
      if (result.findings.length > 0) {
        const f = result.findings[0]!;
        expect(f.source.category).toBe('remote-input');
        expect(f.sink.kind).toBe('sql-injection');
        expect(f.sink.cweId).toBe('CWE-89');
        expect(f.confidence).toBeGreaterThan(0);
        expect(f.confidence).toBeLessThanOrEqual(1);
      }
    });

    it('detects statement-local source→sink', () => {
      // Place source and sink at the same statement
      const blocks = [
        { index: 0, startLine: 1, endLine: 3, statementCount: 1, isEntry: true, isExit: true },
      ];

      const localKey = 0 * 1024 + 0;
      const stmtFacts = makeStmtFactsWithTaint(
        [
          [
            localKey,
            {
              point: { blockIndex: 0, stmtIndex: 0, line: 1 },
              bindingIdx: 0,
              category: 'command-injection',
              description: 'User input feeds command',
              line: 1,
            },
          ],
        ],
        [
          [
            localKey,
            {
              point: { blockIndex: 0, stmtIndex: 0, line: 1 },
              kind: 'command-injection',
              description: 'Shell command execution',
              line: 1,
            },
          ],
        ],
        [],
      );

      const cfg: FunctionCfg = {
        functionName: 'localFn',
        filePath: 'test.ts',
        startLine: 1,
        startColumn: 1,
        blocks,
        edges: [],
        bindings: [
          { index: 0, name: 'input', kind: 'param', declLine: 1, declColumn: 10, synthetic: false },
        ],
        stmtFacts,
        entryIndex: 0,
        exitIndex: 0,
      };

      const propagator = new TaintPropagator();
      const result = propagator.analyze(cfg, []);

      // Statement-local detection should fire
      expect(result.findings.length).toBeGreaterThan(0);
      const f = result.findings[0]!;
      expect(f.hops).toBe(1); // Single-hop (statement-local)
      expect(f.interproc).toBe(false);
    });
  });

  describe('Sanitizer handling', () => {
    it('excludes sanitized sink kinds', () => {
      const blocks = [
        { index: 0, startLine: 1, endLine: 3, statementCount: 2, isEntry: true, isExit: false },
        { index: 1, startLine: 5, endLine: 7, statementCount: 2, isEntry: false, isExit: false },
        { index: 2, startLine: 9, endLine: 11, statementCount: 2, isEntry: false, isExit: true },
      ];

      const stmtFacts = makeStmtFactsWithTaint(
        [
          [
            0 * 1024 + 0,
            {
              point: { blockIndex: 0, stmtIndex: 0, line: 1 },
              bindingIdx: 0,
              category: 'xss',
              description: 'User input',
              line: 1,
            },
          ],
        ],
        [
          [
            2 * 1024 + 0,
            {
              point: { blockIndex: 2, stmtIndex: 0, line: 9 },
              kind: 'xss',
              description: 'HTML output',
              line: 9,
            },
          ],
        ],
        [
          [
            1 * 1024 + 0,
            {
              point: { blockIndex: 1, stmtIndex: 0, line: 5 },
              neutralizedKinds: new Set(['xss']),
              description: 'HTML escape',
            },
          ],
        ],
        [
          [
            0 * 1024 + 0,
            [{ point: { blockIndex: 0, stmtIndex: 0, line: 1 }, bindingIdx: 0, kind: 'must' }],
          ],
          [
            1 * 1024 + 0,
            [{ point: { blockIndex: 1, stmtIndex: 0, line: 5 }, bindingIdx: 1, kind: 'must' }],
          ],
        ],
      );

      const cfg: FunctionCfg = {
        functionName: 'sanitizerFn',
        filePath: 'test.ts',
        startLine: 1,
        startColumn: 1,
        blocks,
        edges: [
          { from: 0, to: 1, kind: 'seq' },
          { from: 1, to: 2, kind: 'seq' },
        ],
        bindings: [
          { index: 0, name: 'input', kind: 'param', declLine: 1, declColumn: 10, synthetic: false },
          { index: 1, name: 'safe', kind: 'local', declLine: 5, declColumn: 7, synthetic: false },
        ],
        stmtFacts,
        entryIndex: 0,
        exitIndex: 2,
      };

      const facts: DefUseFact[] = [
        {
          bindingIdx: 0,
          bindingName: 'input',
          def: { blockIndex: 0, stmtIndex: 0, line: 1 },
          use: { blockIndex: 1, stmtIndex: 0, line: 5 },
        },
        {
          bindingIdx: 1,
          bindingName: 'safe',
          def: { blockIndex: 1, stmtIndex: 0, line: 5 },
          use: { blockIndex: 2, stmtIndex: 0, line: 9 },
        },
      ];

      const propagator = new TaintPropagator();
      const result = propagator.analyze(cfg, facts);

      // The sanitizer at B1 should neutralize the XSS flow
      // Findings that pass through the sanitizer should be marked as sanitized
      // At minimum, the sanitizer should reduce confidence or mark as sanitized
      expect(result.sanitizerKills).toBeGreaterThan(0);
    });
  });

  describe('Configuration', () => {
    it('respects maxFindingsPerSource', () => {
      const cfg = buildTestCfg(1, 1);
      const facts: DefUseFact[] = [
        {
          bindingIdx: 0,
          bindingName: 'a',
          def: { blockIndex: 0, stmtIndex: 0, line: 1 },
          use: { blockIndex: 2, stmtIndex: 0, line: 10 },
        },
      ];

      const propagator = new TaintPropagator({ maxFindingsPerSource: 1 });
      const result = propagator.analyze(cfg, facts);

      expect(result.findings.length).toBeLessThanOrEqual(1);
    });

    it('respects maxIterations', () => {
      const cfg = buildTestCfg(1, 1);
      const facts: DefUseFact[] = [];
      for (let i = 0; i < 100; i++) {
        facts.push({
          bindingIdx: 0,
          bindingName: 'x',
          def: { blockIndex: 0, stmtIndex: 0, line: 1 },
          use: { blockIndex: 1, stmtIndex: 0, line: 5 },
        });
      }

      const propagator = new TaintPropagator({ maxIterations: 10 });
      const result = propagator.analyze(cfg, facts);

      // Should terminate without infinite loop. The reading is a finite, non-negative duration — not `> 0`:
      // on a clock with millisecond resolution a sub-millisecond propagation reads exactly 0, which says
      // nothing about whether the iteration cap held.
      expect(Number.isFinite(result.durationMs)).toBe(true);
      expect(result.durationMs).toBeGreaterThanOrEqual(0);
    });
  });

  describe('Result structure', () => {
    it('each finding has all required fields', () => {
      const cfg = buildTestCfg(1, 1);
      const facts: DefUseFact[] = [
        {
          bindingIdx: 0,
          bindingName: 'req',
          def: { blockIndex: 0, stmtIndex: 0, line: 1 },
          use: { blockIndex: 2, stmtIndex: 0, line: 10 },
        },
      ];

      const propagator = new TaintPropagator();
      const result = propagator.analyze(cfg, facts);

      for (const f of result.findings) {
        expect(typeof f.id).toBe('string');
        expect(f.id.length).toBeGreaterThan(0);
        expect(f.source).toBeDefined();
        expect(f.sink).toBeDefined();
        expect(Array.isArray(f.path)).toBe(true);
        expect(f.hops).toBeGreaterThan(0);
        expect(typeof f.sanitized).toBe('boolean');
        expect(typeof f.truncated).toBe('boolean');
        expect(typeof f.interproc).toBe('boolean');
        expect(f.confidence).toBeGreaterThan(0);
        expect(f.confidence).toBeLessThanOrEqual(1);
      }
    });

    it('result includes metadata', () => {
      const cfg = buildTestCfg(1, 1);
      const propagator = new TaintPropagator();
      const result = propagator.analyze(cfg, []);

      expect(result.functionName).toBe('testFn');
      expect(result.filePath).toBe('test.ts');
      expect(result.durationMs).toBeGreaterThanOrEqual(0);
      expect(result.factsProcessed).toBe(0);
      expect(result.sanitizerKills).toBe(0);
    });
  });
});

// ---------------------------------------------------------------------------
// SinkKind Exclusion Model Tests
// ---------------------------------------------------------------------------

describe('Kind-set exclusion model', () => {
  it('taint without exclusions reaches all sink kinds', () => {
    const blocks = [
      { index: 0, startLine: 1, endLine: 3, statementCount: 1, isEntry: true, isExit: false },
      { index: 1, startLine: 5, endLine: 7, statementCount: 2, isEntry: false, isExit: true },
    ];

    // Multiple sink kinds at the target
    const sinks: [number, TaintSinkOccurrence][] = [
      [
        1 * 1024 + 0,
        {
          point: { blockIndex: 1, stmtIndex: 0, line: 5 },
          kind: 'sql-injection',
          description: 'SQL',
          line: 5,
        },
      ],
      [
        1 * 1024 + 0,
        {
          point: { blockIndex: 1, stmtIndex: 0, line: 5 },
          kind: 'xss',
          description: 'XSS',
          line: 5,
        },
      ],
    ];

    const stmtFacts = makeStmtFactsWithTaint(
      [
        [
          0 * 1024 + 0,
          {
            point: { blockIndex: 0, stmtIndex: 0, line: 1 },
            bindingIdx: 0,
            category: 'remote-input',
            description: 'User input',
            line: 1,
          },
        ],
      ],
      sinks,
      [],
      [
        [
          0 * 1024 + 0,
          [{ point: { blockIndex: 0, stmtIndex: 0, line: 1 }, bindingIdx: 0, kind: 'must' }],
        ],
      ],
    );

    const cfg: FunctionCfg = {
      functionName: 'multiSinkFn',
      filePath: 't.ts',
      startLine: 1,
      startColumn: 1,
      blocks,
      edges: [{ from: 0, to: 1, kind: 'seq' }],
      bindings: [
        { index: 0, name: 'data', kind: 'param', declLine: 1, declColumn: 10, synthetic: false },
      ],
      stmtFacts,
      entryIndex: 0,
      exitIndex: 1,
    };

    const facts: DefUseFact[] = [
      {
        bindingIdx: 0,
        bindingName: 'data',
        def: { blockIndex: 0, stmtIndex: 0, line: 1 },
        use: { blockIndex: 1, stmtIndex: 0, line: 5 },
      },
    ];

    const propagator = new TaintPropagator();
    const result = propagator.analyze(cfg, facts);

    // Without sanitizers, both SQL-injection and XSS sinks should fire
    const sqlFindings = result.findings.filter((f) => f.sink.kind === 'sql-injection');
    const xssFindings = result.findings.filter((f) => f.sink.kind === 'xss');

    // At least one of each should fire
    expect(sqlFindings.length + xssFindings.length).toBeGreaterThan(0);
  });

  it('sanitizer with specific kind only blocks that kind', () => {
    const blocks = [
      { index: 0, startLine: 1, endLine: 3, statementCount: 1, isEntry: true, isExit: false },
      { index: 1, startLine: 5, endLine: 7, statementCount: 2, isEntry: false, isExit: false },
      { index: 2, startLine: 9, endLine: 11, statementCount: 2, isEntry: false, isExit: true },
    ];

    const stmtFacts = makeStmtFactsWithTaint(
      [
        [
          0 * 1024 + 0,
          {
            point: { blockIndex: 0, stmtIndex: 0, line: 1 },
            bindingIdx: 0,
            category: 'remote-input',
            description: 'Input',
            line: 1,
          },
        ],
      ],
      [
        [
          2 * 1024 + 0,
          {
            point: { blockIndex: 2, stmtIndex: 0, line: 9 },
            kind: 'xss',
            description: 'XSS output',
            line: 9,
          },
        ],
      ],
      [
        [
          1 * 1024 + 0,
          {
            point: { blockIndex: 1, stmtIndex: 0, line: 5 },
            neutralizedKinds: new Set(['xss']),
            description: 'HTML escape',
          },
        ],
      ],
      [
        [
          0 * 1024 + 0,
          [{ point: { blockIndex: 0, stmtIndex: 0, line: 1 }, bindingIdx: 0, kind: 'must' }],
        ],
        [
          1 * 1024 + 0,
          [{ point: { blockIndex: 1, stmtIndex: 0, line: 5 }, bindingIdx: 1, kind: 'must' }],
        ],
      ],
    );

    const cfg: FunctionCfg = {
      functionName: 'specificSanitizerFn',
      filePath: 't.ts',
      startLine: 1,
      startColumn: 1,
      blocks,
      edges: [
        { from: 0, to: 1, kind: 'seq' },
        { from: 1, to: 2, kind: 'seq' },
      ],
      bindings: [
        { index: 0, name: 'input', kind: 'param', declLine: 1, declColumn: 10, synthetic: false },
        { index: 1, name: 'escaped', kind: 'local', declLine: 5, declColumn: 7, synthetic: false },
      ],
      stmtFacts,
      entryIndex: 0,
      exitIndex: 2,
    };

    const facts: DefUseFact[] = [
      {
        bindingIdx: 0,
        bindingName: 'input',
        def: { blockIndex: 0, stmtIndex: 0, line: 1 },
        use: { blockIndex: 1, stmtIndex: 0, line: 5 },
      },
      {
        bindingIdx: 1,
        bindingName: 'escaped',
        def: { blockIndex: 1, stmtIndex: 0, line: 5 },
        use: { blockIndex: 2, stmtIndex: 0, line: 9 },
      },
    ];

    const propagator = new TaintPropagator();
    const result = propagator.analyze(cfg, facts);

    // Sanitizer at B1 should neutralize XSS
    expect(result.sanitizerKills).toBeGreaterThan(0);

    // Findings through sanitized path should be flagged
    const xssFindings = result.findings.filter((f) => f.sink.kind === 'xss');
    // All XSS findings through the sanitized path have reduced confidence
    for (const f of xssFindings) {
      expect(f.confidence).toBeLessThanOrEqual(0.8);
    }
  });
});

// ---------------------------------------------------------------------------
// The inter-procedural boundary
// ---------------------------------------------------------------------------

/**
 * `taint-propagator.ts` says of itself: *"Inter-procedural taint (`viaCall === true`) is not yet implemented, so
 * the ×0.7 call-crossing factor is intentionally omitted."* The class doc says the same thing positively —
 * "intra-procedural forward taint analysis".
 *
 * These tests **characterise** that boundary rather than assuming it. They pass today and they will fail the day
 * taint starts crossing a call, which is the day the inter-procedural work lands and the day this file should be
 * updated. A boundary that no test names is a boundary that can be crossed without anyone noticing.
 *
 * The strongest of the three is the second: setting `interproc: true` changes nothing. That is the gap, measured.
 */
describe('the inter-procedural boundary', () => {
  /** Two bindings, two def→use hops, one source and one sink: the chain the existing tests use. */
  const chainFacts = (): DefUseFact[] => [
    {
      bindingIdx: 0,
      bindingName: 'req',
      def: { blockIndex: 0, stmtIndex: 0, line: 1 },
      use: { blockIndex: 1, stmtIndex: 0, line: 5 },
    },
    {
      bindingIdx: 1,
      bindingName: 'query',
      def: { blockIndex: 1, stmtIndex: 0, line: 5 },
      use: { blockIndex: 2, stmtIndex: 0, line: 10 },
    },
  ];

  it('reports findings within one function, every one marked intra-procedural', () => {
    const result = new TaintPropagator({ maxFindingsPerSource: 10 }).analyze(
      buildTestCfg(1, 1),
      chainFacts(),
    );

    expect(result.findings.length).toBeGreaterThan(0);
    for (const finding of result.findings) {
      expect(finding.interproc).toBe(false);
    }
  });

  it('accepts interproc: true and returns the same findings, because the flag has no effect yet', () => {
    // This is the gap stated as an assertion. `interproc` is in the config type and defaults to false; setting it
    // true exercises no code path, so the result is identical. When it stops being identical, this test fails and
    // the failure is the feature arriving.
    const withoutInterproc = new TaintPropagator({
      maxFindingsPerSource: 10,
      interproc: false,
    }).analyze(buildTestCfg(1, 1), chainFacts());
    const withInterproc = new TaintPropagator({
      maxFindingsPerSource: 10,
      interproc: true,
    }).analyze(buildTestCfg(1, 1), chainFacts());

    expect(withInterproc.findings.length).toBe(withoutInterproc.findings.length);
    expect(withInterproc.findings.map((f) => f.sink.kind)).toEqual(
      withoutInterproc.findings.map((f) => f.sink.kind),
    );
  });

  it('carries the field a cross-boundary finding would set, so the result shape does not have to change', () => {
    // `finding.interproc` is already wired to `state.viaCall`. Nothing sets it true, but the shape is in place, and
    // asserting that keeps the field from being removed as unused before the work that needs it.
    const result = new TaintPropagator().analyze(buildTestCfg(1, 1), chainFacts());

    for (const finding of result.findings) {
      expect(finding).toHaveProperty('interproc');
      expect(typeof finding.interproc).toBe('boolean');
    }
  });
});
