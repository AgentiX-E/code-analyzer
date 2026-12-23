// @code-analyzer/verify — the generic evaluation contract (issue #102): pure metrics with one
// rounding rule, a versioned probe schema, a threshold table that refuses missing metrics, a
// deterministic evidence report and a decision trace whose digest covers every gating field.

import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import {
  buildEvidenceReport,
  canonicalJson,
  clusterPurity,
  decisionTrace,
  digestOf,
  EVIDENCE_SCHEMA,
  evaluateThresholds,
  METRIC_DECIMALS,
  mrr,
  ndcgAtK,
  pairwiseMetrics,
  parseProbeSet,
  precisionAtK,
  PROBE_SCHEMA,
  probeSetProblems,
  recallAtK,
  roundMetric,
  runDecisionMatrix,
  traceLogJson,
} from '../index.js';

describe('pure metrics', () => {
  it('rounds to a fixed number of decimals and refuses non-finite values', () => {
    expect(METRIC_DECIMALS).toBe(4);
    expect(roundMetric(0.12345)).toBe(0.1235);
    expect(roundMetric(2 / 3)).toBe(0.6667);
    expect(() => roundMetric(Number.NaN)).toThrow(RangeError);
    expect(() => roundMetric(Number.POSITIVE_INFINITY)).toThrow(RangeError);
  });

  it('computes recall@k over set membership and refuses an empty relevant set as zero', () => {
    expect(recallAtK(['a', 'b', 'c', 'd'], ['b', 'd'], 2)).toBe(0.5);
    expect(recallAtK(['a', 'b', 'c', 'd'], ['b', 'd'], 4)).toBe(1);
    expect(recallAtK(['a', 'a', 'b'], ['b'], 3)).toBe(1);
    expect(recallAtK(['a'], [], 1)).toBe(0);
    expect(() => recallAtK(['a'], ['a'], 0)).toThrow(RangeError);
    expect(() => recallAtK(['a'], ['a'], 1.5)).toThrow(RangeError);
  });

  it('computes precision@k with k as the denominator even for a short list', () => {
    expect(precisionAtK(['a', 'b', 'c'], ['a', 'c'], 2)).toBe(0.5);
    expect(precisionAtK(['a'], ['a'], 3)).toBe(0.3333);
    expect(precisionAtK(['a', 'a'], ['a'], 2)).toBe(0.5);
    expect(precisionAtK([], ['a'], 1)).toBe(0);
    expect(() => precisionAtK([], [], -1)).toThrow(RangeError);
  });

  it('computes MRR from the first relevant position', () => {
    expect(mrr(['a', 'b', 'c'], ['b'])).toBe(0.5);
    expect(mrr(['a', 'b', 'c'], ['c', 'a'])).toBe(1);
    expect(mrr(['a', 'b'], ['z'])).toBe(0);
    expect(mrr([], ['a'])).toBe(0);
  });

  it('computes nDCG@k over graded gains and returns zero for an all-zero ideal', () => {
    const gains = new Map([
      ['a', 3],
      ['b', 2],
      ['c', 1],
    ]);
    expect(ndcgAtK(['a', 'b', 'c'], gains, 3)).toBe(1);
    const reversed = ndcgAtK(['c', 'b', 'a'], gains, 3);
    expect(reversed).toBeLessThan(1);
    expect(reversed).toBeGreaterThan(0);
    expect(ndcgAtK(['a'], gains, 1)).toBe(1);
    expect(ndcgAtK(['a'], new Map([['a', 0]]), 1)).toBe(0);
    expect(ndcgAtK(['a'], new Map(), 1)).toBe(0);
    expect(ndcgAtK(['z'], gains, 2)).toBe(0);
    expect(() => ndcgAtK(['a'], new Map([['a', -1]]), 1)).toThrow(RangeError);
    expect(() => ndcgAtK(['a'], new Map([['a', Number.NaN]]), 1)).toThrow(RangeError);
  });

  it('computes pairwise counts, precision, recall and F1', () => {
    expect(pairwiseMetrics(['a', 'b', 'c'], ['b', 'c', 'd'])).toEqual({
      tp: 2,
      fp: 1,
      fn: 1,
      precision: 0.6667,
      recall: 0.6667,
      f1: 0.6667,
    });
    expect(pairwiseMetrics(['a'], ['a'])).toMatchObject({ tp: 1, fp: 0, fn: 0, f1: 1 });
    expect(pairwiseMetrics([], [])).toMatchObject({ precision: 0, recall: 0, f1: 0 });
    expect(pairwiseMetrics([], ['x'])).toMatchObject({ precision: 0, recall: 0, f1: 0 });
    expect(pairwiseMetrics(['x'], [])).toMatchObject({ precision: 0, recall: 0, f1: 0 });
  });

  it('computes cluster purity over labelled items only', () => {
    const labels = new Map([
      ['a', 'x'],
      ['b', 'x'],
      ['c', 'y'],
      ['d', 'z'],
    ]);
    expect(clusterPurity([['a', 'b'], ['c']], labels)).toBe(1);
    expect(clusterPurity([['a', 'b', 'c'], ['d']], labels)).toBe(0.75);
    expect(clusterPurity([['d'], ['b', 'c']], labels)).toBe(0.6667);
    expect(clusterPurity([['unlabelled']], labels)).toBe(0);
    expect(clusterPurity([], labels)).toBe(0);
  });
});

