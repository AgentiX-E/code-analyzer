// @code-analyzer/intelligence — R-200 user story: a maintainer trusts a state-machine finding only
// when the product extracted it from real source AND replayed every counterexample hop to the
// bytes that are still there. A machine that agrees with itself but whose trace cannot be found
// in the code is a false positive, and a false positive in a PR comment costs more than a miss.
//
// **Why this is an end-to-end case.** It drives the exported public entry over real fixture files,
// reads back the grounded counterexample, then edits a fixture byte and proves the product
// downgrades to model-false-positive rather than posting a stale finding. A unit test of the
// extractor alone could not prove the product joins extract → crossCheck → replay before speaking.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { verifySourceFsm } from '@code-analyzer/intelligence';

const FIXTURE = resolve(__dirname, '../../benchmarks/formal-fixtures/payment-double-charge.ts');
const source = readFileSync(FIXTURE, 'utf8');

describe('a state-machine defect is grounded in the real source before it is spoken', () => {
  it('extracts the machine and confirms the double-charge finding with grounded hops', () => {
    const verdict = verifySourceFsm({
      name: 'payment-flow',
      source,
      file: 'payment-double-charge.ts',
      initial: 'idle',
      invariants: [{ id: 'NoDoubleCharge', forbidden: ['done'] }],
    });
    expect(verdict.kind).toBe('confirmed-finding');
    if (verdict.kind !== 'confirmed-finding') return;
    const finding = verdict.violations.find((v) => v.invariantId === 'NoDoubleCharge');
    expect(finding).toBeDefined();
    expect(finding!.counterexample).toEqual(['idle', 'paying', 'done']);
    // Every hop points at a real line in the fixture that still carries the transition.
    for (const hop of finding!.groundedHops) {
      const line = source.split('\n')[hop.anchor.line - 1];
      expect(line).toContain(`case '${hop.from}'`);
      expect(line).toContain(`= '${hop.to}'`);
    }
  });

  it('keeps a clean invariant out of the spoken verdict', () => {
    const verdict = verifySourceFsm({
      name: 'payment-flow',
      source,
      file: 'payment-double-charge.ts',
      initial: 'idle',
      invariants: [
        { id: 'NoDoubleCharge', forbidden: ['done'] },
        { id: 'NoRefund', forbidden: ['refunded'] },
      ],
    });
    expect(verdict.kind).toBe('confirmed-finding');
    if (verdict.kind !== 'confirmed-finding') return;
    expect(verdict.violations.map((v) => v.invariantId)).not.toContain('NoRefund');
  });

  it('downgrades to model-false-positive when the source drifts after extraction', () => {
    // The signed counterexample is idle→paying→done; verification reads a drifted copy where the
    // paying→done hop on THAT path was edited away. The product must refuse the stale finding.
    const driftedSource = source.replace(
      "case 'paying': this.state = 'done'; break;",
      "case 'paying': this.state = 'paying'; break;",
    );
    expect(driftedSource).not.toBe(source);
    const verdict = verifySourceFsm({
      name: 'payment-flow',
      source,
      replaySource: driftedSource,
      file: 'payment-double-charge.ts',
      initial: 'idle',
      invariants: [{ id: 'NoDoubleCharge', forbidden: ['done'] }],
    });
    expect(verdict.kind).toBe('model-false-positive');
  });

  it('degrades to budget-exceeded instead of exploring an unbounded machine', () => {
    const verdict = verifySourceFsm(
      {
        name: 'payment-flow',
        source,
        file: 'payment-double-charge.ts',
        initial: 'idle',
        invariants: [{ id: 'NoDoubleCharge', forbidden: ['done'] }],
      },
      2,
    );
    expect(verdict.kind).toBe('budget-exceeded');
  });
});
