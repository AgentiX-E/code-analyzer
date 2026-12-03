// @code-analyzer/cli — R-204 red-first tests for `formal verify`, the CLI surface over the R-203
// delivery bundle. A finding that lives only in a library call is a finding nobody runs; this command
// is the minicheck-style `check spec.json` surface that turns one gated verdict into a terminal verdict
// (REFUTED/PROVED), a shortest trace, and a text/json/sarif artefact with a CI-friendly exit code.
//
// The anti-fabrication invariant is inherited from the bundle and must survive the surface: a verdict
// the gate refused (holds / drift / budget) is PROVED with exit 0 and zero SARIF results in every format.

import { unlinkSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  FORMAL_EXIT_CONFIRMED,
  FORMAL_EXIT_ERROR,
  FORMAL_EXIT_OK,
  createFormalCommand,
  executeFormalVerify,
  formatFormalResult,
  parseFormalSpec,
  processIo,
  runFormalVerify,
  type FormalCommandIo,
  type FormalSpec,
} from '../commands/formal.js';

/** Minimal SARIF shape for typed JSON.parse assertions in tests. */
interface SarifResultLike {
  readonly ruleId?: string;
  readonly level?: string;
  readonly message?: { readonly text?: string };
  readonly partialFingerprints?: Readonly<Record<string, string>>;
  readonly physicalLocation?: unknown;
}
interface SarifLike {
  readonly version: string;
  readonly $schema?: string;
  readonly runs: readonly {
    readonly tool: {
      readonly driver: {
        readonly name?: string;
        readonly rules?: readonly unknown[];
        readonly informationUri?: string;
      };
    };
    readonly results: readonly SarifResultLike[];
  }[];
}
interface ResultJsonLike {
  readonly schema: string;
  readonly ok: boolean;
  readonly hasDefect: boolean;
  readonly exitCode: number;
  readonly error?: string;
  readonly delivery: {
    readonly verdict: { readonly kind: string };
    readonly hasDefect: boolean;
    readonly sarif: SarifLike;
  };
}
/** Typed JSON.parse — `JSON.parse` returns `any`, which the lint gate refuses to let propagate. */
function parseJson<T>(text: string): T {
  return JSON.parse(text) as T;
}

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
const DRIFTED_SOURCE = DOUBLE_CHARGE_SOURCE.replace(
  "case 'paying': this.state = 'done'; break;",
  "case 'paying': this.state = 'idle'; break;",
);

/** A clean terminal reducer: no forbidden state is reachable. */
const CLEAN_SOURCE = DOUBLE_CHARGE_SOURCE.replace(
  "      case 'done': this.state = 'paying'; break;\n",
  '',
);

function spec(overrides: Partial<FormalSpec> = {}): FormalSpec {
  return {
    schema: 'code-analyzer/formal-spec/1',
    machine: 'payment-flow',
    file: 'payment-double-charge.ts',
    sourcePath: '/repo/payment-double-charge.ts',
    initial: 'idle',
    invariants: [{ id: 'NoDoubleCharge', forbidden: ['done'] }],
    invariantSentences: { NoDoubleCharge: 'a second charge must never happen' },
    toolName: 'code-analyzer',
    toolVersion: '1.0.0',
    ...overrides,
  };
}

/** A deterministic in-memory reader: path -> source bytes. No filesystem, no mock framework. */
function reader(map: Record<string, string>): (path: string) => string {
  return (path) => {
    const value = map[path];
    if (value === undefined) throw new Error(`ENOENT: ${path}`);
    return value;
  };
}