describe('probe sets and threshold gates', () => {
  const valid = {
    schema: PROBE_SCHEMA,
    cases: [
      {
        id: 'one',
        fixture: 'fixtures/one',
        relevant: ['a', 'b'],
        gains: { b: 2, a: 1 },
        decision: { gate: 'review', allow: true, code: 'OK' },
      },
      { id: 'two', fixture: 'fixtures/two' },
    ],
  };

  it('accepts a minimal and a fully populated probe set', () => {
    expect(probeSetProblems(valid)).toEqual([]);
    expect(probeSetProblems({ schema: PROBE_SCHEMA, cases: [{ id: 'x', fixture: 'f' }] })).toEqual(
      [],
    );
  });

  it('names every shape error in a malformed probe set', () => {
    expect(probeSetProblems('nope')).toEqual(['probe set must be an object']);
    expect(probeSetProblems({ schema: 'v0', cases: [] })).toEqual([
      `schema must be "${PROBE_SCHEMA}"`,
      'cases must be a non-empty array',
    ]);
    const problems = probeSetProblems({
      schema: PROBE_SCHEMA,
      cases: [
        'not-an-object',
        {
          id: '',
          fixture: '',
          relevant: 'a',
          gains: 'no',
          decision: 'no',
        },
        {
          id: 'dup',
          fixture: 'f',
          relevant: ['x', 'x', ''],
          gains: { '': 1, bad: -1, worse: Number.NaN },
          decision: { gate: '', allow: 'yes', code: '' },
        },
        { id: 'dup', fixture: 'f' },
      ],
    });
    for (const fragment of [
      'cases[0] must be an object',
      'cases[1].id must be a non-empty string',
      'cases[1].fixture must be a non-empty string',
      'cases[1].relevant must be an array of ids',
      'cases[1].gains must be an object of non-negative numbers',
      'cases[1].decision must be an object',
      'cases[2].relevant[1] "x" is duplicated',
      'cases[2].relevant[2] must be a non-empty string',
      'cases[2].gains has an empty id',
      'cases[2].gains["bad"] must be a finite non-negative number',
      'cases[2].gains["worse"] must be a finite non-negative number',
      'cases[2].decision.gate must be a non-empty string',
      'cases[2].decision.allow must be a boolean',
      'cases[2].decision.code must be a non-empty string',
      'cases[3].id "dup" is duplicated',
    ]) {
      expect(problems.join('\n')).toContain(fragment);
    }
  });

  it('parses a valid set, sorts gains and defaults absent fields, and throws on problems', () => {
    const parsed = parseProbeSet(valid);
    expect(parsed.schema).toBe(PROBE_SCHEMA);
    expect(parsed.cases[0]).toEqual({
      id: 'one',
      fixture: 'fixtures/one',
      relevant: ['a', 'b'],
      gains: { a: 1, b: 2 },
      decision: { gate: 'review', allow: true, code: 'OK' },
    });
    expect(parsed.cases[1]).toEqual({
      id: 'two',
      fixture: 'fixtures/two',
      relevant: [],
      gains: {},
      decision: null,
    });
    expect(Object.keys(parsed.cases[0]?.gains ?? {})).toEqual(['a', 'b']);
    expect(() => parseProbeSet({ schema: PROBE_SCHEMA, cases: [] })).toThrow(/invalid probe set/);
  });

  it('evaluates thresholds by sorted metric name and refuses a missing metric', () => {
    const report = evaluateThresholds(
      { zeta: 1, alpha: 0.5, high: 0.6 },
      {
        zeta: { min: 1, max: 2 },
        alpha: { min: 0.5 },
        missing: { min: 0.1 },
        low: { min: 1, code: 'LOW_CUSTOM' },
        high: { max: 0.5, code: 'HIGH_CUSTOM' },
      },
    );
    expect(report.decisions.map((d) => d.metric)).toEqual([
      'alpha',
      'high',
      'low',
      'missing',
      'zeta',
    ]);
    expect(report.decisions).toEqual([
      { metric: 'alpha', value: 0.5, accepted: true, code: 'OK', min: 0.5 },
      { metric: 'high', value: 0.6, accepted: false, code: 'HIGH_CUSTOM', max: 0.5 },
      { metric: 'low', value: null, accepted: false, code: 'MISSING_METRIC', min: 1 },
      { metric: 'missing', value: null, accepted: false, code: 'MISSING_METRIC', min: 0.1 },
      { metric: 'zeta', value: 1, accepted: true, code: 'OK', min: 1, max: 2 },
    ]);
    expect(report.accepted).toBe(false);
  });

  it('uses the default refusal codes for a below-min and above-max value', () => {
    const report = evaluateThresholds(
      { low: 0.9999, high: 2.0001 },
      { low: { min: 1 }, high: { max: 2 } },
    );
    expect(report.accepted).toBe(false);
    expect(report.decisions).toEqual([
      { metric: 'high', value: 2.0001, accepted: false, code: 'ABOVE_MAX', max: 2 },
      { metric: 'low', value: 0.9999, accepted: false, code: 'BELOW_MIN', min: 1 },
    ]);
  });

  it('accepts only when every threshold passes, including a table with no thresholds', () => {
    expect(evaluateThresholds({ score: 0.9 }, { score: { min: 0.9 } }).accepted).toBe(true);
    expect(evaluateThresholds({}, {}).accepted).toBe(true);
  });
});

