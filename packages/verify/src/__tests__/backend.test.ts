import { deliverFormalVerdict, type FormalDelivery } from '@code-analyzer/intelligence';
import { describe, expect, it } from 'vitest';

import {
  createInRepoFormalAdapter,
  IN_REPO_FORMAL_DIGEST,
  IN_REPO_FORMAL_ID,
  makeObligation,
  mapFormalDelivery,
  runInRepoFormal,
  type VerificationContext,
} from '../index.js';

const BAD_SOURCE = [
  'class Payment {',
  '  state = "idle";',
  '  transition(): void {',
  '    switch (this.state) {',
  "      case 'idle': this.state = 'paying'; break;",
  "      case 'paying': this.state = 'done'; break;",
  "      case 'done': this.state = 'paying'; break;",
  '    }',
  '  }',
  '}',
].join('\n');

const CLEAN_SOURCE = [
  'class Payment {',
  '  state = "idle";',
  '  transition(): void {',
  '    switch (this.state) {',
  "      case 'idle': this.state = 'paying'; break;",
  "      case 'paying': this.state = 'done'; break;",
  '    }',
  '  }',
  '}',
].join('\n');

function obligation(lang = 'typescript') {
  return makeObligation({
    subject: { lang, file: 'payment.ts', symbol: 'Payment', hostRegistered: true },
    fragment: `${lang}-switch-state`,
    property: { kind: 'invariant', spec: 'NoDoubleCharge' },
    sourceRef: { file: 'payment.ts', line: 5, hash: 'sha' },
    semantics: { gaps: ['switch fragment only'] },
  });
}

function context(overrides: Partial<VerificationContext> = {}): VerificationContext {
  return {
    source: BAD_SOURCE,
    initial: 'idle',
    invariants: [{ id: 'NoDoubleCharge', forbidden: ['done'] }],
    ...overrides,
  };
}

describe('in-repo formal adapter', () => {
  it('pins identity and delegates to the real delivery gate for all verdict shapes', () => {
    const adapter = createInRepoFormalAdapter();
    expect(adapter.id).toBe(IN_REPO_FORMAL_ID);
    expect(adapter.digest).toBe(IN_REPO_FORMAL_DIGEST);
    expect(IN_REPO_FORMAL_DIGEST).toMatch(/^[0-9a-f]{64}$/);

    const finding = runInRepoFormal(obligation(), context());
    expect(finding.kind).toBe('confirmed-finding');

    const holds = runInRepoFormal(
      obligation(),
      context({ source: CLEAN_SOURCE, invariants: [{ id: 'NoChargeback', forbidden: ['ghost'] }] }),
    );
    expect(holds.kind).toBe('holds');

    const drift = runInRepoFormal(
      obligation(),
      context({
        replaySource: BAD_SOURCE.replace(
          "case 'paying': this.state = 'done'; break;",
          "case 'paying': this.state = 'idle'; break;",
        ),
      }),
    );
    expect(drift.kind).toBe('model-false-positive');

    const budget = runInRepoFormal(obligation(), context({ cap: 1 }));
    expect(budget.kind).toBe('budget-exceeded');
  });

  it('refuses unsupported languages and missing source context without guessing', () => {
    expect(runInRepoFormal(obligation('rust'), context())).toEqual({
      kind: 'refused',
      reason: "no in-repo extraction class for 'rust'",
    });
    expect(runInRepoFormal(obligation())).toEqual({
      kind: 'refused',
      reason: 'source context is required for the in-repo formal adapter',
    });
  });

  it('maps every delivery verdict, including the synthetic disagreement branch', () => {
    const base = {
      sourceSha: 'abc',
      fingerprints: ['fp'],
      hasDefect: false,
      sarif: { runs: [] },
      report: '',
      chart: '',
      replay: '',
    };
    const synthetic = (verdict: unknown) => ({ ...base, verdict }) as unknown as FormalDelivery;

    const holds = deliverFormalVerdict({
      machine: 'flow',
      file: 'payment.ts',
      source: CLEAN_SOURCE,
      initial: 'idle',
      invariants: [{ id: 'NoChargeback', forbidden: ['ghost'] }],
      toolName: 'code-analyzer',
      toolVersion: '1.0.0',
      invariantSentences: {},
    });
    expect(mapFormalDelivery(holds).kind).toBe('holds');
    expect(mapFormalDelivery(synthetic({ kind: 'confirmed-finding', violations: [] })).kind).toBe(
      'confirmed-finding',
    );
    expect(
      mapFormalDelivery(
        synthetic({
          kind: 'model-false-positive',
          invariantId: 'x',
          brokenHop: { from: 'a', to: 'b' },
          reason: 'drift',
        }),
      ),
    ).toEqual({ kind: 'model-false-positive', reason: 'drift' });
    expect(
      mapFormalDelivery(
        synthetic({
          kind: 'disagree',
          reasons: [
            { field: 'reachable', detail: 'a' },
            { field: 'violations', detail: 'b' },
          ],
        }),
      ),
    ).toEqual({ kind: 'disagree', reason: 'reachable: a; violations: b' });
    expect(mapFormalDelivery(synthetic({ kind: 'budget-exceeded', cap: 7 }))).toEqual({
      kind: 'budget-exceeded',
      reason: 'state budget 7 exceeded',
    });
  });
});