describe('R-204 runFormalVerify — one spec, one gated delivery', () => {
  it('refutes a grounded violation: confirmed verdict, exit 2, shortest trace and source anchor', () => {
    const result = runFormalVerify(
      spec(),
      reader({ '/repo/payment-double-charge.ts': DOUBLE_CHARGE_SOURCE }),
    );
    expect(result.ok).toBe(true);
    expect(result.delivery!.verdict.kind).toBe('confirmed-finding');
    expect(result.hasDefect).toBe(true);
    expect(result.exitCode).toBe(FORMAL_EXIT_CONFIRMED);
    expect(result.delivery!.sarif.runs[0]!.results).toHaveLength(1);
  });

  it('proves a clean machine: holds verdict, exit 0, zero SARIF results', () => {
    const result = runFormalVerify(
      spec({
        sourcePath: '/repo/clean.ts',
        file: 'clean.ts',
        invariants: [{ id: 'NoDoubleCharge', forbidden: ['ghost'] }],
      }),
      reader({ '/repo/clean.ts': CLEAN_SOURCE }),
    );
    expect(result.ok).toBe(true);
    expect(result.delivery!.verdict.kind).toBe('holds');
    expect(result.hasDefect).toBe(false);
    expect(result.exitCode).toBe(FORMAL_EXIT_OK);
    expect(result.delivery!.sarif.runs[0]!.results).toHaveLength(0);
  });

  it('downgrades a drifted replay to no defect — the finding is NOT rendered', () => {
    const result = runFormalVerify(
      spec({ replaySourcePath: '/repo/replay.ts' }),
      reader({
        '/repo/payment-double-charge.ts': DOUBLE_CHARGE_SOURCE,
        '/repo/replay.ts': DRIFTED_SOURCE,
      }),
    );
    expect(result.ok).toBe(true);
    expect(result.hasDefect).toBe(false);
    expect(result.exitCode).toBe(FORMAL_EXIT_OK);
    expect(result.delivery!.sarif.runs[0]!.results).toHaveLength(0);
  });

  it('degrades to budget-exceeded with exit 0, never trusting an unbounded search', () => {
    const result = runFormalVerify(
      spec({ cap: 0 }),
      reader({ '/repo/payment-double-charge.ts': DOUBLE_CHARGE_SOURCE }),
    );
    expect(result.ok).toBe(true);
    expect(result.delivery!.verdict.kind).toBe('budget-exceeded');
    expect(result.hasDefect).toBe(false);
    expect(result.exitCode).toBe(FORMAL_EXIT_OK);
  });

  it('refuses a missing source with an actionable error, not a fabricated empty verdict', () => {
    const result = runFormalVerify(spec(), reader({}));
    expect(result.ok).toBe(false);
    expect(result.error).toContain('/repo/payment-double-charge.ts');
  });

  it('refuses a malformed spec (no invariants) before calling the gate', () => {
    const result = runFormalVerify(
      spec({ invariants: [] }),
      reader({ '/repo/payment-double-charge.ts': DOUBLE_CHARGE_SOURCE }),
    );
    expect(result.ok).toBe(false);
    expect(result.error).toContain('invariants');
  });

  it('validates the spec schema and refuses a foreign version', () => {
    const result = runFormalVerify(
      spec({ schema: 'foreign/spec/9' }),
      reader({ '/repo/payment-double-charge.ts': DOUBLE_CHARGE_SOURCE }),
    );
    expect(result.ok).toBe(false);
    expect(result.error).toContain('schema');
  });
});

describe('R-204 formatFormalResult — text / json / sarif, one verdict', () => {
  const grounded = runFormalVerify(
    spec(),
    reader({ '/repo/payment-double-charge.ts': DOUBLE_CHARGE_SOURCE }),
  );
  const clean = runFormalVerify(
    spec({
      sourcePath: '/repo/clean.ts',
      file: 'clean.ts',
      // `done` is still reachable in CLEAN_SOURCE (idle→paying→done); forbid a truly unreachable
      // state so the machine genuinely holds, as in R-203's clean-terminal fixture.
      invariants: [{ id: 'NoDoubleCharge', forbidden: ['ghost'] }],
    }),
    reader({ '/repo/clean.ts': CLEAN_SOURCE }),
  );

  it('formats REFUTED text with the rule, the shortest trace and a real [file:line] anchor', () => {
    const text = formatFormalResult(grounded, 'text');
    expect(text).toContain('REFUTED');
    expect(text).toContain('NoDoubleCharge');
    expect(text).toContain('a second charge must never happen');
    expect(text).toContain('idle');
    expect(text).toContain('paying');
    expect(text).toContain('done');
    expect(text).toContain('payment-double-charge.ts:');
    expect(text).not.toContain('INVARIANT');
    expect(text).not.toContain('TLCGet');
  });

  it('formats PROVED text with no finding jargon for a held machine', () => {
    const text = formatFormalResult(clean, 'text');
    expect(text).toContain('PROVED');
    expect(text).not.toContain('REFUTED');
    expect(text).not.toContain('No grounded defect'); // PROVED is the whole sentence
  });

  it('formats json as the complete self-consistent delivery plus exit code', () => {
    const json = formatFormalResult(grounded, 'json');
    const parsed = parseJson<ResultJsonLike>(json);
    expect(parsed.schema).toBe('code-analyzer/formal-result/1');
    expect(parsed.hasDefect).toBe(true);
    expect(parsed.exitCode).toBe(FORMAL_EXIT_CONFIRMED);
    expect(parsed.delivery.verdict.kind).toBe('confirmed-finding');
    expect(parsed.delivery.sarif.version).toBe('2.1.0');
  });

  it('formats sarif as SARIF 2.1.0 with one result for a refuted machine', () => {
    const sarif = formatFormalResult(grounded, 'sarif');
    const parsed = parseJson<SarifLike>(sarif);
    expect(parsed.version).toBe('2.1.0');
    expect(parsed.runs[0]!.results).toHaveLength(1);
    expect(parsed.runs[0]!.results[0]!.partialFingerprints!['fsmTrace/v1']).toBe('da5c4345');
  });

  it('formats sarif with zero results for a proved machine', () => {
    const sarif = formatFormalResult(clean, 'sarif');
    const parsed = parseJson<SarifLike>(sarif);
    expect(parsed.runs[0]!.results).toHaveLength(0);
  });

  it('formats a failed run as a readable error in every format', () => {
    const failed = runFormalVerify(spec(), reader({}));
    for (const format of ['text', 'json', 'sarif'] as const) {
      expect(formatFormalResult(failed, format)).toContain('/repo/payment-double-charge.ts');
    }
  });
});

