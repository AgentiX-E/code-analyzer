import { describe, expect, it } from 'vitest';

import {
  createFormalDiscoverCommand,
  executeFormalDiscover,
  formatDecisionTemplate,
  formatFormalDiscoverResult,
  FORMAL_DECISIONS_SCHEMA,
  FORMAL_DISCOVER_SCHEMA,
  runFormalDiscover,
} from '../commands/formal-discover.js';

import type { FormalCommandIo, FormalSpec } from '../commands/formal.js';

function parseJson<T>(text: string): T {
  return JSON.parse(text) as T;
}

const DOUBLE_CHARGE = [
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

const TEST_SOURCE = [
  "expect(payment.state).not.toBe('done');",
  "expect(payment.state).not.toBe('paying');",
  "expect(payment.state).not.toBe('idle');",
].join('\n');

function spec(overrides: Partial<FormalSpec> = {}): FormalSpec {
  return {
    schema: 'code-analyzer/formal-spec/1',
    machine: 'payment-flow',
    file: 'payment.ts',
    sourcePath: '/repo/payment.ts',
    testPath: '/repo/payment.test.ts',
    initial: 'idle',
    invariants: [],
    invariantSentences: {},
    toolName: 'code-analyzer',
    toolVersion: '1.0.0',
    ...overrides,
  };
}

function reader(map: Record<string, string>): (path: string) => string {
  return (path) => {
    const value = map[path];
    if (value === undefined) throw new Error(`ENOENT: ${path}`);
    return value;
  };
}

function io(
  files: Record<string, string>,
  overrides: Partial<FormalCommandIo> = {},
): FormalCommandIo & { out: { stdout: string; stderr: string; exitCode: number | undefined } } {
  const out = { stdout: '', stderr: '', exitCode: undefined as number | undefined };
  return {
    out,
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
      out.stdout += text;
    },
    stderr: (text) => {
      out.stderr += text;
    },
    exit: (code) => {
      out.exitCode = code;
    },
    ...overrides,
  };
}

