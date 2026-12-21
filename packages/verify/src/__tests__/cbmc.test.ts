import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { extractFsm, type ExtractedFsm, type FsmIr } from '@code-analyzer/intelligence';
import { afterEach, describe, expect, it } from 'vitest';

import {
  CBMC_BACKEND_PROTOCOL,
  CBMC_DEFAULT_MAX_STATES,
  CBMC_DEFAULT_TIMEOUT_MS,
  cbmcFsmDigest,
  createCbmcFsmAdapter,
  extractFsmForLanguage,
  interpretCbmcRun,
  makeObligation,
  translateFsmToC,
  type CbmcProcessRun,
  type VerificationContext,
} from '../index.js';

const BAD_SOURCE = readFileSync(
  join(__dirname, '../../../../benchmarks/formal-fixtures/payment-double-charge.ts'),
  'utf8',
);

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const input = {
  name: 'payment-flow',
  file: 'payment-double-charge.ts',
  source: BAD_SOURCE,
  initial: 'idle',
  invariants: [{ id: 'NoDoubleCharge', forbidden: ['done'] }],
};

const extracted: ExtractedFsm = extractFsm(input);

const obligation = makeObligation({
  subject: {
    lang: 'typescript',
    file: 'payment-double-charge.ts',
    symbol: 'Payment',
    hostRegistered: true,
  },
  fragment: 'cbmc-switch-state',
  property: { kind: 'invariant', spec: 'NoDoubleCharge' },
  sourceRef: { file: 'payment-double-charge.ts', line: 11, hash: 'x' },
  semantics: { gaps: ['cbmc-switch-state fragment only'] },
});

function context(overrides: Partial<VerificationContext> = {}): VerificationContext {
  return {
    source: BAD_SOURCE,
    initial: 'idle',
    invariants: [{ id: 'NoDoubleCharge', forbidden: ['done'] }],
    ...overrides,
  };
}

function run(overrides: Partial<CbmcProcessRun> = {}): CbmcProcessRun {
  return { status: 0, stdout: 'VERIFICATION SUCCESSFUL\n', stderr: '', ...overrides };
}

const FAILURE_OUTPUT = [
  '[main.assertion.1] line 6 code-analyzer-invariant:NoDoubleCharge: FAILURE',
  'VERIFICATION FAILED',
  'Trace for main.assertion.1:',
  'State 12 file harness.c function main line 4 thread 0',
  '  state=1u (00000000 00000000 00000000 00000001)',
  'State 20 file harness.c function main line 9 thread 0',
  '  state=2u (00000000 00000000 00000000 00000010)',
  'State 30 file harness.c function main line 10 thread 0',
  '  state=0u (00000000 00000000 00000000 00000000)',
  'Violated property:',
  '  code-analyzer-invariant:NoDoubleCharge',
].join('\n');

function executable(name: string, body: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'ca-cbmc-bin-'));
  dirs.push(dir);
  const path = join(dir, name);
  writeFileSync(path, `#!/usr/bin/env node\n${body}\n`, 'utf8');
  chmodSync(path, 0o755);
  return path;
}