// --- R-204 command action surface: every IO branch reachable without a process spawn. ---

function captureIo(files: Record<string, string>): FormalCommandIo & {
  readonly files: Record<string, string>;
  readonly out: string;
  readonly err: string;
  readonly code: number | undefined;
} {
  const state = { out: '', err: '', code: undefined as number | undefined };
  const io: FormalCommandIo & { files: Record<string, string> } = {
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
      state.out += text;
    },
    stderr: (text) => {
      state.err += text;
    },
    exit: (code) => {
      state.code = code;
    },
  };
  return Object.defineProperties(io, {
    out: { get: () => state.out, enumerable: true },
    err: { get: () => state.err, enumerable: true },
    code: { get: () => state.code, enumerable: true },
  }) as FormalCommandIo & {
    files: Record<string, string>;
    readonly out: string;
    readonly err: string;
    readonly code: number | undefined;
  };
}

describe('R-204 executeFormalVerify — the command action with captured IO', () => {
  const specBytes = JSON.stringify(spec());
  const source = DOUBLE_CHARGE_SOURCE;

  it('runs a spec from a file to stdout with text format and exit 2', () => {
    const io = captureIo({ '/spec.json': specBytes, '/repo/payment-double-charge.ts': source });
    executeFormalVerify('/spec.json', {}, io);
    expect(io.code).toBe(FORMAL_EXIT_CONFIRMED);
    expect(io.out).toContain('REFUTED');
  });

  it('writes json to --output rather than stdout', () => {
    const io = captureIo({ '/spec.json': specBytes, '/repo/payment-double-charge.ts': source });
    executeFormalVerify('/spec.json', { format: 'json', output: '/out.json' }, io);
    expect(io.out).toBe('');
    expect(parseJson<{ schema: string }>(io.files['/out.json']!).schema).toBe(
      'code-analyzer/formal-result/1',
    );
  });

  it('emits sarif to stdout', () => {
    const io = captureIo({ '/spec.json': specBytes, '/repo/payment-double-charge.ts': source });
    executeFormalVerify('/spec.json', { format: 'sarif' }, io);
    expect(parseJson<SarifLike>(io.out.trim()).version).toBe('2.1.0');
  });

  it('refuses a missing spec file', () => {
    const io = captureIo({});
    executeFormalVerify('/missing.json', {}, io);
    expect(io.code).toBe(FORMAL_EXIT_ERROR);
    expect(io.err).toContain('spec file not found');
  });

  it('refuses a malformed spec file', () => {
    const io = captureIo({ '/bad.json': '{ not json' });
    executeFormalVerify('/bad.json', {}, io);
    expect(io.code).toBe(FORMAL_EXIT_ERROR);
  });

  it('refuses an unsupported format', () => {
    const io = captureIo({ '/spec.json': specBytes });
    executeFormalVerify('/spec.json', { format: 'xml' }, io);
    expect(io.code).toBe(FORMAL_EXIT_ERROR);
    expect(io.err).toContain('unsupported format');
  });

  it('parseFormalSpec rejects JSON arrays and scalars', () => {
    expect(() => parseFormalSpec('[]')).toThrow('JSON object');
    expect(() => parseFormalSpec('42')).toThrow('JSON object');
  });
});