describe('canonical evidence report', () => {
  const probes = parseProbeSet({
    schema: PROBE_SCHEMA,
    cases: [{ id: 'one', fixture: 'f' }],
  });

  it('canonicalises nested objects and digests independent of key order', () => {
    expect(canonicalJson({ b: 1, a: [2, { d: 4, c: 3 }] })).toBe('{"a":[2,{"c":3,"d":4}],"b":1}');
    expect(canonicalJson('text')).toBe('"text"');
    expect(canonicalJson({ keep: 1, drop: undefined })).toBe('{"keep":1}');
    expect(canonicalJson({ a: 1, b: 2 })).toBe('{"a":1,"b":2}');
    const left = digestOf({ b: 1, a: 2 });
    const right = digestOf({ a: 2, b: 1 });
    expect(left).toBe(right);
    expect(left).toMatch(/^sha256:[0-9a-f]{64}$/);
  });

  it('builds a deterministic report with sorted metrics and groups, and a digest over its body', () => {
    const report = buildEvidenceReport({
      probeSet: probes,
      metrics: { recall: 0.75, precision: 0.5 },
      thresholds: { recall: { min: 0.7 }, precision: { min: 0.4 } },
      groups: {
        beta: { cases: 2, metrics: { b: 1, a: 0.5 } },
        alpha: { cases: 1, metrics: { x: 1 } },
      },
    });
    expect(report.schema).toBe(EVIDENCE_SCHEMA);
    expect(Object.keys(report.metrics)).toEqual(['precision', 'recall']);
    expect(Object.keys(report.groups ?? {})).toEqual(['alpha', 'beta']);
    expect(Object.keys(report.groups?.['beta']?.metrics ?? {})).toEqual(['a', 'b']);
    expect(report.thresholds.accepted).toBe(true);
    expect(report.digest).toBe(
      digestOf({
        schema: EVIDENCE_SCHEMA,
        probes: report.probes,
        metrics: report.metrics,
        thresholds: report.thresholds,
        groups: report.groups,
      }),
    );
    expect(report.digest).toMatch(/^sha256:[0-9a-f]{64}$/);

    const again = buildEvidenceReport({
      probeSet: probes,
      metrics: { precision: 0.5, recall: 0.75 },
      thresholds: { precision: { min: 0.4 }, recall: { min: 0.7 } },
      groups: {
        alpha: { cases: 1, metrics: { x: 1 } },
        beta: { cases: 2, metrics: { a: 0.5, b: 1 } },
      },
    });
    expect(again.digest).toBe(report.digest);
  });

  it('writes null groups when none are supplied', () => {
    const report = buildEvidenceReport({
      probeSet: probes,
      metrics: { recall: 0.75 },
      thresholds: { recall: { min: 0.9 } },
    });
    expect(report.groups).toBeNull();
    expect(report.thresholds.accepted).toBe(false);
  });

  it('keeps the reported probe digest equal to the digest of the parsed set', () => {
    const report = buildEvidenceReport({ probeSet: probes, metrics: {}, thresholds: {} });
    expect(report.probes).toBe(
      `sha256:${createHash('sha256').update(canonicalJson(probes)).digest('hex')}`,
    );
  });
});

