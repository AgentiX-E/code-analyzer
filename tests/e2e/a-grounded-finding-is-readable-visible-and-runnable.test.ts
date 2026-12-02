// @code-analyzer/intelligence — R-202 user story: a maintainer receives a grounded state-machine
// finding and wants to (1) read what happened without formal-method jargon, (2) see which state is
// hazardous on a diagram, and (3) keep a runnable test that guards the defect in CI. The product
// extracts the machine from a real SHA-pinned fixture, replays every hop, then renders all three
// artefacts from that one gated verdict — and renders NONE of them as a defect when the source
// drifted and the finding was suppressed.
//
// **Why this is an end-to-end case.** A unit test of each renderer alone could not prove the
// product only renders grounded findings, nor that the reader sentence, the diagram's `breaks`
// mark and the replay annotations all describe the same real path in the same real source.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  extractFsm,
  toMermaidChart,
  toReaderReport,
  toReplayTest,
  verifySourceFsm,
} from '@code-analyzer/intelligence';

const FIXTURE = resolve(__dirname, '../../benchmarks/formal-fixtures/payment-double-charge.ts');
const source = readFileSync(FIXTURE, 'utf8');
const META = {
  machine: 'payment flow',
  file: 'payment-double-charge.ts',
  toolName: 'code-analyzer',
  toolVersion: '1.0.0',
  invariantSentences: { NoDoubleCharge: 'a second charge must never happen' },
};
const INPUT = {
  name: 'payment-flow',
  source,
  file: 'payment-double-charge.ts',
  initial: 'idle',
  invariants: [{ id: 'NoDoubleCharge', forbidden: ['done'] }],
};

describe('a grounded finding becomes a readable report, a visible chart and a runnable replay', () => {
  it('renders all three artefacts from the same grounded path', () => {
    const verdict = verifySourceFsm(INPUT);
    expect(verdict.kind).toBe('confirmed-finding');
    const ir = extractFsm(INPUT).ir;

    const md = toReaderReport(verdict, META);
    const mmd = toMermaidChart(verdict, ir, META);
    const ts = toReplayTest(verdict, META);

    expect(md).toContain('a second charge must never happen');
    expect(md).toContain('idle → paying → done');
    expect(mmd).toContain('class done breaks');
    expect(ts).toContain("expect(visited).toEqual(['paying', 'done'])");
  });

  it('renders the reader sentence, not formal-verification jargon', () => {
    const md = toReaderReport(verifySourceFsm(INPUT), META);
    expect(md).toContain('a second charge must never happen');
    expect(md).not.toContain('INVARIANT');
    expect(md).not.toContain('TLCGet');
  });

  it('renders no breaks mark and no defect path when the source drifted', () => {
    const driftedSource = source.replace(
      "case 'paying': this.state = 'done'; break;",
      "case 'paying': this.state = 'paying'; break;",
    );
    const verdict = verifySourceFsm({ ...INPUT, replaySource: driftedSource });
    expect(verdict.kind).toBe('model-false-positive');
    const ir = extractFsm(INPUT).ir;

    expect(toReaderReport(verdict, META).toLowerCase()).toContain('no grounded defect');
    expect(toMermaidChart(verdict, ir, META)).not.toContain('class done breaks');
    expect(toReplayTest(verdict, META)).not.toContain("visited.push('done')");
  });

  it('renders no defect artefacts for a clean machine', () => {
    const verdict = verifySourceFsm({
      ...INPUT,
      invariants: [{ id: 'NoRefund', forbidden: ['refunded'] }],
    });
    expect(verdict.kind).toBe('holds');
    expect(toReaderReport(verdict, META).toLowerCase()).toContain('no grounded defect');
    expect(toReplayTest(verdict, META)).not.toContain("visited.push('done')");
  });
});
