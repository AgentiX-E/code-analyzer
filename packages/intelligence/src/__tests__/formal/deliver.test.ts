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

/** R-206: the second extraction class, selected by `language`, must flow through the SAME bundle. */
const DOUBLE_CHARGE_JAVA = [
  'enum PayState { IDLE, PAYING, DONE }',
  'class Payment {',
  '  PayState state = PayState.IDLE;',
  '  void transition(String event) {',
  '    switch (state) {',
  '      case IDLE: state = PayState.PAYING; break;',
  '      case PAYING: state = PayState.DONE; break;',
  '      case DONE: state = PayState.PAYING; break;',
  '    }',
  '  }',
  '}',
].join('\n');

describe('R-206 deliverFormalVerdict — the Java extraction class over the same bundle', () => {
  const javaInput = (overrides: Partial<FormalDeliveryInput> = {}): FormalDeliveryInput => ({
    machine: 'payment-flow',
    file: 'Payment.java',
    source: DOUBLE_CHARGE_JAVA,
    language: 'java',
    initial: 'IDLE',
    invariants: [{ id: 'NoDoubleCharge', forbidden: ['DONE'] }],
    toolName: 'code-analyzer',
    toolVersion: '1.0.0',
    invariantSentences: { NoDoubleCharge: 'a second charge must never happen' },
    ...overrides,
  });

  it('delivers a grounded Java finding as one source-consistent bundle', () => {
    const out = deliverFormalVerdict(javaInput());
    expect(out.verdict.kind).toBe('confirmed-finding');
    expect(out.hasDefect).toBe(true);
    expect(out.sarif.runs[0]!.results).toHaveLength(1);
    expect(out.chart).toContain('IDLE');
    expect(out.chart).toContain('DONE');
    expect(out.fingerprints).toHaveLength(1);
  });

  it('delivers NO defect for a Java source that drifted at verification time', () => {
    const drifted = DOUBLE_CHARGE_JAVA.replace(
      'case PAYING: state = PayState.DONE; break;',
      'case PAYING: state = PayState.PAYING; break;',
    );
    const out = deliverFormalVerdict(javaInput({ replaySource: drifted }));
    expect(out.verdict.kind).toBe('model-false-positive');
    expect(out.hasDefect).toBe(false);
    expect(out.sarif.runs[0]!.results).toHaveLength(0);
    expect(out.fingerprints).toEqual([]);
  });
});

/** A real Python match/case reducer that double-charges (guard line + assignment line). */
const DOUBLE_CHARGE_PYTHON = [
  'class Payment:',
  '    def transition(self, event):',
  '        match self.state:',
  '            case PayState.IDLE:',
  '                self.state = PayState.PAYING',
  '            case PayState.PAYING:',
  '                self.state = PayState.DONE',
  '            case PayState.DONE:',
  '                self.state = PayState.PAYING',
  '',
].join('\n');

describe('R-207 deliverFormalVerdict — the Python extraction class over the same bundle', () => {
  const pythonInput = (overrides: Partial<FormalDeliveryInput> = {}): FormalDeliveryInput => ({
    machine: 'payment-flow',
    file: 'payment.py',
    source: DOUBLE_CHARGE_PYTHON,
    language: 'python',
    initial: 'IDLE',
    invariants: [{ id: 'NoDoubleCharge', forbidden: ['DONE'] }],
    toolName: 'code-analyzer',
    toolVersion: '1.0.0',
    invariantSentences: { NoDoubleCharge: 'a second charge must never happen' },
    ...overrides,
  });

  it('delivers a grounded Python finding as one source-consistent bundle', () => {
    const out = deliverFormalVerdict(pythonInput());
    expect(out.verdict.kind).toBe('confirmed-finding');
    expect(out.hasDefect).toBe(true);
    expect(out.sarif.runs[0]!.results).toHaveLength(1);
    expect(out.chart).toContain('IDLE');
    expect(out.chart).toContain('DONE');
    expect(out.fingerprints).toHaveLength(1);
  });

  it('delivers NO defect for a Python source whose case guard drifted at verification time', () => {
    const drifted = DOUBLE_CHARGE_PYTHON.replace(
      '            case PayState.PAYING:',
      '            case PayState.OTHER:',
    );
    const out = deliverFormalVerdict(pythonInput({ replaySource: drifted }));
    expect(out.verdict.kind).toBe('model-false-positive');
    expect(out.hasDefect).toBe(false);
    expect(out.sarif.runs[0]!.results).toHaveLength(0);
    expect(out.fingerprints).toEqual([]);
  });
});

