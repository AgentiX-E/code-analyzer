// @code-analyzer/intelligence — R-203 red-first tests for the single formal delivery entry.
// `deliverFormalVerdict` composes the already-gated verdict (R-200) into all four §5.2.9
// artefacts in one call, from ONE source, so a caller cannot pair a verdict with a drifted IR
// and render a finding the source no longer carries. Every downgrade verdict must deliver a
// package with NO defect in any artefact (the anti-fabrication invariant across the bundle).

import { describe, expect, it } from 'vitest';

import { deliverFormalVerdict, type FormalDeliveryInput } from '../../formal/deliver.js';

/** A real switch-on-state reducer that double-charges: idle -> paying -> done -> paying. */
const DOUBLE_CHARGE_SOURCE = [
  'class Payment {',
  '  state = "idle";',
  '  transition(event: string): void {',
  '    switch (this.state) {',
  "      case 'idle': this.state = 'paying'; break;",
  "      case 'paying': this.state = 'done'; break;",
  "      case 'done': this.state = 'paying'; break;",
  '    }',
  '  }',
  '}',
].join('\n');

/** Drift at verification time: the paying→done hop on the shortest path is edited away. */
const DRIFTED_SOURCE = [
  'class Payment {',
  '  state = "idle";',
  '  transition(event: string): void {',
  '    switch (this.state) {',
  "      case 'idle': this.state = 'paying'; break;",
  "      case 'paying': this.state = 'idle'; break;",
  "      case 'done': this.state = 'paying'; break;",
  '    }',
  '  }',
  '}',
].join('\n');

/** A clean terminal reducer: no forbidden state is reachable. */
const CLEAN_SOURCE = [
  'class Payment {',
  '  state = "idle";',
  '  transition(event: string): void {',
  '    switch (this.state) {',
  "      case 'idle': this.state = 'paying'; break;",
  "      case 'paying': this.state = 'done'; break;",
  '    }',
  '  }',
  '}',
].join('\n');

function baseInput(overrides: Partial<FormalDeliveryInput> = {}): FormalDeliveryInput {
  return {
    machine: 'payment-flow',
    file: 'payment-double-charge.ts',
    source: DOUBLE_CHARGE_SOURCE,
    initial: 'idle',
    invariants: [{ id: 'NoDoubleCharge', forbidden: ['done'] }],
    toolName: 'code-analyzer',
    toolVersion: '1.0.0',
    invariantSentences: { NoDoubleCharge: 'a second charge must never happen' },
    ...overrides,
  };
}

describe('R-203 deliverFormalVerdict — one gated verdict, four §5.2.9 artefacts', () => {
  it('delivers a grounded finding: verdict, one SARIF result, report, chart with breaks, replay', () => {
    const out = deliverFormalVerdict(baseInput());
    expect(out.verdict.kind).toBe('confirmed-finding');
    expect(out.hasDefect).toBe(true);
    expect(out.sarif.version).toBe('2.1.0');
    expect(out.sarif.runs[0]!.results).toHaveLength(1);
    expect(out.sarif.runs[0]!.results[0]!.ruleId).toBe('NoDoubleCharge');
    expect(out.report).toContain('a second charge must never happen');
    expect(out.report).toContain('idle → paying → done');
    expect(out.chart).toContain('classDef breaks fill:#ffecee,stroke:#e72e3b');
    expect(out.chart).toContain('class done breaks');
    expect(out.replay).toContain("visited.push('done')");
    expect(out.replay).toContain('payment-double-charge.ts:6');
  });

  it('pins a sha256 of the exact source bytes the verdict and chart were derived from', () => {
    const out = deliverFormalVerdict(baseInput());
    expect(out.sourceSha).toMatch(/^[0-9a-f]{64}$/);
    const shifted = deliverFormalVerdict(baseInput({ source: `${DOUBLE_CHARGE_SOURCE}\n` }));
    expect(shifted.sourceSha).not.toBe(out.sourceSha);
  });

  it('delivers NO defect in any artefact when the declared property holds', () => {
    const out = deliverFormalVerdict(
      baseInput({
        source: CLEAN_SOURCE,
        file: 'clean-terminal.ts',
        invariants: [{ id: 'NoDoubleCharge', forbidden: ['ghost'] }],
      }),
    );
    expect(out.verdict.kind).toBe('holds');
    expect(out.hasDefect).toBe(false);
    expect(out.sarif.runs[0]!.results).toHaveLength(0);
    expect(out.report).toContain('No grounded defect was confirmed');
    expect(out.chart).not.toContain('classDef breaks');
    expect(out.replay).toContain('confirms no grounded defect');
  });

  it('delivers NO defect when the source drifts at verification time (false-positive oracle)', () => {
    const out = deliverFormalVerdict(
      baseInput({
        // replaySource edits the paying→done hop on the shortest path, so replay refuses it.
        replaySource: DRIFTED_SOURCE,
      }),
    );
    expect(out.verdict.kind).toBe('model-false-positive');
    expect(out.hasDefect).toBe(false);
    expect(out.sarif.runs[0]!.results).toHaveLength(0);
    expect(out.chart).not.toContain('class done breaks');
    expect(out.replay).toContain('confirms no grounded defect');
  });

  it('delivers NO defect when the two engines disagree', () => {
    // A zero state cap makes crossCheck degrade; it must never surface as a finding.
    const out = deliverFormalVerdict(baseInput({ cap: 0 }));
    expect(['budget-exceeded', 'disagree']).toContain(out.verdict.kind);
    expect(out.hasDefect).toBe(false);
    expect(out.sarif.runs[0]!.results).toHaveLength(0);
    expect(out.replay).toContain('confirms no grounded defect');
  });

  it('is deterministic: the same input yields byte-identical artefacts', () => {
    const a = deliverFormalVerdict(baseInput());
    const b = deliverFormalVerdict(baseInput());
    expect(a).toEqual(b);
  });

  it('uses the caller informationUri when supplied and omits it otherwise', () => {
    const withUri = deliverFormalVerdict(baseInput({ informationUri: 'https://example.com/docs' }));
    expect(JSON.stringify(withUri.sarif)).toContain('https://example.com/docs');
    const without = deliverFormalVerdict(baseInput());
    expect(JSON.stringify(without.sarif)).not.toContain('informationUri');
  });

  it('falls back to the invariant id when no reader sentence was declared', () => {
    const out = deliverFormalVerdict(baseInput({ invariantSentences: {} }));
    expect(out.report).toContain('## NoDoubleCharge');
    expect(out.report).not.toContain('a second charge must never happen');
  });
});
