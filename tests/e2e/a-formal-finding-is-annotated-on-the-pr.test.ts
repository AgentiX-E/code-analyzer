// @code-analyzer/cli E2E — R-205 user story: a reviewer wants a grounded formal defect to appear
// on the pull request as a check-run annotation, pinned to the line that still carries it — and a
// finding that drifted from the source must post nothing. This story writes a real spec and a real
// source file to a temporary checkout, runs `formal annotate` through its real action with captured
// IO seams, and reads back the workflow commands and Checks API JSON. No mock framework: source and
// spec are real bytes on disk and the reader is the real readFileSync.

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  executeFormalAnnotate,
  processIo,
  type FormalAnnotationIo,
} from '../../packages/cli/src/commands/formal-annotate.js';

const PAYMENT = [
  'export class Payment {',
  '  state = "idle";',
  '  transition(event: string): void {',
  '    switch (this.state) {',
  "      case 'idle': this.state = 'paying'; break;",
  "      case 'paying': this.state = 'done'; break;",
  "      case 'done': this.state = 'paying'; break;",
  '    }',
  '  }',
  '}',
  '',
].join('\n');

function spec(overrides: Record<string, unknown> = {}, sourcePath = ''): string {
  return JSON.stringify({
    schema: 'code-analyzer/formal-spec/1',
    machine: 'payment-flow',
    file: 'payment-double-charge.ts',
    sourcePath,
    initial: 'idle',
    invariants: [{ id: 'NoDoubleCharge', forbidden: ['done'] }],
    invariantSentences: { NoDoubleCharge: 'a second charge must never happen' },
    toolName: 'code-analyzer',
    toolVersion: '1.0.0',
    ...overrides,
  });
}

let root: string;
let state: { stdout: string; stderr: string; exitCode: number | undefined };