/** A real Groovy switch reducer with double-quoted labels that double-charges. */
const DOUBLE_CHARGE_GROOVY = [
  'class Flow {',
  '    void step(event) {',
  '        switch (state) {',
  '            case "IDLE":',
  '                state = "PAYING"',
  '            case "PAYING":',
  '                state = "DONE"',
  '            case "DONE":',
  '                state = "PAYING"',
  '        }',
  '    }',
  '',
].join('\n');

describe('R-208 deliverFormalVerdict — the Groovy extraction class over the same bundle', () => {
  const groovyInput = (overrides: Partial<FormalDeliveryInput> = {}): FormalDeliveryInput => ({
    machine: 'payment-flow',
    file: 'Flow.groovy',
    source: DOUBLE_CHARGE_GROOVY,
    language: 'groovy',
    initial: 'IDLE',
    invariants: [{ id: 'NoDoubleCharge', forbidden: ['DONE'] }],
    toolName: 'code-analyzer',
    toolVersion: '1.0.0',
    invariantSentences: { NoDoubleCharge: 'a second charge must never happen' },
    ...overrides,
  });

  it('delivers a grounded Groovy finding as one source-consistent bundle', () => {
    const out = deliverFormalVerdict(groovyInput());
    expect(out.verdict.kind).toBe('confirmed-finding');
    expect(out.hasDefect).toBe(true);
    expect(out.sarif.runs[0]!.results).toHaveLength(1);
    expect(out.chart).toContain('IDLE');
    expect(out.chart).toContain('DONE');
    expect(out.fingerprints).toHaveLength(1);
  });

  it('delivers NO defect for a Groovy source whose case guard drifted at verification time', () => {
    const drifted = DOUBLE_CHARGE_GROOVY.replace(
      '            case "PAYING":',
      '            case "OTHER":',
    );
    const out = deliverFormalVerdict(groovyInput({ replaySource: drifted }));
    expect(out.verdict.kind).toBe('model-false-positive');
    expect(out.hasDefect).toBe(false);
    expect(out.sarif.runs[0]!.results).toHaveLength(0);
    expect(out.fingerprints).toEqual([]);
  });
});

/** A real Kotlin `when` reducer with arrow clauses that double-charges. */
const DOUBLE_CHARGE_KOTLIN = [
  'class Flow {',
  '    fun step(event: String) {',
  '        when (state) {',
  '            PayState.IDLE ->',
  '                state = PayState.PAYING',
  '            PayState.PAYING ->',
  '                state = PayState.DONE',
  '            PayState.DONE ->',
  '                state = PayState.PAYING',
  '        }',
  '    }',
  '',
].join('\n');

