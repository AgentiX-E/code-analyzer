// @code-analyzer/intelligence — R-201 user story: a maintainer wants the grounded state-machine
// defect to appear in GitHub code scanning and be tracked across commits, not stay trapped in a
// harness JSON artifact. The product extracts the machine from real source, replays every hop,
// then emits a SARIF 2.1.0 log a code-scanning client can ingest — and emits ZERO results when
// the source drifted and the finding was suppressed.
//
// **Why this is an end-to-end case.** It drives the two exported public entries over a real
// SHA-pinned fixture: verifySourceFsm grounds the finding, toSarifLog delivers it. A unit test
// of the SARIF builder alone could not prove the product only speaks grounded findings to code
// scanning, nor that the fingerprint tracks the real counterexample.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { toSarifLog, verifySourceFsm } from '@code-analyzer/intelligence';

const FIXTURE = resolve(__dirname, '../../benchmarks/formal-fixtures/payment-double-charge.ts');
const source = readFileSync(FIXTURE, 'utf8');
const META = { toolName: 'code-analyzer', toolVersion: '1.0.0' };

describe('a grounded finding reaches code scanning as SARIF, a drifted one does not', () => {
  it('turns the confirmed double-charge finding into one code-scanning result', () => {
    const verdict = verifySourceFsm({
      name: 'payment-flow',
      source,
      file: 'payment-double-charge.ts',
      initial: 'idle',
      invariants: [{ id: 'NoDoubleCharge', forbidden: ['done'] }],
    });
    expect(verdict.kind).toBe('confirmed-finding');

    const log = toSarifLog(verdict, META);
    expect(log.version).toBe('2.1.0');
    expect(log.runs[0]!.results).toHaveLength(1);
    const result = log.runs[0]!.results[0]!;
    expect(result.ruleId).toBe('NoDoubleCharge');
    expect(result.partialFingerprints!['fsmTrace/v1']).toMatch(/^[0-9a-f]{8}$/);
    expect(result.locations![0]!.physicalLocation.artifactLocation.uri).toBe(
      'payment-double-charge.ts',
    );
  });

  it('keeps the same across-run fingerprint for the same grounded defect', () => {
    const input = {
      name: 'payment-flow',
      source,
      file: 'payment-double-charge.ts',
      initial: 'idle',
      invariants: [{ id: 'NoDoubleCharge', forbidden: ['done'] }],
    };
    const a = toSarifLog(verifySourceFsm(input), META).runs[0]!.results[0]!;
    const b = toSarifLog(verifySourceFsm(input), META).runs[0]!.results[0]!;
    expect(a.partialFingerprints).toEqual(b.partialFingerprints);
  });

  it('posts zero code-scanning results when the source drifted after extraction', () => {
    const driftedSource = source.replace(
      "case 'paying': this.state = 'done'; break;",
      "case 'paying': this.state = 'paying'; break;",
    );
    const verdict = verifySourceFsm({
      name: 'payment-flow',
      source,
      replaySource: driftedSource,
      file: 'payment-double-charge.ts',
      initial: 'idle',
      invariants: [{ id: 'NoDoubleCharge', forbidden: ['done'] }],
    });
    expect(verdict.kind).toBe('model-false-positive');
    const log = toSarifLog(verdict, META);
    expect(log.runs[0]!.results).toEqual([]);
  });

  it('posts zero code-scanning results for a clean machine', () => {
    const verdict = verifySourceFsm({
      name: 'payment-flow',
      source,
      file: 'payment-double-charge.ts',
      initial: 'idle',
      invariants: [{ id: 'NoRefund', forbidden: ['refunded'] }],
    });
    expect(verdict.kind).toBe('holds');
    expect(toSarifLog(verdict, META).runs[0]!.results).toEqual([]);
  });
});