describe('R-204 command group and process IO wiring', () => {
  it('createFormalCommand dispatches verify through the injected IO', () => {
    const files = {
      '/spec.json': JSON.stringify(spec()),
      '/repo/payment-double-charge.ts': DOUBLE_CHARGE_SOURCE,
    };
    const io = captureIo(files);
    const cmd = createFormalCommand(io);
    cmd.parseAsync(['node', 'formal', 'verify', '/spec.json', '--format', 'text']).catch(() => {});
    // commander's action runs synchronously inside parseAsync before the first await.
    expect(io.code).toBe(FORMAL_EXIT_CONFIRMED);
    expect(io.out).toContain('REFUTED');
  });

  it('processIo exposes real filesystem and process seams, with overridable exit', () => {
    let exited: number | undefined;
    const io = processIo({
      exit: (code) => {
        exited = code;
      },
    });
    expect(io.exists('/definitely/not/here')).toBe(false);
    io.exit(0);
    expect(exited).toBe(0);
    // stdout/stderr/writeFile seams are real and callable without a process exit.
    expect(typeof io.stdout).toBe('function');
    expect(typeof io.stderr).toBe('function');
    expect(typeof io.readFile).toBe('function');
    expect(typeof io.writeFile).toBe('function');
  });
});

describe('R-204 boundary guards and real IO seams', () => {
  it('refuses a spec missing a required identity field', () => {
    const result = runFormalVerify(spec({ machine: '' }), () => DOUBLE_CHARGE_SOURCE);
    expect(result.ok).toBe(false);
    expect(result.error).toContain('sourcePath');
  });

  it('parseFormalSpec refuses an object with no schema', () => {
    expect(() => parseFormalSpec('{}')).toThrow("missing the 'schema' field");
  });

  it('processIo default seams really read and write files and stream text', () => {
    const io = processIo();
    const path = '/tmp/formal-process-io-seam-test.json';
    io.writeFile(path, '{"ok":true}');
    expect(io.readFile(path)).toBe('{"ok":true}');
    expect(io.exists(path)).toBe(true);
    io.stdout('');
    io.stderr('');
    unlinkSync(path);
  });
});

describe('R-204 remaining optional branches', () => {
  it('reports a non-Error throw from the reader as a readable failure', () => {
    const result = runFormalVerify(spec(), () => {
      // eslint-disable-next-line @typescript-eslint/only-throw-error -- deliberately a non-Error, to cover the String(error) branch
      throw 'disk on fire';
    });
    expect(result.ok).toBe(false);
    expect(result.error).toContain('disk on fire');
    const io = captureIo({ '/spec.json': JSON.stringify(spec()) });
    const executeWithThrow = () => {
      const throwingIo: FormalCommandIo = {
        ...io,
        readFile: () => {
          // eslint-disable-next-line @typescript-eslint/only-throw-error -- deliberately a non-Error
          throw 'boom';
        },
      };
      executeFormalVerify('/spec.json', {}, throwingIo);
    };
    executeWithThrow();
    expect(io.err).toContain('boom');
  });

  it('stamps informationUri into the SARIF driver when the spec declares one', () => {
    const result = runFormalVerify(
      spec({ informationUri: 'https://example.com/formal' }),
      () => DOUBLE_CHARGE_SOURCE,
    );
    expect(result.ok).toBe(true);
    expect(result.delivery?.sarif.runs[0]?.tool?.driver.informationUri).toBe(
      'https://example.com/formal',
    );
  });

  it('omits the sentence clause when a rule has no declared reader sentence', () => {
    const result = runFormalVerify(spec({ invariantSentences: {} }), () => DOUBLE_CHARGE_SOURCE);
    const text = formatFormalResult(result, 'text');
    expect(text).toContain('[REFUTED] NoDoubleCharge\n');
    expect(text).not.toContain(' — ');
  });
});