describe('R-209 deliverFormalVerdict — the Kotlin extraction class over the same bundle', () => {
  const kotlinInput = (overrides: Partial<FormalDeliveryInput> = {}): FormalDeliveryInput => ({
    machine: 'payment-flow',
    file: 'Flow.kt',
    source: DOUBLE_CHARGE_KOTLIN,
    language: 'kotlin',
    initial: 'IDLE',
    invariants: [{ id: 'NoDoubleCharge', forbidden: ['DONE'] }],
    toolName: 'code-analyzer',
    toolVersion: '1.0.0',
    invariantSentences: { NoDoubleCharge: 'a second charge must never happen' },
    ...overrides,
  });

  it('delivers a grounded Kotlin finding as one source-consistent bundle', () => {
    const out = deliverFormalVerdict(kotlinInput());
    expect(out.verdict.kind).toBe('confirmed-finding');
    expect(out.hasDefect).toBe(true);
    expect(out.sarif.runs[0]!.results).toHaveLength(1);
    expect(out.chart).toContain('IDLE');
    expect(out.chart).toContain('DONE');
    expect(out.fingerprints).toHaveLength(1);
  });

  it('delivers NO defect for a Kotlin source whose arrow guard drifted at verification time', () => {
    const drifted = DOUBLE_CHARGE_KOTLIN.replace(
      '            PayState.PAYING ->',
      '            PayState.OTHER ->',
    );
    const out = deliverFormalVerdict(kotlinInput({ replaySource: drifted }));
    expect(out.verdict.kind).toBe('model-false-positive');
    expect(out.hasDefect).toBe(false);
    expect(out.sarif.runs[0]!.results).toHaveLength(0);
    expect(out.fingerprints).toEqual([]);
  });
});

/** A real Swift `switch` reducer with dot-prefixed lowerCamelCase cases that double-charges. */
const DOUBLE_CHARGE_SWIFT = [
  'class Flow {',
  '    func step(_ event: String) {',
  '        switch state {',
  '        case .idle:',
  '            state = .paying',
  '        case .paying:',
  '            state = .done',
  '        case .done:',
  '            state = .paying',
  '        }',
  '    }',
  '',
].join('\n');

describe('R-210 deliverFormalVerdict — the Swift extraction class over the same bundle', () => {
  const swiftInput = (overrides: Partial<FormalDeliveryInput> = {}): FormalDeliveryInput => ({
    machine: 'payment-flow',
    file: 'Flow.swift',
    source: DOUBLE_CHARGE_SWIFT,
    language: 'swift',
    initial: 'idle',
    invariants: [{ id: 'NoDoubleCharge', forbidden: ['done'] }],
    toolName: 'code-analyzer',
    toolVersion: '1.0.0',
    invariantSentences: { NoDoubleCharge: 'a second charge must never happen' },
    ...overrides,
  });

  it('delivers a grounded Swift finding as one source-consistent bundle', () => {
    const out = deliverFormalVerdict(swiftInput());
    expect(out.verdict.kind).toBe('confirmed-finding');
    expect(out.hasDefect).toBe(true);
    expect(out.sarif.runs[0]!.results).toHaveLength(1);
    expect(out.chart).toContain('idle');
    expect(out.chart).toContain('done');
    expect(out.fingerprints).toHaveLength(1);
  });

  it('delivers NO defect for a Swift source whose case guard drifted at verification time', () => {
    const drifted = DOUBLE_CHARGE_SWIFT.replace('        case .paying:', '        case .other:');
    const out = deliverFormalVerdict(swiftInput({ replaySource: drifted }));
    expect(out.verdict.kind).toBe('model-false-positive');
    expect(out.hasDefect).toBe(false);
    expect(out.sarif.runs[0]!.results).toHaveLength(0);
    expect(out.fingerprints).toEqual([]);
  });
});

/** A real JavaScript `switch` reducer with two-line quoted string cases that double-charges. */
const DOUBLE_CHARGE_JAVASCRIPT = [
  'function transition(event) {',
  '  switch (state) {',
  "    case 'idle':",
  "      state = 'paying';",
  '      break;',
  "    case 'paying':",
  "      state = 'done';",
  '      break;',
  "    case 'done':",
  "      state = 'paying';",
  '      break;',
  '  }',
  '}',
  '',
].join('\n');

