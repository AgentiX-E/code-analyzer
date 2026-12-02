// @code-analyzer/intelligence — R-202 red-first tests for the three §5.2.9 report/test-generation
// renderers. Every renderer consumes an ALREADY-GATED SourceFsmVerdict; none re-derives a finding,
// so a suppressed or drifted verdict can never be rendered as a defect. The golden objects below
// are hand-enumerated from R-200's SHA-pinned payment-double-charge fixture.

import { describe, expect, it } from 'vitest';

import {
  type ReportMeta,
  toMermaidChart,
  toReaderReport,
  toReplayTest,
} from '../../formal/report.js';

import type { FsmIr } from '../../formal/cross-check.js';
import type { SourceAnchor, SourceFsmVerdict } from '../../formal/fsm-extract.js';

const IR: FsmIr = {
  name: 'payment-flow',
  initial: 'idle',
  states: ['done', 'idle', 'paying'],
  transitions: [
    { from: 'idle', to: 'paying', label: 'idle->paying' },
    { from: 'paying', to: 'done', label: 'paying->done' },
    { from: 'done', to: 'paying', label: 'done->paying' },
  ],
  invariants: [{ id: 'NoDoubleCharge', forbidden: ['done'] }],
};

const ANCHOR_1: SourceAnchor = {
  file: 'payment-double-charge.ts',
  line: 11,
  text: "case 'idle': this.state = 'paying'; break;",
  from: 'idle',
  to: 'paying',
};
const ANCHOR_2: SourceAnchor = {
  file: 'payment-double-charge.ts',
  line: 12,
  text: "case 'paying': this.state = 'done'; break;",
  from: 'paying',
  to: 'done',
};

const CONFIRMED: SourceFsmVerdict = {
  kind: 'confirmed-finding',
  reachableCount: 3,
  violations: [
    {
      invariantId: 'NoDoubleCharge',
      counterexample: ['idle', 'paying', 'done'],
      groundedHops: [
        { from: 'idle', to: 'paying', anchor: ANCHOR_1 },
        { from: 'paying', to: 'done', anchor: ANCHOR_2 },
      ],
    },
    {
      invariantId: 'NoDoubleCharge',
      counterexample: ['idle', 'paying'],
      groundedHops: [{ from: 'idle', to: 'paying', anchor: ANCHOR_1 }],
    },
  ],
};

const META: ReportMeta = {
  machine: 'payment flow',
  file: 'payment-double-charge.ts',
  toolName: 'code-analyzer',
  toolVersion: '1.0.0',
  invariantSentences: { NoDoubleCharge: 'a second charge must never happen' },
};

const DOWNGRADES: ReadonlyArray<{ kind: string; verdict: SourceFsmVerdict }> = [
  { kind: 'holds', verdict: { kind: 'holds', reachableCount: 3 } },
  {
    kind: 'model-false-positive',
    verdict: {
      kind: 'model-false-positive',
      invariantId: 'NoDoubleCharge',
      brokenHop: { from: 'paying', to: 'done' },
      reason: 'hop paying->done no longer appears at source line 12',
    },
  },
  {
    kind: 'disagree',
    verdict: { kind: 'disagree', reasons: [{ field: 'violations', detail: 'x' }] },
  },
  { kind: 'budget-exceeded', verdict: { kind: 'budget-exceeded', cap: 10000 } },
];

describe('toReaderReport', () => {
  it('names the grounded path, the declared reader sentence and the real source anchors', () => {
    const md = toReaderReport(CONFIRMED, META);
    expect(md).toContain('payment flow');
    expect(md).toContain('a second charge must never happen');
    expect(md).toContain('idle → paying → done');
    expect(md).toContain('payment-double-charge.ts:11');
    expect(md).toContain('payment-double-charge.ts:12');
    expect(md).toContain('code-analyzer 1.0.0');
  });

  it('never leaks formal-verification jargon', () => {
    const md = toReaderReport(CONFIRMED, META);
    expect(md).not.toContain('INVARIANT');
    expect(md).not.toContain('PROPERTY');
    expect(md).not.toContain('TLCGet');
  });

  it('lists every grounded violation', () => {
    const md = toReaderReport(CONFIRMED, META);
    expect(md).toContain('idle → paying');
    expect(md).toContain('idle → paying → done');
  });

  it('falls back to a plain sentence when no reader sentence was declared', () => {
    const md = toReaderReport(CONFIRMED, { ...META, invariantSentences: {} });
    expect(md).toContain('NoDoubleCharge');
  });

  for (const { kind, verdict } of DOWNGRADES) {
    it(`states plainly that no grounded defect was confirmed for ${kind}`, () => {
      const md = toReaderReport(verdict, META);
      expect(md.toLowerCase()).toContain('no grounded defect');
      expect(md).not.toContain('idle → paying → done');
    });
  }
});

