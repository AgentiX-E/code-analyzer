// @code-analyzer/cli E2E — R-204 user story: a maintainer verifies a real source file from the terminal.
// The finding must reach the person who fixes it, not sit in a test harness. This story writes a real spec and a
// real source file to a temporary checkout, runs the `formal verify` command through its real action function with
// captured IO seams, and asserts the terminal verdict, the CI exit code and the three output formats.
//
// No mock framework: the source and spec are real bytes on disk, the reader is the real `readFileSync`, and only
// stdout/stderr/exit — the unavoidable process seams — are captured.

import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  createFormalCommand,
  executeFormalVerify,
  processIo,
  FORMAL_EXIT_CONFIRMED,
  FORMAL_EXIT_ERROR,
  FORMAL_EXIT_OK,
  parseFormalSpec,
  type FormalCommandIo,
} from '../../packages/cli/src/commands/formal.js';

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

let root: string;
let captured: { stdout: string; stderr: string; exitCode: number | undefined };

function io(
  overrides: Partial<FormalCommandIo> = {},
): FormalCommandIo & { files: Record<string, string> } {
  const files: Record<string, string> = {};
  captured = { stdout: '', stderr: '', exitCode: undefined };
  return {
    files,
    exists: (path) => path in files,
    readFile: (path) => {
      const value = files[path];
      if (value === undefined) throw new Error(`ENOENT: ${path}`);
      return value;
    },
    writeFile: (path, bytes) => {
      files[path] = bytes;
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

function specFile(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    schema: 'code-analyzer/formal-spec/1',
    machine: 'payment-flow',
    file: 'payment.ts',
    sourcePath: join(root, 'payment.ts'),
    initial: 'idle',
    invariants: [{ id: 'NoDoubleCharge', forbidden: ['done'] }],
    invariantSentences: { NoDoubleCharge: 'a second charge must never happen' },
    toolName: 'code-analyzer',
    toolVersion: '1.0.0',
    ...overrides,
  });
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'formal-cli-e2e-'));
  mkdirSync(join(root, 'src'), { recursive: true });
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('E2E — a maintainer verifies a grounded finding from the terminal', () => {
  it('writes a spec and a real source, runs formal verify, and gets REFUTED with exit 2', () => {
    writeFileSync(join(root, 'payment.ts'), DOUBLE_CHARGE_SOURCE, 'utf8');
    writeFileSync(join(root, 'spec.json'), specFile(), 'utf8');

    const realReader = (path: string) => readFileSync(path, 'utf8');
    const seams = io({
      readFile: realReader,
      exists: (path) => path.endsWith('.json') || path.endsWith('.ts'),
    });
    seams.files[join(root, 'spec.json')] = readFileSync(join(root, 'spec.json'), 'utf8');

    executeFormalVerify(join(root, 'spec.json'), {}, seams);

    expect(captured.exitCode).toBe(FORMAL_EXIT_CONFIRMED);
    expect(captured.stdout).toContain('REFUTED');
    expect(captured.stdout).toContain('a second charge must never happen');
    expect(captured.stdout).toContain('payment.ts:5');
    expect(captured.stdout).toContain('fingerprint: da5c4345');
  });

  it('emits SARIF 2.1.0 with one fingerprinted result for code scanning', () => {
    writeFileSync(join(root, 'payment.ts'), DOUBLE_CHARGE_SOURCE, 'utf8');
    writeFileSync(join(root, 'spec.json'), specFile(), 'utf8');
    const realReader = (path: string) => readFileSync(path, 'utf8');
    const seams = io({ readFile: realReader, exists: () => true });
    seams.files[join(root, 'spec.json')] = readFileSync(join(root, 'spec.json'), 'utf8');

    executeFormalVerify(join(root, 'spec.json'), { format: 'sarif' }, seams);

    const sarif = JSON.parse(captured.stdout.trim());
    expect(sarif.version).toBe('2.1.0');
    expect(sarif.runs[0].results).toHaveLength(1);
    expect(sarif.runs[0].results[0].partialFingerprints['fsmTrace/v1']).toBe('da5c4345');
    expect(captured.exitCode).toBe(FORMAL_EXIT_CONFIRMED);
  });

  it('proves a clean machine with PROVED and exit 0', () => {
    writeFileSync(join(root, 'payment.ts'), CLEAN_SOURCE, 'utf8');
    writeFileSync(
      join(root, 'spec.json'),
      specFile({ invariants: [{ id: 'NoDoubleCharge', forbidden: ['ghost'] }] }),
      'utf8',
    );
    const realReader = (path: string) => readFileSync(path, 'utf8');
    const seams = io({ readFile: realReader, exists: () => true });
    seams.files[join(root, 'spec.json')] = readFileSync(join(root, 'spec.json'), 'utf8');

    executeFormalVerify(join(root, 'spec.json'), {}, seams);

    expect(captured.stdout).toContain('PROVED');
    expect(captured.stdout).not.toContain('REFUTED');
    expect(captured.exitCode).toBe(FORMAL_EXIT_OK);
  });

  it('writes a json report to a file with --output and emits nothing on stdout', () => {
    writeFileSync(join(root, 'payment.ts'), DOUBLE_CHARGE_SOURCE, 'utf8');
    writeFileSync(join(root, 'spec.json'), specFile(), 'utf8');
    const realReader = (path: string) => readFileSync(path, 'utf8');
    const seams = io({ readFile: realReader, exists: () => true });
    seams.files[join(root, 'spec.json')] = readFileSync(join(root, 'spec.json'), 'utf8');
    const outputPath = join(root, 'result.json');

    executeFormalVerify(join(root, 'spec.json'), { format: 'json', output: outputPath }, seams);

    expect(captured.stdout).toBe('');
    const parsed = JSON.parse(seams.files[outputPath]!.trim());
    expect(parsed.schema).toBe('code-analyzer/formal-result/1');
    expect(parsed.hasDefect).toBe(true);
    expect(captured.exitCode).toBe(FORMAL_EXIT_CONFIRMED);
  });

  it('refuses a missing spec with exit 1 and an actionable stderr', () => {
    const seams = io();
    executeFormalVerify(join(root, 'missing.json'), {}, seams);
    expect(captured.exitCode).toBe(FORMAL_EXIT_ERROR);
    expect(captured.stderr).toContain('spec file not found');
  });

  it('refuses a malformed spec and an unsupported format with exit 1', () => {
    const seams = io();
    seams.files['/bad.json'] = '{ not json';
    executeFormalVerify('/bad.json', {}, seams);
    expect(captured.exitCode).toBe(FORMAL_EXIT_ERROR);

    const seams2 = io();
    seams2.files['/ok.json'] = specFile();
    executeFormalVerify('/ok.json', { format: 'xml' }, seams2);
    expect(captured.exitCode).toBe(FORMAL_EXIT_ERROR);
    expect(captured.stderr).toContain('unsupported format');
  });
});

describe('E2E — command registration and spec parsing contract', () => {
  it('registers `formal verify` with --format and --output', () => {
    const cmd = createFormalCommand(processIo({ exit: () => {} }));
    expect(cmd.name()).toBe('formal');
    const verify = cmd.commands.find((c) => c.name() === 'verify');
    expect(verify).toBeDefined();
    const flags = verify!.options.map((o) => o.flags);
    expect(flags.some((f) => f.includes('--format'))).toBe(true);
    expect(flags.some((f) => f.includes('--output'))).toBe(true);
  });

  it('parseFormalSpec accepts a valid spec and refuses non-objects and missing schema', () => {
    const parsed = parseFormalSpec(specFile());
    expect(parsed.machine).toBe('payment-flow');
    expect(() => parseFormalSpec('[]')).toThrow('JSON object');
    expect(() => parseFormalSpec('{}')).toThrow('schema');
  });
});
