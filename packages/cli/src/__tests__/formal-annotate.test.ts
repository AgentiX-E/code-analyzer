// @code-analyzer/cli — R-205 unit suite: `formal annotate` turns a real spec into PR check-run
// annotations. RED first — import fails until commands/formal-annotate.ts exists. The whole action
// is pure over injected IO seams, so every branch is reachable without a mock framework.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  ANNOTATION_RESULT_SCHEMA,
  annotateSpec,
  createFormalAnnotateCommand,
  executeFormalAnnotate,
  formatAnnotationResult,
  parseFormalSpec,
  processIo,
} from '../commands/formal-annotate.js';

import type { FormalAnnotationIo } from '../commands/formal-annotate.js';
import type { FormalSpec } from '../commands/formal.js';

/** Typed JSON.parse — `JSON.parse` returns `any`, which the lint gate refuses to let propagate. */
function parseJson<T>(text: string): T {
  return JSON.parse(text) as T;
}

/** A complete, typed spec so an override keeps every required field — no untyped spread. */
function specObject(overrides: Partial<FormalSpec> = {}): FormalSpec {
  return {
    schema: 'code-analyzer/formal-spec/1',
    machine: 'payment-flow',
    file: 'payment-double-charge.ts',
    sourcePath: '/source.ts',
    initial: 'idle',
    invariants: [{ id: 'NoDoubleCharge', forbidden: ['done'] }],
    invariantSentences: { NoDoubleCharge: 'a second charge must never happen' },
    toolName: 'code-analyzer',
    toolVersion: '1.0.0',
    ...overrides,
  };
}

interface ChecksResult {
  readonly schema: string;
  readonly ok: boolean;
  readonly hasDefect: boolean;
  readonly annotations: readonly {
    readonly start_line: number;
    readonly annotation_level: string;
  }[];
  readonly error?: string;
}

function specFile(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    schema: 'code-analyzer/formal-spec/1',
    machine: 'payment-flow',
    file: 'payment-double-charge.ts',
    sourcePath: '/source.ts',
    initial: 'idle',
    invariants: [{ id: 'NoDoubleCharge', forbidden: ['done'] }],
    invariantSentences: { NoDoubleCharge: 'a second charge must never happen' },
    toolName: 'code-analyzer',
    toolVersion: '1.0.0',
    ...overrides,
  });
}