describe('R-211 deliverFormalVerdict — the JavaScript extraction class over the same bundle', () => {
  const javascriptInput = (overrides: Partial<FormalDeliveryInput> = {}): FormalDeliveryInput => ({
    machine: 'payment-flow',
    file: 'Flow.js',
    source: DOUBLE_CHARGE_JAVASCRIPT,
    language: 'javascript',
    initial: 'idle',
    invariants: [{ id: 'NoDoubleCharge', forbidden: ['done'] }],
    toolName: 'code-analyzer',
    toolVersion: '1.0.0',
    invariantSentences: { NoDoubleCharge: 'a second charge must never happen' },
    ...overrides,
  });

  it('delivers a grounded JavaScript finding as one source-consistent bundle', () => {
    const out = deliverFormalVerdict(javascriptInput());
    expect(out.verdict.kind).toBe('confirmed-finding');
    expect(out.hasDefect).toBe(true);
    expect(out.sarif.runs[0]!.results).toHaveLength(1);
    expect(out.chart).toContain('idle');
    expect(out.chart).toContain('done');
    expect(out.fingerprints).toHaveLength(1);
  });

  it('delivers NO defect for a JavaScript source whose case guard drifted at verification time', () => {
    const drifted = DOUBLE_CHARGE_JAVASCRIPT.replace("    case 'paying':", "    case 'other':");
    const out = deliverFormalVerdict(javascriptInput({ replaySource: drifted }));
    expect(out.verdict.kind).toBe('model-false-positive');
    expect(out.hasDefect).toBe(false);
    expect(out.sarif.runs[0]!.results).toHaveLength(0);
    expect(out.fingerprints).toEqual([]);
  });
});

const DOUBLE_CHARGE_ARKTS = [
  'enum PayState { IDLE, PAYING, DONE }',
  'struct PaymentView {',
  '  @State currentState: PayState = PayState.IDLE;',
  '  transition(event: string): void {',
  '    switch (this.currentState) {',
  '      case PayState.IDLE:',
  '        this.currentState = PayState.PAYING;',
  '        break;',
  '      case PayState.PAYING:',
  '        this.currentState = PayState.DONE;',
  '        break;',
  '      case PayState.DONE:',
  '        this.currentState = PayState.PAYING;',
  '        break;',
  '    }',
  '  }',
  '}',
  '',
].join('\n');

describe('R-212 deliverFormalVerdict — the ArkTS extraction class over the same bundle', () => {
  const arktsInput = (overrides: Partial<FormalDeliveryInput> = {}): FormalDeliveryInput => ({
    machine: 'payment-flow',
    file: 'PaymentView.ets',
    source: DOUBLE_CHARGE_ARKTS,
    language: 'arkts',
    initial: 'IDLE',
    invariants: [{ id: 'NoDoubleCharge', forbidden: ['DONE'] }],
    toolName: 'code-analyzer',
    toolVersion: '1.0.0',
    invariantSentences: { NoDoubleCharge: 'a second charge must never happen' },
    ...overrides,
  });

  it('delivers a grounded ArkTS finding as one source-consistent bundle', () => {
    const out = deliverFormalVerdict(arktsInput());
    expect(out.verdict.kind).toBe('confirmed-finding');
    expect(out.hasDefect).toBe(true);
    expect(out.sarif.runs[0]!.results).toHaveLength(1);
    expect(out.chart).toContain('IDLE');
    expect(out.chart).toContain('DONE');
    expect(out.fingerprints).toHaveLength(1);
  });

  it('delivers NO defect for an ArkTS source whose case guard drifted at verification time', () => {
    const drifted = DOUBLE_CHARGE_ARKTS.replace(
      '      case PayState.PAYING:',
      '      case PayState.OTHER:',
    );
    const out = deliverFormalVerdict(arktsInput({ replaySource: drifted }));
    expect(out.verdict.kind).toBe('model-false-positive');
    expect(out.hasDefect).toBe(false);
    expect(out.sarif.runs[0]!.results).toHaveLength(0);
    expect(out.fingerprints).toEqual([]);
  });
});