describe('toMermaidChart', () => {
  it('emits a stateDiagram-v2 with the exact classDef colours and the full machine', () => {
    const mmd = toMermaidChart(CONFIRMED, IR, META);
    expect(mmd).toContain('stateDiagram-v2');
    expect(mmd).toContain('direction LR');
    expect(mmd).toContain('classDef breaks fill:#ffecee,stroke:#e72e3b');
    expect(mmd).toContain('classDef mayBreak fill:#fff3e6,stroke:#e8730c');
    expect(mmd).toContain('[*] --> idle');
    expect(mmd).toContain('idle --> paying');
    expect(mmd).toContain('paying --> done');
    expect(mmd).toContain('done --> paying');
  });

  it('marks the terminal state breaks, the intermediate state mayBreak, and adds a Legend', () => {
    const mmd = toMermaidChart(CONFIRMED, IR, META);
    expect(mmd).toContain('class done breaks');
    expect(mmd).toContain('class paying mayBreak');
    expect(mmd).toContain('note right of done');
    expect(mmd).toContain('Legend');
  });

  for (const { kind, verdict } of DOWNGRADES) {
    it(`marks no state breaks for a ${kind} verdict (anti-fabrication downgrade)`, () => {
      const mmd = toMermaidChart(verdict, IR, META);
      expect(mmd).not.toContain('class done breaks');
      expect(mmd).not.toContain('note right of');
      expect(mmd).toContain('no grounded defect');
    });
  }

  it('escapes Mermaid-hazard characters in state ids and the machine label', () => {
    const hostileIr: FsmIr = {
      ...IR,
      states: ['a:b', 'id<le'],
      transitions: [{ from: 'a:b', to: 'id<le', label: 'x' }],
    };
    const mmd = toMermaidChart(CONFIRMED, hostileIr, { ...META, machine: 'pay:ment\nflow' });
    expect(mmd).not.toMatch(/a:b/);
    expect(mmd).not.toMatch(/id<le/);
    expect(mmd).not.toContain('pay:ment');
    expect(mmd).toContain('a：b');
    expect(mmd).toContain('id‹le');
  });
});

describe('toReplayTest', () => {
  it('emits a runnable Vitest skeleton with a [file:line] annotation on every hop', () => {
    const ts = toReplayTest(CONFIRMED, META);
    expect(ts).toContain("import { describe, expect, it } from 'vitest';");
    expect(ts).toContain("describe('payment flow: NoDoubleCharge'");
    expect(ts).toContain('payment-double-charge.ts:11');
    expect(ts).toContain('payment-double-charge.ts:12');
    expect(ts).not.toContain("visited.push('idle')"); // the initial state is not a hop
    expect(ts).toContain("visited.push('paying')");
    expect(ts).toContain("visited.push('done')");
    expect(ts).toContain("expect(visited).toEqual(['paying', 'done'])");
  });

  it('names the invariant sentence and the generator in a header comment', () => {
    const ts = toReplayTest(CONFIRMED, META);
    expect(ts).toContain('a second charge must never happen');
    expect(ts).toContain('code-analyzer 1.0.0');
  });

  for (const { kind, verdict } of DOWNGRADES) {
    it(`emits a valid non-defect test for ${kind}`, () => {
      const ts = toReplayTest(verdict, META);
      expect(ts).toContain("import { describe, expect, it } from 'vitest';");
      expect(ts.toLowerCase()).toContain('no grounded defect');
      expect(ts).not.toContain("visited.push('done')");
    });
  }
});