describe('decision traces and the boundary matrix', () => {
  const input = {
    gate: 'review',
    subject: 'finding-1',
    operation: 'emit',
    target: 'file.ts',
  };

  it('traces every field and refuses an empty name', () => {
    const trace = decisionTrace({ ...input, allow: true, code: 'OK', steps: ['filter'] });
    expect(trace.digest).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(decisionTrace({ ...input, allow: true, code: 'OK', steps: ['filter'] }).digest).toBe(
      trace.digest,
    );
    expect(decisionTrace({ ...input, allow: true, code: 'OK', steps: ['other'] }).digest).not.toBe(
      trace.digest,
    );
    expect(
      decisionTrace({ ...input, allow: false, code: 'OK', steps: ['filter'] }).digest,
    ).not.toBe(trace.digest);
    expect(() =>
      decisionTrace({ ...input, gate: ' ', allow: true, code: 'OK', steps: [] }),
    ).toThrow(RangeError);
    expect(() =>
      decisionTrace({ ...input, subject: '', allow: true, code: 'OK', steps: [] }),
    ).toThrow(RangeError);
    expect(() =>
      decisionTrace({ ...input, operation: '', allow: true, code: 'OK', steps: [] }),
    ).toThrow(RangeError);
    expect(() =>
      decisionTrace({ ...input, target: '', allow: true, code: 'OK', steps: [] }),
    ).toThrow(RangeError);
    expect(() => decisionTrace({ ...input, allow: true, code: '', steps: [] })).toThrow(RangeError);
  });

  it('runs a boundary matrix and counts allow/code mismatches by reason', () => {
    const cases = [
      { ...input, subject: 'ok', expect: { allow: true, code: 'OK' } },
      { ...input, subject: 'wrong-code', expect: { allow: true, code: 'EXPECTED' } },
      { ...input, subject: 'denied', expect: { allow: false, code: 'DENIED' } },
      { ...input, subject: 'unexpected-allow', expect: { allow: false, code: 'DENIED' } },
      { ...input, subject: 'false-deny', expect: { allow: true, code: 'OK' } },
      { ...input, subject: 'both-differ', expect: { allow: true, code: 'EXPECTED' } },
    ];
    const result = runDecisionMatrix(cases, (query) => {
      switch (query.subject) {
        case 'ok':
          return { allow: true, code: 'OK', steps: ['allowed'] };
        case 'wrong-code':
          return { allow: true, code: 'OTHER', steps: ['allowed'] };
        case 'denied':
          return { allow: false, code: 'DENIED', steps: ['blocked'] };
        case 'unexpected-allow':
          return { allow: true, code: 'DENIED', steps: ['allowed'] };
        case 'false-deny':
          return { allow: false, code: 'OK', steps: ['blocked'] };
        default:
          return { allow: false, code: 'OTHER', steps: ['blocked'] };
      }
    });
    expect(result.total).toBe(6);
    expect(result.traces).toHaveLength(6);
    expect(result.traces.every((trace) => trace.digest.startsWith('sha256:'))).toBe(true);
    expect(result.mismatches.map((m) => [m.case.subject, m.reason])).toEqual([
      ['wrong-code', 'code'],
      ['unexpected-allow', 'allow'],
      ['false-deny', 'allow'],
      ['both-differ', 'both'],
    ]);
    expect(result.unexpectedAllows).toBe(1);
    expect(result.falseDenies).toBe(2);
    expect(result.accepted).toBe(false);
  });

  it('accepts an empty matrix and sorts the trace log independently of input order', () => {
    expect(runDecisionMatrix([], () => ({ allow: true, code: 'OK', steps: [] })).accepted).toBe(
      true,
    );
    const first = decisionTrace({ ...input, subject: 'a', allow: true, code: 'OK', steps: [] });
    const second = decisionTrace({ ...input, subject: 'b', allow: false, code: 'NO', steps: [] });
    expect(traceLogJson([first, second])).toBe(traceLogJson([second, first]));
    expect(traceLogJson([first, second])).toContain('sha256:');
  });
});