/** R-206: the spec's `language` field selects the Java extraction class end to end. */
describe('R-206 runFormalVerify — the second extraction class', () => {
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

  it('verifies a Java enum switch through the same gated delivery', () => {
    const result = runFormalVerify(
      spec({
        language: 'java',
        file: 'Flow.java',
        sourcePath: '/repo/Flow.java',
        initial: 'IDLE',
        invariants: [{ id: 'NoDoubleCharge', forbidden: ['DONE'] }],
      }),
      reader({ '/repo/Flow.java': java }),
    );
    expect(result.ok).toBe(true);
    expect(result.delivery!.verdict.kind).toBe('confirmed-finding');
    expect(result.exitCode).toBe(FORMAL_EXIT_CONFIRMED);
    expect(formatFormalResult(result, 'text')).toContain('IDLE → PAYING → DONE');
  });
});

/** R-207: the spec's `language` field selects the Python extraction class end to end. */
describe('R-207 runFormalVerify — the third extraction class', () => {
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

  it('verifies a Python match/case reducer through the same gated delivery', () => {
    const result = runFormalVerify(
      spec({
        language: 'python',
        file: 'flow.py',
        sourcePath: '/repo/flow.py',
        initial: 'IDLE',
        invariants: [{ id: 'NoDoubleCharge', forbidden: ['DONE'] }],
      }),
      reader({ '/repo/flow.py': python }),
    );
    expect(result.ok).toBe(true);
    expect(result.delivery!.verdict.kind).toBe('confirmed-finding');
    expect(result.exitCode).toBe(FORMAL_EXIT_CONFIRMED);
    expect(formatFormalResult(result, 'text')).toContain('IDLE → PAYING → DONE');
  });
});

/** R-208: the spec's `language` field selects the Groovy extraction class end to end. */
describe('R-208 runFormalVerify — the fourth extraction class', () => {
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

  it('verifies a Groovy double-quoted-string reducer through the same gated delivery', () => {
    const result = runFormalVerify(
      spec({
        language: 'groovy',
        file: 'Flow.groovy',
        sourcePath: '/repo/Flow.groovy',
        initial: 'IDLE',
        invariants: [{ id: 'NoDoubleCharge', forbidden: ['DONE'] }],
      }),
      reader({ '/repo/Flow.groovy': groovy }),
    );
    expect(result.ok).toBe(true);
    expect(result.delivery!.verdict.kind).toBe('confirmed-finding');
    expect(result.exitCode).toBe(FORMAL_EXIT_CONFIRMED);
    expect(formatFormalResult(result, 'text')).toContain('IDLE → PAYING → DONE');
  });
});

/** R-209: the spec's `language` field selects the Kotlin arrow-clause extraction class end to end. */
describe('R-209 runFormalVerify — the fifth extraction class', () => {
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

  it('verifies a Kotlin when-arrow reducer through the same gated delivery', () => {
    const result = runFormalVerify(
      spec({
        language: 'kotlin',
        file: 'Flow.kt',
        sourcePath: '/repo/Flow.kt',
        initial: 'IDLE',
        invariants: [{ id: 'NoDoubleCharge', forbidden: ['DONE'] }],
      }),
      reader({ '/repo/Flow.kt': kotlin }),
    );
    expect(result.ok).toBe(true);
    expect(result.delivery!.verdict.kind).toBe('confirmed-finding');
    expect(result.exitCode).toBe(FORMAL_EXIT_CONFIRMED);
    expect(formatFormalResult(result, 'text')).toContain('IDLE → PAYING → DONE');
  });
});

// R-210: the SIXTH extraction class. Swift dot-prefixed lowerCamelCase switch cases go through the
// SAME gated delivery — the language is one table row, never a new command or a second oracle.
describe('formal-verify — the Swift extraction class (R-210)', () => {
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

  it('verifies a Swift dot-case reducer and prints the lowerCamelCase trace', () => {
    const result = runFormalVerify(
      spec({
        language: 'swift',
        file: 'Flow.swift',
        sourcePath: '/repo/Flow.swift',
        initial: 'idle',
        invariants: [{ id: 'NoDoubleCharge', forbidden: ['done'] }],
      }),
      reader({ '/repo/Flow.swift': swift }),
    );
    expect(result.ok).toBe(true);
    expect(result.delivery!.verdict.kind).toBe('confirmed-finding');
    expect(result.exitCode).toBe(FORMAL_EXIT_CONFIRMED);
    expect(formatFormalResult(result, 'text')).toContain('idle → paying → done');
  });

  it('downgrades to no defect when the Swift case guard drifted at verification time', () => {
    const drifted = swift.replace('        case .paying:', '        case .other:');
    const result = runFormalVerify(
      spec({
        language: 'swift',
        file: 'Flow.swift',
        sourcePath: '/repo/Flow.swift',
        replaySourcePath: '/repo/replay.swift',
        initial: 'idle',
        invariants: [{ id: 'NoDoubleCharge', forbidden: ['done'] }],
      }),
      reader({ '/repo/Flow.swift': swift, '/repo/replay.swift': drifted }),
    );
    expect(result.ok).toBe(true);
    expect(result.delivery!.verdict.kind).toBe('model-false-positive');
    expect(result.exitCode).toBe(FORMAL_EXIT_OK);
  });
});

