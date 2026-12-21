// @code-analyzer/verify — user story: a team ships a payment-flow change with a reviewable proof.
//
// The story drives the public package entry against a real fixture: register a verification obligation,
// run the in-repo backend, write a green ledger row, issue and verify a receipt, label the capability
// cards without false-proven, project the chart with a numbered bug path, turn the chart back into a
// machine and verify it, audit chart/SARIF/spec agreement, show the repair delta, and render a
// self-contained console. The refusal paths are asserted beside the positive path.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { crossCheck, deliverFormalVerdict } from '@code-analyzer/intelligence';
import {
  against,
  applyTheme,
  applyView,
  BackendRegistry,
  buildCapabilityCards,
  buildReceipt,
  createInRepoFormalAdapter,
  fourLabelReport,
  fromChart,
  fixed,
  makeObligation,
  renderVerifyDashboard,
  VerdictLedger,
  verifyReceipt,
  verifyWithRegistry,
} from '@code-analyzer/verify';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../..');
const PAYMENT = readFileSync(
  resolve(ROOT, 'benchmarks/formal-fixtures/payment-double-charge.ts'),
  'utf8',
);
const CLEAN = readFileSync(resolve(ROOT, 'benchmarks/formal-fixtures/clean-terminal.ts'), 'utf8');

const invariants = [{ id: 'NoDoubleCharge', forbidden: ['done'] }];

function deliveryOf(source: string, rules = invariants) {
  return deliverFormalVerdict({
    machine: 'payment-flow',
    file: 'payment-double-charge.ts',
    source,
    initial: 'idle',
    invariants: rules,
    toolName: 'code-analyzer',
    toolVersion: '0.1.0',
    invariantSentences: { NoDoubleCharge: 'a payment must never be charged twice' },
  });
}

describe('a verification obligation is proven honestly and projected without extra trust', () => {
  it('runs obligation -> backend -> ledger -> receipt -> labels -> numbered view -> checker -> console', async () => {
    const obligation = makeObligation({
      subject: {
        lang: 'typescript',
        file: 'payment-double-charge.ts',
        symbol: 'Payment',
        hostRegistered: true,
      },
      fragment: 'ts-switch-state',
      property: { kind: 'invariant', spec: 'NoDoubleCharge' },
      sourceRef: { file: 'payment-double-charge.ts', line: 11, hash: 'fixture' },
      semantics: {
        gaps: ['switch-on-string-state fragment only', 'cross-file calls are assumptions'],
      },
    });
    const registry = new BackendRegistry();
    registry.register({
      lang: 'typescript',
      fragment: 'ts-switch-state',
      adapter: createInRepoFormalAdapter(),
    });
    const result = await verifyWithRegistry(registry, obligation, {
      source: PAYMENT,
      initial: 'idle',
      invariants,
      invariantSentences: { NoDoubleCharge: 'a payment must never be charged twice' },
    });
    expect(result.kind).toBe('confirmed-finding');
    expect(
      await verifyWithRegistry(registry, {
        ...obligation,
        subject: { ...obligation.subject, lang: 'rust' },
      }),
    ).toMatchObject({
      kind: 'skipped',
    });

    const ledger = new VerdictLedger();
    ledger.append({
      obligationId: obligation.id,
      status: 'formally-verified',
      evidence: result.kind,
      // Exit code is the verifier process result (green rerun), while the finding is carried in evidence.
      exitCode: 0,
      durationMs: 3,
      tool: 'in-repo-formal-fsm',
      sourceDigest: 'fixture-sha',
    });
    expect(() =>
      ledger.append({
        obligationId: obligation.id,
        status: 'formally-verified',
        evidence: 'disabled check',
        exitCode: 1,
        durationMs: 1,
        tool: 'in-repo-formal-fsm',
        sourceDigest: 'fixture-sha',
      }),
    ).toThrow(/non-zero exit code/);
    const labels = fourLabelReport(buildCapabilityCards(), ledger, { strict: true });
    expect(labels).toMatchObject({ falseProven: 0, ledgerVerified: 1, ok: true });
    expect(labels.cards.find((c) => c.lang === 'typescript')?.label).toBe('checked');
    expect(labels.cards.find((c) => c.lang === 'rust')?.label).toBe('trusted');

    const receipt = buildReceipt({
      obligationId: obligation.id,
      verdict: result.kind,
      sourceSha: obligation.sourceRef.hash,
      backend: {
        id: createInRepoFormalAdapter().id,
        digest: createInRepoFormalAdapter().digest,
        source: 'repo',
        kind: 'in-repo',
      },
      evidence: result,
      tcbSigner: 'release',
    });
    expect(verifyReceipt(receipt)).toBe(true);
    expect(verifyReceipt({ ...receipt, verdict: 'holds' })).toBe(false);

    const finding = deliveryOf(PAYMENT);
    const clean = deliveryOf(CLEAN, [{ id: 'NoChargeback', forbidden: ['chargeback'] }]);
    const view = applyView(finding.chart, {
      verdict: finding.verdict,
      labels: { idle: 'Waiting for payment', paying: 'Authorizing', done: 'Paid' },
      bugPathClass: true,
    });
    expect(view.unchanged).toBe(true);
    expect(view.chart).toContain('%% BUG-1: idle -> paying -> done');
    const themed = applyTheme(view.chart, 'blueprint');

    const ir = fromChart(themed, 'payment-flow');
    const checked = crossCheck({ ...ir, invariants });
    expect(checked.kind).toBe('agree');
    if (checked.kind !== 'agree') return;
    expect(checked.violations[0]?.counterexample).toEqual(['idle', 'paying', 'done']);

    const audit = against(
      {
        initial: 'idle',
        states: ['idle', 'paying', 'done'],
        transitions: [
          { from: 'idle', to: 'paying' },
          { from: 'paying', to: 'done' },
          { from: 'done', to: 'paying' },
        ],
        invariantIds: ['NoDoubleCharge'],
      },
      themed,
      finding.sarif,
    );
    expect(audit.ok).toBe(true);
    expect(fixed(finding, clean)).toMatchObject({
      resolved: true,
      beforeDefects: 1,
      afterDefects: 0,
    });

    const consoleHtml = renderVerifyDashboard({
      cards: buildCapabilityCards(),
      chart: finding.chart,
      viewChart: themed,
      receipt,
      title: 'payment-flow verification',
    });
    expect(consoleHtml).toContain('payment-flow verification');
    expect(consoleHtml).toContain('BUG-1');
    expect(consoleHtml).not.toMatch(/<script\b/i);
    expect(consoleHtml).not.toMatch(/fetch\s*\(/);
    expect(consoleHtml).not.toMatch(/<link\b/i);
  });
});