function seams(): FormalAnnotationIo {
  state = { stdout: '', stderr: '', exitCode: undefined };
  return processIo({
    stdout: (t) => {
      state.stdout += t;
    },
    stderr: (t) => {
      state.stderr += t;
    },
    exit: (c) => {
      state.exitCode = c;
    },
  });
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'formal-annotation-e2e-'));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('E2E — a reviewer sees a grounded finding annotated on the PR', () => {
  it('annotates the real line with a reader sentence and a stable fingerprint', () => {
    const sourcePath = join(root, 'payment-double-charge.ts');
    const specPath = join(root, 'spec.json');
    writeFileSync(sourcePath, PAYMENT, 'utf8');
    writeFileSync(specPath, spec({}, sourcePath), 'utf8');

    executeFormalAnnotate(specPath, { format: 'checks' }, seams());

    expect(state.exitCode).toBe(2);
    const result = JSON.parse(state.stdout.trim());
    expect(result.hasDefect).toBe(true);
    expect(result.annotations).toHaveLength(1);
    const a = result.annotations[0];
    expect(a.path).toBe('payment-double-charge.ts');
    expect(a.start_line).toBe(5);
    expect(a.annotation_level).toBe('error');
    expect(a.message.toLowerCase()).toContain('a second charge must never happen');
    expect(a.message).toContain('da5c4345');
  });

  it('posts no annotation when the source at verification time drifted off the path', () => {
    const sourcePath = join(root, 'payment-double-charge.ts');
    const replayPath = join(root, 'replay.ts');
    const specPath = join(root, 'spec.json');
    const drifted = PAYMENT.replace(
      "case 'paying': this.state = 'done'; break;",
      "case 'paying': this.state = 'idle'; break;",
    );
    writeFileSync(sourcePath, PAYMENT, 'utf8');
    writeFileSync(replayPath, drifted, 'utf8');
    writeFileSync(specPath, spec({ replaySourcePath: replayPath }, sourcePath), 'utf8');

    executeFormalAnnotate(specPath, { format: 'checks' }, seams());

    expect(state.exitCode).toBe(0);
    const result = JSON.parse(state.stdout.trim());
    expect(result.hasDefect).toBe(false);
    expect(result.annotations).toEqual([]);
  });

  it('emits a GitHub Actions workflow command a Runner can post as a PR annotation', () => {
    const sourcePath = join(root, 'payment-double-charge.ts');
    const specPath = join(root, 'spec.json');
    writeFileSync(sourcePath, PAYMENT, 'utf8');
    writeFileSync(specPath, spec({}, sourcePath), 'utf8');

    executeFormalAnnotate(specPath, { format: 'workflow' }, seams());

    expect(state.exitCode).toBe(2);
    const lines = state.stdout.trim().split('\n');
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('::error file=payment-double-charge.ts,line=5');
    expect(lines[0]).toContain('title=NoDoubleCharge');
    expect(readFileSync(sourcePath, 'utf8')).toContain("case 'done': this.state = 'paying'");
  });

  it('annotates a grounded Java enum-switch finding at the real Java line (R-206)', () => {
    const java = [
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
      '',
    ].join('\n');
    const sourcePath = join(root, 'Payment.java');
    const specPath = join(root, 'spec.json');
    writeFileSync(sourcePath, java, 'utf8');
    writeFileSync(
      specPath,
      spec(
        {
          language: 'java',
          file: 'Payment.java',
          initial: 'IDLE',
          invariants: [{ id: 'NoDoubleCharge', forbidden: ['DONE'] }],
          invariantSentences: { NoDoubleCharge: 'a second charge must never happen' },
        },
        sourcePath,
      ),
      'utf8',
    );

    executeFormalAnnotate(specPath, { format: 'checks' }, seams());

    expect(state.exitCode).toBe(2);
    const result = JSON.parse(state.stdout.trim());
    expect(result.hasDefect).toBe(true);
    expect(result.annotations).toHaveLength(1);
    const a = result.annotations[0];
    expect(a.path).toBe('Payment.java');
    // The first grounded hop IDLE->PAYING lives on the real Java line 6.
    expect(a.start_line).toBe(6);
    expect(a.annotation_level).toBe('error');
    expect(a.message.toLowerCase()).toContain('a second charge must never happen');
  });

  it('posts no annotation for a Java source that drifted at verification time (R-206)', () => {
    const java = [
      'enum S { IDLE, PAYING, DONE }',
      'class Flow {',
      '  S state = S.IDLE;',
      '  void step(String e) {',
      '    switch (state) {',
      '      case IDLE: state = S.PAYING; break;',
      '      case PAYING: state = S.DONE; break;',
      '      case DONE: state = S.PAYING; break;',
      '    }',
      '  }',
      '}',
    ].join('\n');
    const drifted = java.replace(
      'case PAYING: state = S.DONE; break;',
      'case PAYING: state = S.PAYING; break;',
    );
    const sourcePath = join(root, 'Flow.java');
    const replayPath = join(root, 'replay.java');
    const specPath = join(root, 'spec.json');
    writeFileSync(sourcePath, java, 'utf8');
    writeFileSync(replayPath, drifted, 'utf8');
    writeFileSync(
      specPath,
      spec(
        {
          language: 'java',
          file: 'Flow.java',
          initial: 'IDLE',
          invariants: [{ id: 'NoDoubleCharge', forbidden: ['DONE'] }],
          invariantSentences: { NoDoubleCharge: 'a second charge must never happen' },
          replaySourcePath: replayPath,
        },
        sourcePath,
      ),
      'utf8',
    );

    executeFormalAnnotate(specPath, { format: 'checks' }, seams());

    expect(state.exitCode).toBe(0);
    const result = JSON.parse(state.stdout.trim());
    expect(result.hasDefect).toBe(false);
    expect(result.annotations).toEqual([]);
  });

  it('annotates a grounded Python match/case finding at the real assignment line (R-207)', () => {
    const python = [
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
    const sourcePath = join(root, 'payment.py');
    const specPath = join(root, 'spec.json');
    writeFileSync(sourcePath, python, 'utf8');
    writeFileSync(
      specPath,
      spec(
        {
          language: 'python',
          file: 'payment.py',
          initial: 'IDLE',
          invariants: [{ id: 'NoDoubleCharge', forbidden: ['DONE'] }],
          invariantSentences: { NoDoubleCharge: 'a second charge must never happen' },
        },
        sourcePath,
      ),
      'utf8',
    );

    executeFormalAnnotate(specPath, { format: 'checks' }, seams());

    expect(state.exitCode).toBe(2);
    const result = JSON.parse(state.stdout.trim());
    expect(result.hasDefect).toBe(true);
    expect(result.annotations).toHaveLength(1);
    const a = result.annotations[0];
    expect(a.path).toBe('payment.py');
    // The first grounded hop IDLE->PAYING lives on the real Python assignment line 5.
    expect(a.start_line).toBe(5);
    expect(a.annotation_level).toBe('error');
    expect(a.message.toLowerCase()).toContain('a second charge must never happen');
  });

  it('posts no annotation for a Python source whose case guard drifted at verification time (R-207)', () => {
    const python = [
      'class Flow:',
      '    def step(self, event):',
      '        match self.state:',
      '            case PayState.IDLE:',
      '                self.state = PayState.PAYING',
      '            case PayState.PAYING:',
      '                self.state = PayState.DONE',
      '            case PayState.DONE:',
      '                self.state = PayState.PAYING',
      '',
    ].join('\n');
    const drifted = python.replace(
      '            case PayState.PAYING:',
      '            case PayState.OTHER:',
    );
    const sourcePath = join(root, 'flow.py');
    const replayPath = join(root, 'replay.py');
    const specPath = join(root, 'spec.json');
    writeFileSync(sourcePath, python, 'utf8');
    writeFileSync(replayPath, drifted, 'utf8');
    writeFileSync(
      specPath,
      spec(
        {
          language: 'python',
          file: 'flow.py',
          initial: 'IDLE',
          invariants: [{ id: 'NoDoubleCharge', forbidden: ['DONE'] }],
          invariantSentences: { NoDoubleCharge: 'a second charge must never happen' },
          replaySourcePath: replayPath,
        },
        sourcePath,
      ),
      'utf8',
    );

    executeFormalAnnotate(specPath, { format: 'checks' }, seams());

    expect(state.exitCode).toBe(0);
    const result = JSON.parse(state.stdout.trim());
    expect(result.hasDefect).toBe(false);
    expect(result.annotations).toEqual([]);
  });

  it('annotates a grounded Groovy double-quoted-string finding at the real assignment line (R-208)', () => {
    const groovy = [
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
    const sourcePath = join(root, 'Flow.groovy');
    const specPath = join(root, 'spec.json');
    writeFileSync(sourcePath, groovy, 'utf8');
    writeFileSync(
      specPath,
      spec(
        {
          language: 'groovy',
          file: 'Flow.groovy',
          initial: 'IDLE',
          invariants: [{ id: 'NoDoubleCharge', forbidden: ['DONE'] }],
          invariantSentences: { NoDoubleCharge: 'a second charge must never happen' },
        },
        sourcePath,
      ),
      'utf8',
    );

    executeFormalAnnotate(specPath, { format: 'checks' }, seams());

    expect(state.exitCode).toBe(2);
    const result = JSON.parse(state.stdout.trim());
    expect(result.hasDefect).toBe(true);
    expect(result.annotations).toHaveLength(1);
    const a = result.annotations[0];
    expect(a.path).toBe('Flow.groovy');
    // The first grounded hop IDLE->PAYING lives on the real Groovy assignment line 5.
    expect(a.start_line).toBe(5);
    expect(a.annotation_level).toBe('error');
    expect(a.message.toLowerCase()).toContain('a second charge must never happen');
  });

  it('posts no annotation for a Groovy source whose case guard drifted at verification time (R-208)', () => {
    const groovy = [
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
    const drifted = groovy.replace('            case "PAYING":', '            case "OTHER":');
    const sourcePath = join(root, 'flow.groovy');
    const replayPath = join(root, 'replay.groovy');
    const specPath = join(root, 'spec.json');
    writeFileSync(sourcePath, groovy, 'utf8');
    writeFileSync(replayPath, drifted, 'utf8');
    writeFileSync(
      specPath,
      spec(
        {
          language: 'groovy',
          file: 'flow.groovy',
          initial: 'IDLE',
          invariants: [{ id: 'NoDoubleCharge', forbidden: ['DONE'] }],
          invariantSentences: { NoDoubleCharge: 'a second charge must never happen' },
          replaySourcePath: replayPath,
        },
        sourcePath,
      ),
      'utf8',
    );

    executeFormalAnnotate(specPath, { format: 'checks' }, seams());

    expect(state.exitCode).toBe(0);
    const result = JSON.parse(state.stdout.trim());
    expect(result.hasDefect).toBe(false);
    expect(result.annotations).toEqual([]);
  });

  it('annotates a grounded Kotlin when-arrow finding at the real assignment line (R-209)', () => {
    const kotlin = [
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
    const sourcePath = join(root, 'Flow.kt');
    const specPath = join(root, 'spec.json');
    writeFileSync(sourcePath, kotlin, 'utf8');
    writeFileSync(
      specPath,
      spec(
        {
          language: 'kotlin',
          file: 'Flow.kt',
          initial: 'IDLE',
          invariants: [{ id: 'NoDoubleCharge', forbidden: ['DONE'] }],
          invariantSentences: { NoDoubleCharge: 'a second charge must never happen' },
        },
        sourcePath,
      ),
      'utf8',
    );

    executeFormalAnnotate(specPath, { format: 'checks' }, seams());

    expect(state.exitCode).toBe(2);
    const result = JSON.parse(state.stdout.trim());
    expect(result.hasDefect).toBe(true);
    expect(result.annotations).toHaveLength(1);
    const a = result.annotations[0];
    expect(a.path).toBe('Flow.kt');
    // The first grounded hop IDLE->PAYING lives on the real Kotlin assignment line 5.
    expect(a.start_line).toBe(5);
    expect(a.annotation_level).toBe('error');
    expect(a.message.toLowerCase()).toContain('a second charge must never happen');
  });

  it('posts no annotation for a Kotlin source whose arrow guard drifted at verification time (R-209)', () => {
    const kotlin = [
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
    const drifted = kotlin.replace(
      '            PayState.PAYING ->',
      '            PayState.OTHER ->',
    );
    const sourcePath = join(root, 'flow.kt');
    const replayPath = join(root, 'replay.kt');
    const specPath = join(root, 'spec.json');
    writeFileSync(sourcePath, kotlin, 'utf8');
    writeFileSync(replayPath, drifted, 'utf8');
    writeFileSync(
      specPath,
      spec(
        {
          language: 'kotlin',
          file: 'flow.kt',
          initial: 'IDLE',
          invariants: [{ id: 'NoDoubleCharge', forbidden: ['DONE'] }],
          invariantSentences: { NoDoubleCharge: 'a second charge must never happen' },
          replaySourcePath: replayPath,
        },
        sourcePath,
      ),
      'utf8',
    );

    executeFormalAnnotate(specPath, { format: 'checks' }, seams());

    expect(state.exitCode).toBe(0);
    const result = JSON.parse(state.stdout.trim());
    expect(result.hasDefect).toBe(false);
    expect(result.annotations).toEqual([]);
  });

  it('annotates a grounded Swift dot-case finding at the real assignment line (R-210)', () => {
    const swift = [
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
    const sourcePath = join(root, 'Flow.swift');
    const specPath = join(root, 'spec.json');
    writeFileSync(sourcePath, swift, 'utf8');
    writeFileSync(
      specPath,
      spec(
        {
          language: 'swift',
          file: 'Flow.swift',
          initial: 'idle',
          invariants: [{ id: 'NoDoubleCharge', forbidden: ['done'] }],
          invariantSentences: { NoDoubleCharge: 'a second charge must never happen' },
        },
        sourcePath,
      ),
      'utf8',
    );

    executeFormalAnnotate(specPath, { format: 'checks' }, seams());

    expect(state.exitCode).toBe(2);
    const result = JSON.parse(state.stdout.trim());
    expect(result.hasDefect).toBe(true);
    expect(result.annotations).toHaveLength(1);
    const a = result.annotations[0];
    expect(a.path).toBe('Flow.swift');
    // The first grounded hop idle->paying lives on the real Swift assignment line 5.
    expect(a.start_line).toBe(5);
    expect(a.annotation_level).toBe('error');
    expect(a.message.toLowerCase()).toContain('a second charge must never happen');
  });

  it('posts no annotation for a Swift source whose case guard drifted at verification time (R-210)', () => {
    const swift = [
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
    const drifted = swift.replace('        case .paying:', '        case .other:');
    const sourcePath = join(root, 'flow.swift');
    const replayPath = join(root, 'replay.swift');
    const specPath = join(root, 'spec.json');
    writeFileSync(sourcePath, swift, 'utf8');
    writeFileSync(replayPath, drifted, 'utf8');
    writeFileSync(
      specPath,
      spec(
        {
          language: 'swift',
          file: 'flow.swift',
          initial: 'idle',
          invariants: [{ id: 'NoDoubleCharge', forbidden: ['done'] }],
          invariantSentences: { NoDoubleCharge: 'a second charge must never happen' },
          replaySourcePath: replayPath,
        },
        sourcePath,
      ),
      'utf8',
    );

    executeFormalAnnotate(specPath, { format: 'checks' }, seams());

    expect(state.exitCode).toBe(0);
    const result = JSON.parse(state.stdout.trim());
    expect(result.hasDefect).toBe(false);
    expect(result.annotations).toEqual([]);
  });

  it('annotates a grounded JavaScript quoted-string finding at the real assignment line (R-211)', () => {
    const javascript = [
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
    const sourcePath = join(root, 'Flow.js');
    const specPath = join(root, 'spec.json');
    writeFileSync(sourcePath, javascript, 'utf8');
    writeFileSync(
      specPath,
      spec(
        {
          language: 'javascript',
          file: 'Flow.js',
          initial: 'idle',
          invariants: [{ id: 'NoDoubleCharge', forbidden: ['done'] }],
          invariantSentences: { NoDoubleCharge: 'a second charge must never happen' },
        },
        sourcePath,
      ),
      'utf8',
    );

    executeFormalAnnotate(specPath, { format: 'checks' }, seams());

    expect(state.exitCode).toBe(2);
    const result = JSON.parse(state.stdout.trim());
    expect(result.hasDefect).toBe(true);
    expect(result.annotations).toHaveLength(1);
    const a = result.annotations[0];
    expect(a.path).toBe('Flow.js');
    // The first grounded hop idle->paying lives on the real JavaScript assignment line 4.
    expect(a.start_line).toBe(4);
    expect(a.annotation_level).toBe('error');
    expect(a.message.toLowerCase()).toContain('a second charge must never happen');
  });

  it('posts no annotation for a JavaScript source whose case guard drifted at verification time (R-211)', () => {
    const javascript = [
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
    const drifted = javascript.replace("    case 'paying':", "    case 'other':");
    const sourcePath = join(root, 'flow.js');
    const replayPath = join(root, 'replay.js');
    const specPath = join(root, 'spec.json');
    writeFileSync(sourcePath, javascript, 'utf8');
    writeFileSync(replayPath, drifted, 'utf8');
    writeFileSync(
      specPath,
      spec(
        {
          language: 'javascript',
          file: 'flow.js',
          initial: 'idle',
          invariants: [{ id: 'NoDoubleCharge', forbidden: ['done'] }],
          invariantSentences: { NoDoubleCharge: 'a second charge must never happen' },
          replaySourcePath: replayPath,
        },
        sourcePath,
      ),
      'utf8',
    );

    executeFormalAnnotate(specPath, { format: 'checks' }, seams());

    expect(state.exitCode).toBe(0);
    const result = JSON.parse(state.stdout.trim());
    expect(result.hasDefect).toBe(false);
    expect(result.annotations).toEqual([]);
  });

  it('annotates a grounded ArkTS @State finding at the real assignment line (R-212)', () => {
    const arkts = [
      'enum PayState { IDLE, PAYING, DONE }', // 1
      'struct PaymentView {', // 2
      '  @State currentState: PayState = PayState.IDLE;', // 3
      '  transition(event: string): void {', // 4
      '    switch (this.currentState) {', // 5
      '      case PayState.IDLE:', // 6
      '        this.currentState = PayState.PAYING;', // 7
      '        break;', // 8
      '      case PayState.PAYING:', // 9
      '        this.currentState = PayState.DONE;', // 10
      '        break;', // 11
      '      case PayState.DONE:', // 12
      '        this.currentState = PayState.PAYING;', // 13
      '        break;', // 14
      '    }', // 15
      '  }', // 16
      '}', // 17
      '', // 18
    ].join('\n');
    const sourcePath = join(root, 'PaymentView.ets');
    const specPath = join(root, 'spec.json');
    writeFileSync(sourcePath, arkts, 'utf8');
    writeFileSync(
      specPath,
      spec(
        {
          language: 'arkts',
          file: 'PaymentView.ets',
          initial: 'IDLE',
          invariants: [{ id: 'NoDoubleCharge', forbidden: ['DONE'] }],
          invariantSentences: { NoDoubleCharge: 'a second charge must never happen' },
        },
        sourcePath,
      ),
      'utf8',
    );

    executeFormalAnnotate(specPath, { format: 'checks' }, seams());

    expect(state.exitCode).toBe(2);
    const result = JSON.parse(state.stdout.trim());
    expect(result.hasDefect).toBe(true);
    expect(result.annotations).toHaveLength(1);
    const a = result.annotations[0];
    expect(a.path).toBe('PaymentView.ets');
    // The first grounded hop IDLE->PAYING lives on the real ArkTS assignment line 7.
    expect(a.start_line).toBe(7);
    expect(a.annotation_level).toBe('error');
    expect(a.message.toLowerCase()).toContain('a second charge must never happen');
  });

  it('posts no annotation for an ArkTS source whose case guard drifted at verification time (R-212)', () => {
    const arkts = [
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
    const drifted = arkts.replace('      case PayState.PAYING:', '      case PayState.OTHER:');
    const sourcePath = join(root, 'flow.ets');
    const replayPath = join(root, 'replay.ets');
    const specPath = join(root, 'spec.json');
    writeFileSync(sourcePath, arkts, 'utf8');
    writeFileSync(replayPath, drifted, 'utf8');
    writeFileSync(
      specPath,
      spec(
        {
          language: 'arkts',
          file: 'flow.ets',
          initial: 'IDLE',
          invariants: [{ id: 'NoDoubleCharge', forbidden: ['DONE'] }],
          invariantSentences: { NoDoubleCharge: 'a second charge must never happen' },
          replaySourcePath: replayPath,
        },
        sourcePath,
      ),
      'utf8',
    );

    executeFormalAnnotate(specPath, { format: 'checks' }, seams());

    expect(state.exitCode).toBe(0);
    const result = JSON.parse(state.stdout.trim());
    expect(result.hasDefect).toBe(false);
    expect(result.annotations).toEqual([]);
  });
});
