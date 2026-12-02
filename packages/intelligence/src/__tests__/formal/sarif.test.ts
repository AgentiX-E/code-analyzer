// @code-analyzer/intelligence — R-201: a grounded formal finding is delivered as SARIF 2.1.0
// with a stable fsmTrace/v1 fingerprint, so code scanning and check runs can consume it.
//
// **RED first.** These cases are written before `sarif.ts` exists. Three promises are tested:
//  1. `fsmTraceV1` is the spec's FNV-1a over rule + shortest path: deterministic across runs,
//     sensitive to the rule and to the path, and matching a hand-computed golden.
//  2. `toSarifLog` emits a real SARIF 2.1.0 log with one result per grounded violation — and
//     ZERO results for every non-finding verdict, so a suppressed or drifted finding never
//     becomes a code-scanning alert.
//  3. `message.text` is a reader sentence with no INVARIANT/PROPERTY/TLCGet jargon, and the
//     physicalLocation names the real source file and grounded hop line.

import { describe, expect, it } from 'vitest';

import { fsmTraceV1, toSarifLog } from '../../formal/sarif.js';

import type { SourceAnchor, SourceFsmVerdict } from '../../formal/fsm-extract.js';
import type { SarifLog, SarifMeta } from '../../formal/sarif.js';

const meta: SarifMeta = {
  toolName: 'code-analyzer',
  toolVersion: '1.0.0',
  informationUri: 'https://github.com/AgentiX-E/code-analyzer',
};

const anchor: SourceAnchor = {
  file: 'Payment.ts',
  line: 8,
  text: "case 'paying': this.state = 'done'; break;",
  from: 'paying',
  to: 'done',
};

const groundedVerdict: SourceFsmVerdict = {
  kind: 'confirmed-finding',
  reachableCount: 3,
  violations: [
    {
      invariantId: 'NoDoubleCharge',
      counterexample: ['idle', 'paying', 'done'],
      groundedHops: [
        { from: 'idle', to: 'paying', anchor },
        { from: 'paying', to: 'done', anchor },
      ],
    },
  ],
};

describe('fsmTraceV1 — the spec FNV-1a fingerprint over rule + shortest path', () => {
  it('matches the hand-computed golden for the payment counterexample', () => {
    // Independent computation: fnv1a("NoDoubleCharge|idle->paying->done") = da5c4345.
    expect(fsmTraceV1('NoDoubleCharge', ['idle', 'paying', 'done'])).toBe('da5c4345');
  });

  it('is deterministic: two calls on the same rule and path agree', () => {
    const path = ['idle', 'paying', 'done'];
    expect(fsmTraceV1('NoDoubleCharge', path)).toBe(fsmTraceV1('NoDoubleCharge', path));
  });

  it('is path-sensitive: a drifted hop yields a different fingerprint', () => {
    expect(fsmTraceV1('NoDoubleCharge', ['idle', 'paying', 'done'])).not.toBe(
      fsmTraceV1('NoDoubleCharge', ['idle', 'paying', 'paying']),
    );
  });

  it('is rule-sensitive: the same path under another rule yields a different fingerprint', () => {
    expect(fsmTraceV1('NoDoubleCharge', ['idle', 'paying', 'done'])).not.toBe(
      fsmTraceV1('AnotherRule', ['idle', 'paying', 'done']),
    );
  });

  it('is eight lowercase hex digits for an empty path', () => {
    expect(fsmTraceV1('R', [])).toMatch(/^[0-9a-f]{8}$/);
  });
});

