// @code-analyzer/intelligence — R-203 user story: a maintainer wants a formal finding delivered
// as ONE coherent bundle — machine-readable for code scanning, readable for a human, visible as a
// state chart, and runnable as a replay test — from a single call, with the guarantee that all four
// artefacts agree with the source and a drifted finding speaks no defect in any of them.
//
// **Why this is an end-to-end case.** It drives the ONE exported public entry `deliverFormalVerdict`
// over real SHA-pinned fixtures and reconstructs each artefact from the bundle. A unit test of the
// composer alone could not prove that the chart's IR and the SARIF verdict came from the same
// source, nor that a downstream tool consuming the bundle sees a consistent story across all four
// surfaces. This story is the acceptance proof for the next surface (MCP/CLI/PR) that will call it.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { deliverFormalVerdict } from '@code-analyzer/intelligence';

import type { FormalDeliveryInput } from '@code-analyzer/intelligence';

const PAYMENT = resolve(__dirname, '../../benchmarks/formal-fixtures/payment-double-charge.ts');
const CLEAN = resolve(__dirname, '../../benchmarks/formal-fixtures/clean-terminal.ts');
const paymentSource = readFileSync(PAYMENT, 'utf8');
const cleanSource = readFileSync(CLEAN, 'utf8');

const BASE: FormalDeliveryInput = {
  machine: 'payment-flow',
  file: 'payment-double-charge.ts',
  source: paymentSource,
  initial: 'idle',
  invariants: [{ id: 'NoDoubleCharge', forbidden: ['done'] }],
  toolName: 'code-analyzer',
  toolVersion: '1.0.0',
  informationUri: 'https://github.com/AgentiX-E/code-analyzer',
  invariantSentences: { NoDoubleCharge: 'a second charge must never happen' },
};

describe('a grounded finding is delivered as one coherent, source-consistent bundle', () => {
  it('delivers all four artefacts agreeing on the same grounded double-charge defect', () => {
    const out = deliverFormalVerdict(BASE);
    expect(out.verdict.kind).toBe('confirmed-finding');
    expect(out.hasDefect).toBe(true);

    // Machine-facing: one SARIF result for the real grounded rule.
    expect(out.sarif.runs[0]!.results).toHaveLength(1);
    expect(out.sarif.runs[0]!.results[0]!.ruleId).toBe('NoDoubleCharge');
    expect(out.fingerprints).toHaveLength(1);
    expect(out.fingerprints[0]).toMatch(/^[0-9a-f]{8}$/);

    // Human-facing: reader language, no formal jargon, real anchors at lines 11/12.
    expect(out.report).toContain('a second charge must never happen');
    expect(out.report).toContain('idle → paying → done');
    expect(out.report).toContain('payment-double-charge.ts:11');
    expect(out.report).toContain('payment-double-charge.ts:12');
    expect(out.report.toLowerCase()).not.toMatch(/invariant|tlcget|property/);

    // Visible: the chart marks the terminal done state as breaks, same source path.
    expect(out.chart).toContain('class done breaks');
    expect(out.chart).toContain('classDef breaks fill:#ffecee,stroke:#e72e3b');

    // Durable: a runnable replay asserting the grounded hops with [file:line] anchors.
    expect(out.replay).toContain("visited.push('paying')");
    expect(out.replay).toContain("visited.push('done')");
    expect(out.replay).toContain('payment-double-charge.ts:12');
  });

  it('pins the exact source bytes so a downstream artifact can reconcile the bundle', () => {
    const out = deliverFormalVerdict(BASE);
    expect(out.sourceSha).toMatch(/^[0-9a-f]{64}$/);
    // The same source reproduces byte-identical artefacts; a trailing byte changes the pin.
    expect(deliverFormalVerdict(BASE)).toEqual(out);
    const changed = deliverFormalVerdict({ ...BASE, source: `${paymentSource}\n` });
    expect(changed.sourceSha).not.toBe(out.sourceSha);
  });

  it('delivers NO defect in any artefact when the source drifted at verification time', () => {
    const drifted = paymentSource.replace(
      "case 'paying': this.state = 'done'; break;",
      "case 'paying': this.state = 'idle'; break;",
    );
    const out = deliverFormalVerdict({ ...BASE, replaySource: drifted });
    expect(out.verdict.kind).toBe('model-false-positive');
    expect(out.hasDefect).toBe(false);
    expect(out.sarif.runs[0]!.results).toEqual([]);
    expect(out.fingerprints).toEqual([]);
    expect(out.chart).not.toContain('class done breaks');
    expect(out.report).toContain('No grounded defect was confirmed');
    expect(out.replay).toContain('confirms no grounded defect');
  });

  it('delivers NO defect in any artefact for a clean terminal machine', () => {
    const out = deliverFormalVerdict({
      ...BASE,
      file: 'clean-terminal.ts',
      source: cleanSource,
      invariants: [{ id: 'NoChargeback', forbidden: ['chargeback'] }],
      invariantSentences: {},
    });
    expect(out.verdict.kind).toBe('holds');
    expect(out.hasDefect).toBe(false);
    expect(out.sarif.runs[0]!.results).toEqual([]);
    expect(out.chart).not.toContain('classDef breaks');
    expect(out.replay).toContain('confirms no grounded defect');
  });
});