describe('R-302 runFormalDiscover — candidates, explicit decisions and the gated verdict', () => {
  it('lists candidates without a verdict when nothing is declared or accepted', () => {
    const result = runFormalDiscover(
      spec(),
      reader({
        '/repo/payment.ts': DOUBLE_CHARGE,
        '/repo/payment.test.ts': TEST_SOURCE,
      }),
    );
    expect(result.ok).toBe(true);
    expect(result.exitCode).toBe(0);
    expect(result.candidates).toHaveLength(3);
    expect(result.accepted).toEqual([]);
    expect(result.rejected).toEqual([]);
    expect(result.undecided).toHaveLength(3);
    expect(result.verdictKind).toBeUndefined();
    expect(result.verdict).toBeUndefined();
  });

  it('verifies with accepted candidates only and keeps rejected and undecided ones out', () => {
    const initial = runFormalDiscover(
      spec(),
      reader({
        '/repo/payment.ts': DOUBLE_CHARGE,
        '/repo/payment.test.ts': TEST_SOURCE,
      }),
    );
    const candidates = initial.candidates ?? [];
    const done = candidates.find((c) => c.forbidden[0] === 'done');
    const paying = candidates.find((c) => c.forbidden[0] === 'paying');
    expect(done).toBeDefined();
    expect(paying).toBeDefined();

    const decisions = JSON.stringify({
      decisions: { [done!.id]: 'accepted', [paying!.id]: 'rejected' },
    });
    const result = runFormalDiscover(
      spec(),
      reader({
        '/repo/payment.ts': DOUBLE_CHARGE,
        '/repo/payment.test.ts': TEST_SOURCE,
        'decisions.json': decisions,
      }),
      { decisions: 'decisions.json' },
    );
    expect(result.ok).toBe(true);
    expect(result.exitCode).toBe(2);
    expect(result.verdictKind).toBe('confirmed-finding');
    expect(result.accepted).toEqual([done!.id]);
    expect(result.rejected).toEqual([paying!.id]);
    expect(result.undecided).toHaveLength(1);
    expect(result.candidates).toEqual(candidates);
    const violations =
      result.verdict?.kind === 'confirmed-finding' ? result.verdict.violations : [];
    expect(violations[0]?.counterexample.at(-1)).toBe('done');
  });

  it('accepts a flat decision table and carries the declared invariants alongside discovery', () => {
    const initial = runFormalDiscover(
      spec(),
      reader({
        '/repo/payment.ts': DOUBLE_CHARGE,
        '/repo/payment.test.ts': TEST_SOURCE,
      }),
    );
    const done = (initial.candidates ?? []).find((c) => c.forbidden[0] === 'done')!;
    const decisions = JSON.stringify({ [done.id]: 'accepted' });
    const result = runFormalDiscover(
      spec({
        invariants: [{ id: 'Declared', forbidden: ['idle'] }],
        invariantSentences: { Declared: 'never idle again' },
      }),
      reader({
        '/repo/payment.ts': DOUBLE_CHARGE,
        '/repo/payment.test.ts': TEST_SOURCE,
        'decisions.json': decisions,
      }),
      { decisions: 'decisions.json' },
    );
    expect(result.ok).toBe(true);
    const ids =
      result.verdict?.kind === 'confirmed-finding'
        ? result.verdict.violations.map((item) => item.invariantId)
        : [];
    expect(ids).toContain('Declared');
    expect(ids).toContain(`Inv-${done.id.slice(0, 12)}`);
  });

  it('fails with an actionable error for a missing testPath or unreadable files', () => {
    const noTestPath = runFormalDiscover(spec({ testPath: undefined }), reader({}));
    expect(noTestPath.ok).toBe(false);
    expect(noTestPath.exitCode).toBe(1);
    expect(noTestPath.error).toContain('testPath');
    expect(runFormalDiscover(spec({ testPath: '' }), reader({})).error).toContain('testPath');

    const noSource = runFormalDiscover(spec(), reader({ '/repo/payment.test.ts': TEST_SOURCE }));
    expect(noSource.ok).toBe(false);
    expect(noSource.error).toContain('cannot read source');

    const noTest = runFormalDiscover(spec(), reader({ '/repo/payment.ts': DOUBLE_CHARGE }));
    expect(noTest.ok).toBe(false);
    expect(noTest.error).toContain('cannot read test');
  });

  it('refuses malformed decisions, non-string decisions, unknown ids and bad vocabulary', () => {
    const base = {
      '/repo/payment.ts': DOUBLE_CHARGE,
      '/repo/payment.test.ts': TEST_SOURCE,
    };
    const initial = runFormalDiscover(spec(), reader(base));
    const done = (initial.candidates ?? [])[0]!;
    const caseOf = (decisions: string) =>
      runFormalDiscover(spec(), reader({ ...base, 'd.json': decisions }), {
        decisions: 'd.json',
      });

    const array = caseOf('[]');
    expect(array.ok).toBe(false);
    expect(array.error).toContain('decisions file must be a JSON object');
    expect(caseOf('"text"').error).toContain('decisions file must be a JSON object');
    expect(caseOf(JSON.stringify({ [done.id]: 1 })).error).toContain(
      "must be 'accepted' or 'rejected'",
    );
    expect(caseOf(JSON.stringify({ missing: 'accepted' })).error).toContain('unknown candidate');
    expect(caseOf(JSON.stringify({ [done.id]: 'maybe' })).error).toContain(
      "must be 'accepted', 'rejected' or 'undecided'",
    );
    expect(
      caseOf(JSON.stringify({ schema: 'other/1', decisions: { [done.id]: 'accepted' } })).error,
    ).toContain('unsupported decisions schema "other/1"');
    const undecided = caseOf(
      JSON.stringify({ schema: FORMAL_DECISIONS_SCHEMA, decisions: { [done.id]: 'undecided' } }),
    );
    expect(undecided.ok).toBe(true);
    expect(undecided.exitCode).toBe(0);
    expect(undecided.verdictKind).toBeUndefined();
    expect(undecided.undecided).toHaveLength(3);
  });

  it('fails when the verifier refuses the spec once accepted rules are added', () => {
    const initial = runFormalDiscover(
      spec(),
      reader({
        '/repo/payment.ts': DOUBLE_CHARGE,
        '/repo/payment.test.ts': TEST_SOURCE,
      }),
    );
    const done = (initial.candidates ?? [])[0]!;
    const result = runFormalDiscover(
      spec({ schema: 'something-else/1' }),
      reader({
        '/repo/payment.ts': DOUBLE_CHARGE,
        '/repo/payment.test.ts': TEST_SOURCE,
        'd.json': JSON.stringify({ [done.id]: 'accepted' }),
      }),
      { decisions: 'd.json' },
    );
    expect(result.ok).toBe(false);
    expect(result.exitCode).toBe(1);
    expect(result.error).toContain('unsupported spec schema');
  });

  it('formats json and text for ok, no-verdict and error results', () => {
    const initial = runFormalDiscover(
      spec(),
      reader({
        '/repo/payment.ts': DOUBLE_CHARGE,
        '/repo/payment.test.ts': TEST_SOURCE,
      }),
    );
    const done = (initial.candidates ?? [])[0]!;
    const rejected = (initial.candidates ?? [])[1]!;
    const decided = runFormalDiscover(
      spec(),
      reader({
        '/repo/payment.ts': DOUBLE_CHARGE,
        '/repo/payment.test.ts': TEST_SOURCE,
        'd.json': JSON.stringify({ [done.id]: 'accepted', [rejected.id]: 'rejected' }),
      }),
      { decisions: 'd.json' },
    );
    const json = parseJson<{
      schema: string;
      ok: boolean;
      exitCode: number;
      verdictKind: string;
      accepted: string[];
      rejected: string[];
      candidates: unknown[];
    }>(formatFormalDiscoverResult(decided, 'json'));
    expect(json).toMatchObject({
      schema: FORMAL_DISCOVER_SCHEMA,
      ok: true,
      exitCode: 2,
      verdictKind: 'confirmed-finding',
      accepted: [done.id],
      rejected: [rejected.id],
    });
    expect(json.candidates).toHaveLength(3);

    const text = formatFormalDiscoverResult(decided, 'text');
    expect(text).toContain('DISCOVER: 3 candidates, accepted 1, rejected 1, undecided 1');
    expect(text).toContain(`[accepted] ${done.anchor}`);
    expect(text).toContain(`[rejected] ${rejected.anchor}`);
    expect(text).toContain('[undecided]');
    expect(text).toContain('VERDICT: confirmed-finding');

    const listing = formatFormalDiscoverResult(initial, 'text');
    expect(listing).toContain('VERDICT: none (no declared or accepted invariants)');
    expect(
      parseJson<Record<string, unknown>>(formatFormalDiscoverResult(initial, 'json')),
    ).toMatchObject({
      schema: FORMAL_DISCOVER_SCHEMA,
      ok: true,
      exitCode: 0,
    });

    const failed = { ok: false, exitCode: 1, error: 'boom' };
    expect(formatFormalDiscoverResult(failed, 'text')).toBe('ERROR: boom');
    expect(parseJson<Record<string, unknown>>(formatFormalDiscoverResult(failed, 'json'))).toEqual({
      schema: FORMAL_DISCOVER_SCHEMA,
      ok: false,
      exitCode: 1,
      error: 'boom',
    });
  });
});