const DOUBLE_CHARGE_SOURCE = [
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

const CLEAN_SOURCE = [
  'export class Payment {',
  '  state = "idle";',
  '  transition(event: string): void {',
  '    switch (this.state) {',
  "      case 'idle': this.state = 'paying'; break;",
  "      case 'paying': this.state = 'done'; break;",
  '    }',
  '  }',
  '}',
  '',
].join('\n');

let captured: {
  stdout: string;
  stderr: string;
  exitCode: number | undefined;
  written: string | undefined;
};

function io(
  source: string,
  overrides: Partial<FormalAnnotationIo> = {},
  specOverrides: Record<string, unknown> = {},
): FormalAnnotationIo {
  const files: Record<string, string> = {
    '/spec.json': specFile(specOverrides),
    '/source.ts': source,
  };
  captured = { stdout: '', stderr: '', exitCode: undefined, written: undefined };
  return {
    exists: (path) => path in files,
    readFile: (path) => {
      const v = files[path];
      if (v === undefined) throw new Error(`ENOENT: ${path}`);
      return v;
    },
    writeFile: (_path, bytes) => {
      captured.written = bytes;
    },
    stdout: (text) => {
      captured.stdout += text;
    },
    stderr: (text) => {
      captured.stderr += text;
    },
    exit: (code) => {
      captured.exitCode = code;
    },
    ...overrides,
  };
}

describe('formal annotate — the action is pure over IO seams', () => {
  it('defaults to the workflow format when none is given', () => {
    const seams = io(DOUBLE_CHARGE_SOURCE);
    executeFormalAnnotate('/spec.json', {}, seams);
    expect(captured.exitCode).toBe(2);
    expect(captured.stdout).toContain('::error ');
  });

  it('emits workflow commands with exit 2 for a grounded finding', () => {
    const seams = io(DOUBLE_CHARGE_SOURCE);
    executeFormalAnnotate('/spec.json', { format: 'workflow' }, seams);
    expect(captured.exitCode).toBe(2);
    expect(captured.stdout).toContain('::error ');
    expect(captured.stdout).toContain('file=payment-double-charge.ts');
    expect(captured.stdout).toContain('line=5');
  });

  it('emits Checks API JSON with exit 2 for a grounded finding', () => {
    const seams = io(DOUBLE_CHARGE_SOURCE);
    executeFormalAnnotate('/spec.json', { format: 'checks' }, seams);
    expect(captured.exitCode).toBe(2);
    const parsed = parseJson<ChecksResult>(captured.stdout.trim());
    expect(parsed.schema).toBe(ANNOTATION_RESULT_SCHEMA);
    expect(parsed.hasDefect).toBe(true);
    expect(parsed.annotations).toHaveLength(1);
    expect(parsed.annotations[0]!.start_line).toBe(5);
    expect(parsed.annotations[0]!.annotation_level).toBe('error');
  });

  it('emits zero annotations and exit 0 for a clean machine', () => {
    const seams = io(
      CLEAN_SOURCE,
      {},
      {
        invariants: [{ id: 'NoChargeback', forbidden: ['chargeback'] }],
        invariantSentences: {},
      },
    );
    executeFormalAnnotate('/spec.json', { format: 'checks' }, seams);
    expect(captured.exitCode).toBe(0);
    const parsed = parseJson<ChecksResult>(captured.stdout.trim());
    expect(parsed.hasDefect).toBe(false);
    expect(parsed.annotations).toEqual([]);
  });

  it('emits no workflow commands and exit 0 for a clean machine', () => {
    const seams = io(
      CLEAN_SOURCE,
      {},
      {
        invariants: [{ id: 'NoChargeback', forbidden: ['chargeback'] }],
        invariantSentences: {},
      },
    );
    executeFormalAnnotate('/spec.json', { format: 'workflow' }, seams);
    expect(captured.exitCode).toBe(0);
    expect(captured.stdout.trim()).toBe('');
  });

  it('writes to a file with --output and emits nothing on stdout', () => {
    const seams = io(DOUBLE_CHARGE_SOURCE);
    executeFormalAnnotate('/spec.json', { format: 'checks', output: '/result.json' }, seams);
    expect(captured.stdout).toBe('');
    expect(captured.written).toBeTruthy();
    expect(parseJson<ChecksResult>(captured.written!.trim()).hasDefect).toBe(true);
  });

  it('refuses a missing spec with exit 1 and an actionable error', () => {
    const seams = io(DOUBLE_CHARGE_SOURCE);
    executeFormalAnnotate('/missing.json', {}, seams);
    expect(captured.exitCode).toBe(1);
    expect(captured.stderr).toContain('spec file not found');
  });

  it('refuses an unsupported format with exit 1', () => {
    const seams = io(DOUBLE_CHARGE_SOURCE);
    executeFormalAnnotate('/spec.json', { format: 'sarif' }, seams);
    expect(captured.exitCode).toBe(1);
    expect(captured.stderr).toContain('unsupported format');
  });

  it('turns a non-Error thrown by an injected reader into an actionable message', () => {
    const seams = io(DOUBLE_CHARGE_SOURCE, {
      readFile: () => {
        // eslint-disable-next-line @typescript-eslint/only-throw-error -- deliberately a non-Error, to cover the String(error) branch
        throw 'raw failure';
      },
    });
    executeFormalAnnotate('/spec.json', {}, seams);
    expect(captured.exitCode).toBe(1);
    expect(captured.stderr).toContain('raw failure');
  });

  it('formatAnnotationResult rejects a failed result in both shapes', () => {
    const failed = {
      ok: false,
      hasDefect: false,
      exitCode: 1,
      annotations: [],
      error: 'boom',
    } as const;
    const checks = formatAnnotationResult(failed, 'checks');
    expect(parseJson<ChecksResult>(checks).ok).toBe(false);
    expect(parseJson<ChecksResult>(checks).error).toBe('boom');
    expect(formatAnnotationResult(failed, 'workflow')).toBe('ERROR: boom');
  });

  it('annotateSpec downgrades an unsupported spec schema to a failed result', () => {
    const result = annotateSpec(specObject({ schema: 'code-analyzer/formal-spec/999' }), (path) =>
      path === '/source.ts' ? DOUBLE_CHARGE_SOURCE : '',
    );
    expect(result.ok).toBe(false);
    expect(result.exitCode).toBe(1);
    expect(result.error).toContain('unsupported spec schema');
  });
});

describe('formal annotate — registration and parsing contract', () => {
  it('parses a valid spec and refuses a non-object', () => {
    expect(parseFormalSpec(specFile()).machine).toBe('payment-flow');
    expect(() => parseFormalSpec('[]')).toThrow('JSON object');
  });

  it('registers `annotate` with --format and --output and drives its action', () => {
    const cmd = createFormalAnnotateCommand(processIo({ exit: () => {}, stdout: () => {} }));
    expect(cmd.name()).toBe('annotate');
    const flags = cmd.options.map((o) => o.flags);
    expect(flags.some((f) => f.includes('--format'))).toBe(true);
    expect(flags.some((f) => f.includes('--output'))).toBe(true);
    // Drive the registered action through commander's parse to cover the action closure.
    cmd.parse(['node', 'annotate', '/spec.json', '--format', 'checks'], { from: 'node' });
  });

  it('the real process seams read and write files', () => {
    const root = mkdtempSync(join(tmpdir(), 'formal-annotate-io-'));
    try {
      const io = processIo();
      const sourcePath = join(root, 'source.ts');
      io.writeFile(sourcePath, DOUBLE_CHARGE_SOURCE);
      expect(io.exists(sourcePath)).toBe(true);
      expect(io.readFile(sourcePath)).toBe(DOUBLE_CHARGE_SOURCE);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