describe('cbmc fsm adapter — deterministic harness and grounded interpretation', () => {
  it('translates an extracted machine into one deterministic C harness', () => {
    const first = translateFsmToC(extracted.ir);
    const second = translateFsmToC(extracted.ir);
    expect(first).toEqual(second);
    expect(first.states).toEqual(['done', 'idle', 'paying']);
    expect(first.initialState).toBe('idle');
    expect(first.steps).toBe(3);
    expect(first.unwindBound).toBe(5);
    expect(first.source).toContain('extern unsigned int nondet_uint(void);');
    expect(first.source).toContain('unsigned int state = 1u;');
    expect(first.source).toContain('for (unsigned int step = 0; step < 3u; step++)');
    expect(first.source).toContain('if (choice == 0u)');
    expect(first.source).toContain(
      '__CPROVER_assert(state != 0u, "code-analyzer-invariant:NoDoubleCharge");',
    );
    expect(first.source).not.toContain('choice == 9u');
  });

  it('filters forbidden labels absent from the machine and handles a machine with no transitions', () => {
    const noTransitions: FsmIr = {
      name: 'empty',
      initial: 'idle',
      states: ['idle'],
      transitions: [],
      invariants: [{ id: 'Never', forbidden: ['ghost'] }],
    };
    const harness = translateFsmToC(noTransitions);
    expect(harness.steps).toBe(1);
    expect(harness.source).toContain('(void)choice;');
    expect(harness.source).toContain('__CPROVER_assert(1, "code-analyzer-invariant:Never");');
  });

  it('refuses malformed machines at translation time instead of emitting a false harness', () => {
    expect(() =>
      translateFsmToC({
        name: 'none',
        initial: 'idle',
        states: [],
        transitions: [],
        invariants: [],
      }),
    ).toThrow(/no states/);
    expect(() =>
      translateFsmToC({
        name: 'bad-initial',
        initial: 'ghost',
        states: ['idle'],
        transitions: [],
        invariants: [],
      }),
    ).toThrow(/initial|ghost/);
    expect(() =>
      translateFsmToC({
        name: 'bad-hop',
        initial: 'idle',
        states: ['idle'],
        transitions: [{ from: 'idle', to: 'ghost', label: 'ghost' }],
        invariants: [],
      }),
    ).toThrow(/ghost/);
  });

  it('pins protocol, id, command, version and executable bytes in the digest', () => {
    expect(CBMC_BACKEND_PROTOCOL).toBe('code-analyzer/cbmc-fsm/1');
    const base = cbmcFsmDigest('cbmc-6.11.0', '/usr/bin/cbmc', '6.11.0', 'a'.repeat(64));
    expect(base).toMatch(/^[0-9a-f]{64}$/);
    expect(cbmcFsmDigest('cbmc-6.11.0', '/usr/bin/cbmc', '6.11.0', 'a'.repeat(64))).toBe(base);
    expect(cbmcFsmDigest('cbmc-6.11.0', '/usr/bin/cbmc', '6.12.0', 'a'.repeat(64))).not.toBe(base);
    expect(cbmcFsmDigest('cbmc-6.11.0', '/usr/bin/cbmc')).not.toBe(base);
  });

  it('extracts the eight checked languages and refuses an unsupported one', () => {
    expect(extractFsmForLanguage('typescript', input)?.ir.states).toEqual([
      'done',
      'idle',
      'paying',
    ]);
    for (const lang of ['javascript', 'java', 'python', 'groovy', 'kotlin', 'swift', 'arkts']) {
      const fixture = readFileSync(
        join(
          __dirname,
          `../../../../benchmarks/formal-fixtures/payment-double-charge.${lang === 'typescript' ? 'ts' : lang === 'javascript' ? 'js' : lang === 'java' ? 'java' : lang === 'python' ? 'py' : lang === 'groovy' ? 'groovy' : lang === 'kotlin' ? 'kt' : lang === 'swift' ? 'swift' : 'ets'}`,
        ),
        'utf8',
      );
      const result = extractFsmForLanguage(lang, {
        ...input,
        source: fixture,
        initial: 'idle',
      });
      expect(result?.ir.states.length, lang).toBeGreaterThanOrEqual(1);
    }
    expect(extractFsmForLanguage('rust', input)).toBeUndefined();
  });

  it('maps a real success marker to holds only when the anchors still ground the replay', () => {
    expect(interpretCbmcRun(extracted.ir, extracted, BAD_SOURCE, run(), 'cbmc')).toEqual({
      kind: 'holds',
      evidence: { backend: 'cbmc', states: 3, steps: 3 },
    });
    expect(
      interpretCbmcRun(extracted.ir, extracted, BAD_SOURCE, run({ stdout: '' }), 'cbmc'),
    ).toEqual({ kind: 'refused', reason: 'cbmc exited 0 without VERIFICATION SUCCESSFUL' });
    const drifted = BAD_SOURCE.replace(
      "case 'paying': this.state = 'done'; break;",
      "case 'paying': this.state = 'idle'; break;",
    );
    expect(interpretCbmcRun(extracted.ir, extracted, drifted, run(), 'cbmc')).toMatchObject({
      kind: 'model-false-positive',
    });
  });

  it('maps a real failure to a grounded counterexample and refuses malformed or foreign traces', () => {
    expect(
      interpretCbmcRun(
        extracted.ir,
        extracted,
        BAD_SOURCE,
        run({ status: 10, stdout: 'FAILURE\nVERIFICATION FAILED\n' }),
        'cbmc',
      ),
    ).toEqual({ kind: 'refused', reason: 'cbmc verification failed without a declared invariant' });
    const traceWithoutStates = FAILURE_OUTPUT.split('\n')
      .filter((line) => !/^\s*state=\d+u?/.test(line))
      .join('\n');
    expect(
      interpretCbmcRun(
        extracted.ir,
        extracted,
        BAD_SOURCE,
        run({ status: 10, stdout: traceWithoutStates }),
        'cbmc',
      ),
    ).toEqual({ kind: 'refused', reason: 'cbmc counterexample trace could not be parsed' });
    expect(
      interpretCbmcRun(
        extracted.ir,
        extracted,
        BAD_SOURCE,
        run({
          status: 10,
          stdout: FAILURE_OUTPUT.replace('state=1u', `state=${'9'.repeat(400)}u`),
        }),
        'cbmc',
      ),
    ).toEqual({ kind: 'refused', reason: 'cbmc counterexample trace could not be parsed' });
    expect(
      interpretCbmcRun(
        extracted.ir,
        extracted,
        BAD_SOURCE,
        run({ status: 10, stdout: FAILURE_OUTPUT }),
        'cbmc',
      ),
    ).toEqual({
      kind: 'confirmed-finding',
      evidence: {
        backend: 'cbmc',
        invariantId: 'NoDoubleCharge',
        trace: ['idle', 'paying', 'done'],
      },
    });
    expect(
      interpretCbmcRun(
        extracted.ir,
        extracted,
        BAD_SOURCE,
        run({ status: 10, stdout: 'VERIFICATION FAILED\n' }),
        'cbmc',
      ),
    ).toEqual({ kind: 'refused', reason: 'cbmc verification failed without a declared invariant' });
    expect(
      interpretCbmcRun(
        extracted.ir,
        extracted,
        BAD_SOURCE,
        run({
          status: 10,
          stdout: `${FAILURE_OUTPUT.replace(/Trace for main\.assertion\.1:[\s\S]*Violated property:/, 'Violated property:')}`,
        }),
        'cbmc',
      ),
    ).toEqual({ kind: 'refused', reason: 'cbmc counterexample trace could not be parsed' });
    expect(
      interpretCbmcRun(
        extracted.ir,
        extracted,
        BAD_SOURCE,
        run({
          status: 10,
          stdout: FAILURE_OUTPUT.replace('state=2u', 'state=9u'),
        }),
        'cbmc',
      ),
    ).toEqual({ kind: 'refused', reason: 'cbmc counterexample trace could not be parsed' });
    expect(
      interpretCbmcRun(
        extracted.ir,
        extracted,
        BAD_SOURCE,
        run({
          status: 10,
          stdout: FAILURE_OUTPUT.replace('state=1u', 'state=2u'),
        }),
        'cbmc',
      ),
    ).toEqual({
      kind: 'refused',
      reason: "cbmc counterexample starts at 'paying', not initial 'idle'",
    });
    expect(
      interpretCbmcRun(
        extracted.ir,
        extracted,
        BAD_SOURCE,
        run({
          status: 10,
          stdout: FAILURE_OUTPUT.replace('state=2u', 'state=0u'),
        }),
        'cbmc',
      ),
    ).toEqual({
      kind: 'refused',
      reason: 'cbmc counterexample hop idle->done is not a transition in the extracted machine',
    });
    const wrongForbidden: FsmIr = {
      ...extracted.ir,
      invariants: [{ id: 'NoDoubleCharge', forbidden: ['paying'] }],
    };
    expect(
      interpretCbmcRun(
        wrongForbidden,
        extracted,
        BAD_SOURCE,
        run({ status: 10, stdout: FAILURE_OUTPUT }),
        'cbmc',
      ),
    ).toEqual({
      kind: 'refused',
      reason: "cbmc counterexample ends at 'done', which is not forbidden by NoDoubleCharge",
    });
    const drifted = BAD_SOURCE.replace(
      "case 'paying': this.state = 'done'; break;",
      "case 'paying': this.state = 'idle'; break;",
    );
    expect(
      interpretCbmcRun(
        extracted.ir,
        extracted,
        drifted,
        run({ status: 10, stdout: FAILURE_OUTPUT }),
        'cbmc',
      ),
    ).toMatchObject({ kind: 'model-false-positive' });
  });

  it('maps nonzero, malformed, signal and status-10-without-marker runs to refusal', () => {
    expect(
      interpretCbmcRun(
        extracted.ir,
        extracted,
        BAD_SOURCE,
        run({ status: 7, stdout: '', stderr: '' }),
        'cbmc',
      ),
    ).toEqual({ kind: 'refused', reason: 'cbmc exited 7' });
    expect(
      interpretCbmcRun(
        extracted.ir,
        extracted,
        BAD_SOURCE,
        run({ status: 7, stdout: '', stderr: 'x'.repeat(400) }),
        'cbmc',
      ),
    ).toEqual({ kind: 'refused', reason: `cbmc exited 7: ${'x'.repeat(240)}` });
    expect(
      interpretCbmcRun(
        extracted.ir,
        extracted,
        BAD_SOURCE,
        run({ status: 7, stdout: '', stderr: 'boom\n' }),
        'cbmc',
      ),
    ).toEqual({ kind: 'refused', reason: 'cbmc exited 7: boom' });
    expect(
      interpretCbmcRun(
        extracted.ir,
        extracted,
        BAD_SOURCE,
        run({ status: null, signal: 'SIGKILL', stdout: '' }),
        'cbmc',
      ),
    ).toEqual({ kind: 'refused', reason: 'cbmc exited signal SIGKILL' });
    expect(
      interpretCbmcRun(
        extracted.ir,
        extracted,
        BAD_SOURCE,
        run({ status: 10, stdout: 'partial output' }),
        'cbmc',
      ),
    ).toEqual({ kind: 'refused', reason: 'cbmc exited 10' });
  });

  it('runs a real child process and maps its outcome, timeout and spawn failure', async () => {
    const ok = executable('ok-cbmc.js', "process.stdout.write('VERIFICATION SUCCESSFUL\\n');");
    const okAdapter = createCbmcFsmAdapter({ id: 'fake-ok', command: ok });
    expect(await okAdapter.verify(obligation, context())).toMatchObject({ kind: 'holds' });

    const failed = executable(
      'bad-cbmc.js',
      `process.stdout.write(${JSON.stringify(FAILURE_OUTPUT)}); process.exit(10);`,
    );
    const badAdapter = createCbmcFsmAdapter({ id: 'fake-bad', command: failed });
    expect(await badAdapter.verify(obligation, context())).toMatchObject({
      kind: 'confirmed-finding',
    });

    const refused = executable('refused-cbmc.js', "process.stderr.write('boom'); process.exit(3);");
    const refusedAdapter = createCbmcFsmAdapter({ id: 'fake-refused', command: refused });
    expect(await refusedAdapter.verify(obligation, context())).toEqual({
      kind: 'refused',
      reason: 'cbmc exited 3: boom',
    });

    const silent = executable('silent-cbmc.js', 'process.exit(0);');
    expect(
      await createCbmcFsmAdapter({ id: 'fake-silent', command: silent }).verify(
        obligation,
        context(),
      ),
    ).toEqual({ kind: 'refused', reason: 'cbmc exited 0 without VERIFICATION SUCCESSFUL' });

    const slow = executable('slow-cbmc.js', 'setTimeout(() => {}, 5000);');
    expect(
      await createCbmcFsmAdapter({ id: 'fake-slow', command: slow, timeoutMs: 50 }).verify(
        obligation,
        context(),
      ),
    ).toMatchObject({ kind: 'timeout' });

    expect(
      await createCbmcFsmAdapter({
        id: 'fake-missing',
        command: '/nonexistent/cbmc-binary',
      }).verify(obligation, context()),
    ).toMatchObject({ kind: 'refused' });
  });

  it('refuses missing context, unsupported languages, oversized machines and default options', async () => {
    const adapter = createCbmcFsmAdapter({ id: 'cbmc', command: '/usr/bin/cbmc' });
    expect(CBMC_DEFAULT_TIMEOUT_MS).toBe(30_000);
    expect(CBMC_DEFAULT_MAX_STATES).toBe(512);
    expect(adapter.verify(obligation)).toEqual({
      kind: 'refused',
      reason: 'source context is required for the cbmc-fsm adapter',
    });
    const rust = makeObligation({
      subject: { lang: 'rust', file: 'x.rs', symbol: 'X', hostRegistered: true },
      fragment: 'cbmc-switch-state',
      property: { kind: 'invariant', spec: 'NoDoubleCharge' },
      sourceRef: { file: 'x.rs', line: 1, hash: 'x' },
      semantics: { gaps: ['none'] },
    });
    expect(adapter.verify(rust, context())).toEqual({
      kind: 'refused',
      reason: "no cbmc-fsm extraction class for 'rust'",
    });
    const tiny = createCbmcFsmAdapter({
      id: 'tiny',
      command: '/usr/bin/cbmc',
      maxStates: 2,
      executableSha: 'a'.repeat(64),
    });
    expect(tiny.verify(obligation, context())).toEqual({
      kind: 'refused',
      reason: 'extracted machine has 3 states, above maxStates 2',
    });
    expect(tiny.digest).toBe(cbmcFsmDigest('tiny', '/usr/bin/cbmc', undefined, 'a'.repeat(64)));
  });
});