describe('toSarifLog — a grounded finding becomes a SARIF 2.1.0 result', () => {
  it('emits a valid SARIF 2.1.0 envelope naming the tool', () => {
    const log: SarifLog = toSarifLog(groundedVerdict, meta);
    expect(log.$schema).toBe('https://json.schemastore.org/sarif-2.1.0.json');
    expect(log.version).toBe('2.1.0');
    expect(log.runs).toHaveLength(1);
    const driver = log.runs[0]!.tool.driver;
    expect(driver.name).toBe('code-analyzer');
    expect(driver.version).toBe('1.0.0');
    expect(driver.informationUri).toBe('https://github.com/AgentiX-E/code-analyzer');
  });

  it('emits exactly one error-level result for the one grounded violation', () => {
    const log = toSarifLog(groundedVerdict, meta);
    expect(log.runs[0]!.results).toHaveLength(1);
    const result = log.runs[0]!.results[0]!;
    expect(result.ruleId).toBe('NoDoubleCharge');
    expect(result.level).toBe('error');
  });

  it('carries the fsmTrace/v1 partial fingerprint for check-run tracking', () => {
    const result = toSarifLog(groundedVerdict, meta).runs[0]!.results[0]!;
    expect(result.partialFingerprints).toEqual({ 'fsmTrace/v1': 'da5c4345' });
  });

  it('locates the finding at the grounded hop in the real source file', () => {
    const result = toSarifLog(groundedVerdict, meta).runs[0]!.results[0]!;
    expect(result.locations).toHaveLength(1);
    const phys = result.locations![0]!.physicalLocation;
    expect(phys.artifactLocation.uri).toBe('Payment.ts');
    expect(phys.region.startLine).toBe(8);
    expect(phys.region.snippet?.text).toBe(anchor.text);
  });

  it('writes a reader sentence with no formal-verification jargon', () => {
    const result = toSarifLog(groundedVerdict, meta).runs[0]!.results[0]!;
    const text = result.message.text;
    expect(text).toContain('idle');
    expect(text).toContain('done');
    for (const jargon of ['INVARIANT', 'PROPERTY', 'TLCGet', 'SANY', 'fingerprint']) {
      expect(text.toLowerCase()).not.toContain(jargon.toLowerCase());
    }
  });

  it('emits one result per violation when several invariants are grounded', () => {
    const two: SourceFsmVerdict = {
      kind: 'confirmed-finding',
      reachableCount: 3,
      violations: [
        {
          invariantId: 'A',
          counterexample: ['s0', 's1'],
          groundedHops: [{ from: 's0', to: 's1', anchor }],
        },
        {
          invariantId: 'B',
          counterexample: ['s0', 's2'],
          groundedHops: [{ from: 's0', to: 's2', anchor }],
        },
      ],
    };
    const results = toSarifLog(two, meta).runs[0]!.results;
    expect(results.map((r) => r.ruleId)).toEqual(['A', 'B']);
  });

  it('omits physicalLocation when a violation has no grounded hop (initial state forbidden)', () => {
    const noHop: SourceFsmVerdict = {
      kind: 'confirmed-finding',
      reachableCount: 1,
      violations: [{ invariantId: 'InitialForbidden', counterexample: ['bad'], groundedHops: [] }],
    };
    const result = toSarifLog(noHop, meta).runs[0]!.results[0]!;
    expect(result.locations).toBeUndefined();
  });

  it('omits informationUri from the driver when the caller did not supply one', () => {
    const log = toSarifLog(groundedVerdict, { toolName: 'code-analyzer', toolVersion: '1.0.0' });
    expect(log.runs[0]!.tool.driver.informationUri).toBeUndefined();
  });

  it('declares a rule only once when two violations share its id', () => {
    const repeated: SourceFsmVerdict = {
      kind: 'confirmed-finding',
      reachableCount: 3,
      violations: [
        { invariantId: 'Rule', counterexample: ['s0', 's1'], groundedHops: [] },
        { invariantId: 'Rule', counterexample: ['s0', 's2'], groundedHops: [] },
      ],
    };
    const log = toSarifLog(repeated, meta);
    expect(log.runs[0]!.results).toHaveLength(2);
    expect(log.runs[0]!.tool.driver.rules).toHaveLength(1);
    expect(log.runs[0]!.tool.driver.rules[0]!.id).toBe('Rule');
  });

  it('renders a reader message even for an empty counterexample', () => {
    const empty: SourceFsmVerdict = {
      kind: 'confirmed-finding',
      reachableCount: 0,
      violations: [{ invariantId: 'Edge', counterexample: [], groundedHops: [] }],
    };
    const message = toSarifLog(empty, meta).runs[0]!.results[0]!.message.text;
    expect(message).toContain("State '?'");
  });
});

describe('toSarifLog — non-finding verdicts produce ZERO results', () => {
  const suppressed: Array<SourceFsmVerdict> = [
    { kind: 'holds', reachableCount: 3 },
    {
      kind: 'model-false-positive',
      invariantId: 'NoDoubleCharge',
      brokenHop: { from: 'paying', to: 'done' },
      reason: 'hop no longer in source',
    },
    { kind: 'disagree', reasons: [{ field: 'reachable', detail: 'engines differ' }] },
    { kind: 'budget-exceeded', cap: 100 },
  ];

  it.each(suppressed)('$kind emits an empty result set', (verdict) => {
    const log = toSarifLog(verdict, meta);
    expect(log.runs[0]!.results).toEqual([]);
  });
});