describe('R-302 executeFormalDiscover — IO seams and the command surface', () => {
  const SPEC = JSON.stringify(spec());

  it('prints text to stdout, writes json to a file and exits with the verdict code', () => {
    const files: Record<string, string> = {
      'spec.json': SPEC,
      '/repo/payment.ts': DOUBLE_CHARGE,
      '/repo/payment.test.ts': TEST_SOURCE,
    };
    const listing = io(files);
    executeFormalDiscover('spec.json', {}, listing);
    expect(listing.out.exitCode).toBe(0);
    expect(listing.out.stdout).toContain('DISCOVER: 3 candidates');

    const written = io(files);
    executeFormalDiscover('spec.json', { format: 'json', output: 'out.json' }, written);
    expect(written.out.exitCode).toBe(0);
    expect(JSON.parse(files['out.json'] ?? '')).toMatchObject({
      schema: FORMAL_DISCOVER_SCHEMA,
      ok: true,
    });
  });

  it('reports a missing spec, a bad format and a missing decisions file with exit 1', () => {
    const missing = io({});
    executeFormalDiscover('absent.json', {}, missing);
    expect(missing.out.exitCode).toBe(1);
    expect(missing.out.stderr).toContain('spec file not found');

    const badFormat = io({ 'spec.json': SPEC });
    executeFormalDiscover('spec.json', { format: 'yaml' }, badFormat);
    expect(badFormat.out.exitCode).toBe(1);
    expect(badFormat.out.stderr).toContain("unsupported format 'yaml'");

    const badDecisions = io({
      'spec.json': SPEC,
      '/repo/payment.ts': DOUBLE_CHARGE,
      '/repo/payment.test.ts': TEST_SOURCE,
    });
    executeFormalDiscover('spec.json', { decisions: 'missing.json' }, badDecisions);
    expect(badDecisions.out.exitCode).toBe(1);
    expect(badDecisions.out.stdout).toContain('ERROR: decisions:');
  });

  it('exposes discover with its options on the formal command group', () => {
    const files: Record<string, string> = {
      'spec.json': SPEC,
      '/repo/payment.ts': DOUBLE_CHARGE,
      '/repo/payment.test.ts': TEST_SOURCE,
    };
    const commandIo = io(files);
    const command = createFormalDiscoverCommand(commandIo);
    expect(command.name()).toBe('discover');
    const flags = command.options.map((option) => option.long);
    expect(flags).toEqual(expect.arrayContaining(['--decisions', '--format', '--output']));
    command.parse(['node', 'discover', 'spec.json', '--format', 'json']);
    expect(commandIo.out.exitCode).toBe(0);
    expect(JSON.parse(commandIo.out.stdout)).toMatchObject({ schema: FORMAL_DISCOVER_SCHEMA });
  });
});