// R-211: the SEVENTH extraction class. JavaScript two-line quoted-string switch cases with a
// terminating semicolon go through the SAME gated delivery — one table row, never a new command
// or a second oracle. This is the fifth language relying on the R-207 guard (single-quoted here).
describe('formal-verify — the JavaScript extraction class (R-211)', () => {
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

  it('verifies a JavaScript quoted-string reducer and prints the trace', () => {
    const result = runFormalVerify(
      spec({
        language: 'javascript',
        file: 'Flow.js',
        sourcePath: '/repo/Flow.js',
        initial: 'idle',
        invariants: [{ id: 'NoDoubleCharge', forbidden: ['done'] }],
      }),
      reader({ '/repo/Flow.js': javascript }),
    );
    expect(result.ok).toBe(true);
    expect(result.delivery!.verdict.kind).toBe('confirmed-finding');
    expect(result.exitCode).toBe(FORMAL_EXIT_CONFIRMED);
    expect(formatFormalResult(result, 'text')).toContain('idle → paying → done');
  });

  it('downgrades to no defect when the JavaScript case guard drifted at verification time', () => {
    const drifted = javascript.replace("    case 'paying':", "    case 'other':");
    const result = runFormalVerify(
      spec({
        language: 'javascript',
        file: 'Flow.js',
        sourcePath: '/repo/Flow.js',
        replaySourcePath: '/repo/replay.js',
        initial: 'idle',
        invariants: [{ id: 'NoDoubleCharge', forbidden: ['done'] }],
      }),
      reader({ '/repo/Flow.js': javascript, '/repo/replay.js': drifted }),
    );
    expect(result.ok).toBe(true);
    expect(result.delivery!.verdict.kind).toBe('model-false-positive');
    expect(result.exitCode).toBe(FORMAL_EXIT_OK);
  });
});

// R-212: the EIGHTH extraction class. An ArkTS / ArkUI reducer whose machine variable is an
// `@State`-decorated field of an arbitrary name goes through the SAME gated delivery — one table
// row, never a new command or a second oracle. The field name never enters the FSM state set, and
// the case guard is enum-qualified UPPER_SNAKE_CASE (`case PayState.PAYING:`).
describe('formal-verify — the ArkTS extraction class (R-212)', () => {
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

  it('verifies an ArkTS @State reducer and prints the trace', () => {
    const result = runFormalVerify(
      spec({
        language: 'arkts',
        file: 'PaymentView.ets',
        sourcePath: '/repo/PaymentView.ets',
        initial: 'IDLE',
        invariants: [{ id: 'NoDoubleCharge', forbidden: ['DONE'] }],
      }),
      reader({ '/repo/PaymentView.ets': arkts }),
    );
    expect(result.ok).toBe(true);
    expect(result.delivery!.verdict.kind).toBe('confirmed-finding');
    expect(result.exitCode).toBe(FORMAL_EXIT_CONFIRMED);
    expect(formatFormalResult(result, 'text')).toContain('IDLE → PAYING → DONE');
  });

  it('downgrades to no defect when the ArkTS case guard drifted at verification time', () => {
    const drifted = arkts.replace('      case PayState.PAYING:', '      case PayState.OTHER:');
    const result = runFormalVerify(
      spec({
        language: 'arkts',
        file: 'PaymentView.ets',
        sourcePath: '/repo/PaymentView.ets',
        replaySourcePath: '/repo/replay.ets',
        initial: 'IDLE',
        invariants: [{ id: 'NoDoubleCharge', forbidden: ['DONE'] }],
      }),
      reader({ '/repo/PaymentView.ets': arkts, '/repo/replay.ets': drifted }),
    );
    expect(result.ok).toBe(true);
    expect(result.delivery!.verdict.kind).toBe('model-false-positive');
    expect(result.exitCode).toBe(FORMAL_EXIT_OK);
  });
});