describe('R-303 review templates — emit, feed back and keep undecided unaccepted', () => {
  const baseFiles = () => ({
    '/repo/payment.ts': DOUBLE_CHARGE,
    '/repo/payment.test.ts': TEST_SOURCE,
  });

  it('formats a template whose entries follow accepted, rejected and undecided status', () => {
    const initial = runFormalDiscover(spec(), reader(baseFiles()));
    const undecidedTemplate = parseJson<{
      schema: string;
      decisions: Record<string, string>;
      candidates: { id: string }[];
    }>(formatDecisionTemplate(initial));
    expect(undecidedTemplate.schema).toBe(FORMAL_DECISIONS_SCHEMA);
    expect(undecidedTemplate.candidates).toHaveLength(3);
    expect(Object.keys(undecidedTemplate.decisions)).toHaveLength(3);
    expect(Object.values(undecidedTemplate.decisions)).toEqual([
      'undecided',
      'undecided',
      'undecided',
    ]);

    const candidates = initial.candidates ?? [];
    const decided = runFormalDiscover(
      spec(),
      reader({
        ...baseFiles(),
        'd.json': JSON.stringify({
          decisions: { [candidates[0]!.id]: 'accepted', [candidates[1]!.id]: 'rejected' },
        }),
      }),
      { decisions: 'd.json' },
    );
    const template = parseJson<{ decisions: Record<string, string> }>(
      formatDecisionTemplate(decided),
    );
    expect(template.decisions).toEqual({
      [candidates[0]!.id]: 'accepted',
      [candidates[1]!.id]: 'rejected',
      [candidates[2]!.id]: 'undecided',
    });
  });

  it('writes a template from the CLI, feeds it back with no acceptance and detects acceptance', () => {
    const files: Record<string, string> = {
      'spec.json': JSON.stringify(spec()),
      ...baseFiles(),
    };
    const emitted = io(files);
    executeFormalDiscover('spec.json', { emitTemplate: 'template.json' }, emitted);
    expect(emitted.out.exitCode).toBe(0);
    expect(emitted.out.stdout).toContain('DISCOVER: 3 candidates');
    const template = parseJson<{
      schema: string;
      decisions: Record<string, string>;
    }>(files['template.json'] ?? '');
    expect(template.schema).toBe(FORMAL_DECISIONS_SCHEMA);
    expect(Object.values(template.decisions)).toEqual(['undecided', 'undecided', 'undecided']);

    const echoed = io(files);
    executeFormalDiscover('spec.json', { decisions: 'template.json', format: 'json' }, echoed);
    expect(echoed.out.exitCode).toBe(0);
    expect(JSON.parse(echoed.out.stdout)).toMatchObject({
      ok: true,
      exitCode: 0,
      accepted: [],
    });

    const acceptedId = Object.keys(template.decisions)[0]!;
    writeDecisionFile(files, 'template.json', {
      ...template,
      decisions: { ...template.decisions, [acceptedId]: 'accepted' },
    });
    const accepted = io(files);
    executeFormalDiscover('spec.json', { decisions: 'template.json', format: 'json' }, accepted);
    expect(accepted.out.exitCode).toBe(2);
    expect(JSON.parse(accepted.out.stdout)).toMatchObject({
      ok: true,
      exitCode: 2,
      verdictKind: 'confirmed-finding',
      accepted: [acceptedId],
    });
  });

  it('does not write a template when discovery fails', () => {
    const files: Record<string, string> = { 'spec.json': JSON.stringify(spec()) };
    const failed = io(files);
    executeFormalDiscover('spec.json', { emitTemplate: 'template.json' }, failed);
    expect(failed.out.exitCode).toBe(1);
    expect(failed.out.stdout).toContain('ERROR: cannot read source');
    expect(files['template.json']).toBeUndefined();
  });

  it('exposes --emit-template on the discover command', () => {
    const files: Record<string, string> = {
      'spec.json': JSON.stringify(spec()),
      ...baseFiles(),
    };
    const commandIo = io(files);
    const command = createFormalDiscoverCommand(commandIo);
    expect(command.options.map((option) => option.long)).toEqual(
      expect.arrayContaining(['--decisions', '--emit-template', '--format', '--output']),
    );
    command.parse(['node', 'discover', 'spec.json', '--emit-template', 'template.json']);
    expect(commandIo.out.exitCode).toBe(0);
    expect(files['template.json']).toContain(FORMAL_DECISIONS_SCHEMA);
  });
});

function writeDecisionFile(files: Record<string, string>, path: string, template: unknown): void {
  files[path] = JSON.stringify(template);
}
