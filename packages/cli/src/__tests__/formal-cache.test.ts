// @code-analyzer/cli — R-304 red-first tests for the incremental cache and wall-clock ceiling on
// `formal verify`. A warm run over unchanged obligation, source and backend reuses the stored
// delivery byte-for-byte; a change to any of the three is a miss; a confirmed finding is never
// stored; a timeout is recorded with exit 1 and writes nothing; a corrupt cache is refused.

import { describe, expect, it } from 'vitest';

import {
  createFormalCommand,
  executeFormalVerify,
  FORMAL_EXIT_CONFIRMED,
  FORMAL_EXIT_ERROR,
  FORMAL_EXIT_OK,
  formatFormalResult,
  formalCacheKey,
  runFormalVerify,
  type FormalCommandIo,
  type FormalSpec,
} from '../commands/formal.js';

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

const SOURCE_PATH = '/repo/payment-double-charge.ts';

function spec(overrides: Partial<FormalSpec> = {}): FormalSpec {
  return {
    schema: 'code-analyzer/formal-spec/1',
    machine: 'payment-flow',
    file: 'payment-double-charge.ts',
    sourcePath: SOURCE_PATH,
    initial: 'idle',
    invariants: [{ id: 'NoDoubleCharge', forbidden: ['done'] }],
    invariantSentences: { NoDoubleCharge: 'a second charge must never happen' },
    toolName: 'code-analyzer',
    toolVersion: '1.0.0',
    ...overrides,
  };
}

/** The same machine with an unreachable forbidden state, so the run holds and may be cached. */
function holdsSpec(overrides: Partial<FormalSpec> = {}): FormalSpec {
  return spec({
    invariants: [{ id: 'NoGhost', forbidden: ['ghost'] }],
    invariantSentences: { NoGhost: 'no ghost state is reachable' },
    ...overrides,
  });
}

interface CapturedIo extends FormalCommandIo {
  readonly files: Record<string, string>;
  readonly out: string;
  readonly err: string;
  readonly code: number | undefined;
}

/** Deterministic IO with an optional clock sequence for the budget ceiling. */
function captureIo(
  files: Record<string, string>,
  clock?: { readonly ticks: readonly number[]; readonly step?: number },
): CapturedIo {
  const state = { out: '', err: '', code: undefined as number | undefined, tick: 0 };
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
    ...(clock === undefined
      ? {}
      : {
          now: () => {
            const ticks = clock.ticks;
            const value = ticks[Math.min(state.tick, ticks.length - 1)] ?? 0;
            state.tick += 1;
            return value + state.tick * (clock.step ?? 0);
          },
        }),
  };
  return Object.defineProperties(io, {
    out: { get: () => state.out, enumerable: true },
    err: { get: () => state.err, enumerable: true },
    code: { get: () => state.code, enumerable: true },
  }) as CapturedIo;
}

interface ResultJson {
  readonly schema: string;
  readonly ok: boolean;
  readonly hasDefect: boolean;
  readonly exitCode: number;
  readonly error?: string;
  readonly cache?: { readonly hit: boolean; readonly stored: boolean };
  readonly delivery?: { readonly sarif: { readonly runs: unknown[] }; readonly report: string };
}

function parseJson<T>(text: string): T {
  return JSON.parse(text) as T;
}

describe('R-304 formalCacheKey — obligation, source and backend keyed', () => {
  it('is deterministic and canonicalises invariant, forbidden and sentence order', () => {
    const first = spec({
      invariants: [
        { id: 'B', forbidden: ['done', 'failed'] },
        { id: 'A', forbidden: ['ghost'] },
      ],
      invariantSentences: { B: 'b sentence', A: 'a sentence' },
    });
    const reordered = spec({
      invariants: [
        { id: 'A', forbidden: ['ghost'] },
        { id: 'B', forbidden: ['failed', 'done'] },
      ],
      invariantSentences: { A: 'a sentence', B: 'b sentence' },
    });
    const key = formalCacheKey(first, DOUBLE_CHARGE_SOURCE);
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(formalCacheKey(reordered, DOUBLE_CHARGE_SOURCE)).toBe(key);
  });

  it('changes when source or replay bytes change', () => {
    const base = formalCacheKey(spec(), DOUBLE_CHARGE_SOURCE);
    expect(formalCacheKey(spec(), `${DOUBLE_CHARGE_SOURCE}\n// edited`)).not.toBe(base);
    const withReplay = formalCacheKey(spec(), DOUBLE_CHARGE_SOURCE, DOUBLE_CHARGE_SOURCE);
    expect(withReplay).not.toBe(base);
    expect(
      formalCacheKey(spec(), DOUBLE_CHARGE_SOURCE, `${DOUBLE_CHARGE_SOURCE}\n// drift`),
    ).not.toBe(withReplay);
  });

  it('changes when any spec field that shapes the delivery changes', () => {
    const source = DOUBLE_CHARGE_SOURCE;
    const base = formalCacheKey(spec(), source);
    const variants: Partial<FormalSpec>[] = [
      { machine: 'other-machine' },
      { file: 'other.ts' },
      { language: 'javascript' },
      { initial: 'paying' },
      { invariants: [{ id: 'Other', forbidden: ['done'] }] },
      { invariants: [{ id: 'NoDoubleCharge', forbidden: ['failed'] }] },
      { invariantSentences: { NoDoubleCharge: 'different sentence' } },
      { toolName: 'other-tool' },
      { toolVersion: '2.0.0' },
      { informationUri: 'https://example.invalid/spec' },
      { cap: 10 },
    ];
    const keys = new Set([base]);
    for (const variant of variants) {
      const key = formalCacheKey(spec(variant), source);
      expect(key, JSON.stringify(variant)).not.toBe(base);
      keys.add(key);
    }
    expect(keys.size).toBe(variants.length + 1);
    // Default language equals an explicit `typescript`; explicit `informationUri` and `cap` are
    // stable values, not one-shot differences.
    expect(formalCacheKey(spec({ language: 'typescript' }), source)).toBe(base);
    expect(formalCacheKey(spec({ informationUri: 'u', cap: 3 }), source)).toBe(
      formalCacheKey(spec({ informationUri: 'u', cap: 3 }), source),
    );
  });
});

describe('R-304 executeFormalVerify --cache — cold store, warm hit, invalidation', () => {
  it('stores a no-defect delivery on a cold run and reuses it byte-for-byte on a warm run', () => {
    const source = DOUBLE_CHARGE_SOURCE;
    const files: Record<string, string> = {
      '/spec.json': JSON.stringify(holdsSpec()),
      [SOURCE_PATH]: source,
    };
    const cold = captureIo(files);
    executeFormalVerify('/spec.json', { cache: '/cache.json', format: 'text' }, cold);
    expect(cold.code).toBe(FORMAL_EXIT_OK);
    expect(cold.out).toContain('PROVED');
    expect(cold.out).toContain('cache: miss (result stored)');
    expect(files['/cache.json']).toBeDefined();
    const cacheFile = parseJson<{
      schema: string;
      entries: Record<string, { key: string; result: { hasDefect: boolean } }>;
    }>(files['/cache.json']!);
    expect(cacheFile.schema).toBe('code-analyzer/verify-cache/1');
    expect(cacheFile.entries['payment-flow']!.key).toMatch(/^[0-9a-f]{64}$/);
    expect(cacheFile.entries['payment-flow']!.result.hasDefect).toBe(false);

    const freshJson = captureIo({
      '/spec.json': JSON.stringify(holdsSpec()),
      [SOURCE_PATH]: source,
    });
    executeFormalVerify('/spec.json', { format: 'json' }, freshJson);

    const warm = captureIo(files);
    executeFormalVerify('/spec.json', { cache: '/cache.json', format: 'json' }, warm);
    expect(warm.code).toBe(FORMAL_EXIT_OK);
    const warmJson = parseJson<ResultJson>(warm.out);
    expect(warmJson.cache).toEqual({ hit: true, stored: false });
    expect(warmJson.delivery).toEqual(parseJson<ResultJson>(freshJson.out).delivery);

    const coldJsonFiles = { '/spec.json': JSON.stringify(holdsSpec()), [SOURCE_PATH]: source };
    const coldJson = captureIo(coldJsonFiles);
    executeFormalVerify('/spec.json', { cache: '/cache.json', format: 'json' }, coldJson);
    expect(parseJson<ResultJson>(coldJson.out).cache).toEqual({ hit: false, stored: true });
    const warmAgain = captureIo(coldJsonFiles);
    executeFormalVerify('/spec.json', { cache: '/cache.json', format: 'sarif' }, warmAgain);
    const coldSarif = captureIo(coldJsonFiles);
    executeFormalVerify('/spec.json', { format: 'sarif' }, coldSarif);
    expect(warmAgain.out).toBe(coldSarif.out);
    expect(warmAgain.code).toBe(FORMAL_EXIT_OK);
  });

  it('misses and rewrites when source bytes or the backend version change', () => {
    const files: Record<string, string> = {
      '/spec.json': JSON.stringify(holdsSpec()),
      [SOURCE_PATH]: DOUBLE_CHARGE_SOURCE,
    };
    const cold = captureIo(files);
    executeFormalVerify('/spec.json', { cache: '/cache.json', format: 'json' }, cold);
    const firstKey = parseJson<{ entries: Record<string, { key: string }> }>(files['/cache.json']!)
      .entries['payment-flow']!.key;

    files[SOURCE_PATH] = `${DOUBLE_CHARGE_SOURCE}\n// comment that changes the bytes`;
    files['/spec.json'] = JSON.stringify(holdsSpec());
    const afterSource = captureIo(files);
    executeFormalVerify('/spec.json', { cache: '/cache.json', format: 'json' }, afterSource);
    expect(parseJson<ResultJson>(afterSource.out).cache).toEqual({ hit: false, stored: true });
    const secondKey = parseJson<{ entries: Record<string, { key: string }> }>(files['/cache.json']!)
      .entries['payment-flow']!.key;
    expect(secondKey).not.toBe(firstKey);

    files['/spec.json'] = JSON.stringify(holdsSpec({ toolVersion: '2.0.0' }));
    const afterBackend = captureIo(files);
    executeFormalVerify('/spec.json', { cache: '/cache.json', format: 'json' }, afterBackend);
    expect(parseJson<ResultJson>(afterBackend.out).cache).toEqual({ hit: false, stored: true });
    const thirdKey = parseJson<{ entries: Record<string, { key: string }> }>(files['/cache.json']!)
      .entries['payment-flow']!.key;
    expect(thirdKey).not.toBe(secondKey);
  });

  it('reads replay bytes into the key and misses when they drift', () => {
    const files: Record<string, string> = {
      '/spec.json': JSON.stringify(holdsSpec({ replaySourcePath: '/repo/replay.ts' })),
      [SOURCE_PATH]: DOUBLE_CHARGE_SOURCE,
      '/repo/replay.ts': DOUBLE_CHARGE_SOURCE,
    };
    const cold = captureIo(files);
    executeFormalVerify('/spec.json', { cache: '/cache.json', format: 'json' }, cold);
    expect(parseJson<ResultJson>(cold.out).cache).toEqual({ hit: false, stored: true });
    const warm = captureIo(files);
    executeFormalVerify('/spec.json', { cache: '/cache.json', format: 'text' }, warm);
    expect(warm.out).toContain('cache: hit');
    files['/repo/replay.ts'] = `${DOUBLE_CHARGE_SOURCE}\n// drifted replay`;
    const drifted = captureIo(files);
    executeFormalVerify('/spec.json', { cache: '/cache.json', format: 'text' }, drifted);
    expect(drifted.out).toContain('cache: miss (result stored)');
  });

  it('never stores a confirmed finding and leaves an existing cache file untouched', () => {
    const files: Record<string, string> = {
      '/spec.json': JSON.stringify(spec()),
      [SOURCE_PATH]: DOUBLE_CHARGE_SOURCE,
    };
    const finding = captureIo(files);
    executeFormalVerify('/spec.json', { cache: '/cache.json', format: 'text' }, finding);
    expect(finding.code).toBe(FORMAL_EXIT_CONFIRMED);
    expect(finding.out).toContain('REFUTED');
    expect(finding.out).toContain('cache: miss (finding, not stored)');
    expect(files['/cache.json']).toBeUndefined();

    const warmFiles: Record<string, string> = {
      '/spec.json': JSON.stringify(holdsSpec()),
      [SOURCE_PATH]: DOUBLE_CHARGE_SOURCE,
    };
    const seed = captureIo(warmFiles);
    executeFormalVerify('/spec.json', { cache: '/cache.json', format: 'text' }, seed);
    const before = warmFiles['/cache.json']!;
    warmFiles['/spec.json'] = JSON.stringify(spec());
    const again = captureIo(warmFiles);
    executeFormalVerify('/spec.json', { cache: '/cache.json', format: 'json' }, again);
    const parsed = parseJson<ResultJson>(again.out);
    expect(parsed.exitCode).toBe(FORMAL_EXIT_CONFIRMED);
    expect(parsed.hasDefect).toBe(true);
    expect(parsed.cache).toEqual({ hit: false, stored: false });
    expect(warmFiles['/cache.json']).toBe(before);
  });

  it('writes the json output to --output while honouring the cache', () => {
    const files: Record<string, string> = {
      '/spec.json': JSON.stringify(holdsSpec()),
      [SOURCE_PATH]: DOUBLE_CHARGE_SOURCE,
    };
    const io = captureIo(files);
    executeFormalVerify(
      '/spec.json',
      { cache: '/cache.json', format: 'json', output: '/out.json' },
      io,
    );
    expect(io.out).toBe('');
    const out = parseJson<ResultJson>(files['/out.json']!);
    expect(out.cache).toEqual({ hit: false, stored: true });
    expect(out.ok).toBe(true);
  });
});

describe('R-304 executeFormalVerify --budget-ms — a ceiling is a recorded timeout', () => {
  it('rejects a non-integer ceiling before touching the cache or the spec source', () => {
    for (const budgetMs of ['-1', '1.5', 'abc', '']) {
      const files: Record<string, string> = {
        '/spec.json': JSON.stringify(holdsSpec()),
        [SOURCE_PATH]: DOUBLE_CHARGE_SOURCE,
      };
      const io = captureIo(files);
      executeFormalVerify('/spec.json', { cache: '/cache.json', budgetMs }, io);
      expect(io.code, budgetMs).toBe(FORMAL_EXIT_ERROR);
      expect(io.err).toContain('--budget-ms must be a non-negative integer');
      expect(files['/cache.json']).toBeUndefined();
    }
  });

  it('treats elapsed equal to the ceiling as ran and writes the cache', () => {
    const files: Record<string, string> = {
      '/spec.json': JSON.stringify(holdsSpec()),
      [SOURCE_PATH]: DOUBLE_CHARGE_SOURCE,
    };
    const io = captureIo(files, { ticks: [1000, 1050] });
    executeFormalVerify('/spec.json', { cache: '/cache.json', budgetMs: '50', format: 'json' }, io);
    expect(io.code).toBe(FORMAL_EXIT_OK);
    expect(parseJson<ResultJson>(io.out).cache).toEqual({ hit: false, stored: true });
    expect(files['/cache.json']).toBeDefined();
  });

  it('records a timeout with exit 1, no verdict and no cache write on a cold run', () => {
    const files: Record<string, string> = {
      '/spec.json': JSON.stringify(holdsSpec()),
      [SOURCE_PATH]: DOUBLE_CHARGE_SOURCE,
    };
    const io = captureIo(files, { ticks: [1000, 1051] });
    executeFormalVerify('/spec.json', { cache: '/cache.json', budgetMs: '50', format: 'json' }, io);
    expect(io.code).toBe(FORMAL_EXIT_ERROR);
    const out = parseJson<ResultJson>(io.out);
    expect(out.ok).toBe(false);
    expect(out.exitCode).toBe(FORMAL_EXIT_ERROR);
    expect(out.error).toBe('verification exceeded budget: 51ms > 50ms ceiling');
    expect(out.cache).toEqual({ hit: false, stored: false });
    expect(out.delivery).toBeUndefined();
    expect(files['/cache.json']).toBeUndefined();
  });

  it('records a timeout on a cache hit as hit with nothing stored', () => {
    const files: Record<string, string> = {
      '/spec.json': JSON.stringify(holdsSpec()),
      [SOURCE_PATH]: DOUBLE_CHARGE_SOURCE,
    };
    const seed = captureIo(files);
    executeFormalVerify('/spec.json', { cache: '/cache.json', format: 'json' }, seed);
    const before = files['/cache.json']!;
    const io = captureIo(files, { ticks: [2000, 2060] });
    executeFormalVerify('/spec.json', { cache: '/cache.json', budgetMs: '50', format: 'json' }, io);
    expect(io.code).toBe(FORMAL_EXIT_ERROR);
    expect(parseJson<ResultJson>(io.out).cache).toEqual({ hit: true, stored: false });
    expect(files['/cache.json']).toBe(before);
  });

  it('applies the ceiling without a cache too, and prints no cache line', () => {
    const files: Record<string, string> = {
      '/spec.json': JSON.stringify(holdsSpec()),
      [SOURCE_PATH]: DOUBLE_CHARGE_SOURCE,
    };
    const exceeded = captureIo(files, { ticks: [0, 100] });
    executeFormalVerify('/spec.json', { budgetMs: '5', format: 'json' }, exceeded);
    expect(exceeded.code).toBe(FORMAL_EXIT_ERROR);
    const out = parseJson<ResultJson>(exceeded.out);
    expect(out.ok).toBe(false);
    expect(out.cache).toBeUndefined();
    expect(out.error).toContain('verification exceeded budget: 100ms > 5ms ceiling');

    const within = captureIo(files, { ticks: [0, 5] });
    executeFormalVerify('/spec.json', { budgetMs: '5', format: 'text' }, within);
    expect(within.code).toBe(FORMAL_EXIT_OK);
    expect(within.out).toContain('PROVED');
    expect(within.out).not.toContain('cache:');

    const unbounded = captureIo(files);
    executeFormalVerify('/spec.json', { budgetMs: '100000', format: 'text' }, unbounded);
    expect(unbounded.code).toBe(FORMAL_EXIT_OK);
    expect(unbounded.out).not.toContain('cache:');
  });
});

describe('R-304 cache failures are refused, never silently overwritten', () => {
  it('refuses malformed cache bytes and a foreign cache schema', () => {
    for (const bad of ['{ not json', '{"schema":"other/1","entries":{}}', '[]']) {
      const files: Record<string, string> = {
        '/spec.json': JSON.stringify(holdsSpec()),
        [SOURCE_PATH]: DOUBLE_CHARGE_SOURCE,
        '/cache.json': bad,
      };
      const io = captureIo(files);
      executeFormalVerify('/spec.json', { cache: '/cache.json' }, io);
      expect(io.code).toBe(FORMAL_EXIT_ERROR);
      expect(io.err).toContain('[code-analyzer] invalid cache:');
      expect(files['/cache.json']).toBe(bad);
    }
  });

  it('refuses a stored result that is not a no-defect delivery', () => {
    const source = DOUBLE_CHARGE_SOURCE;
    const key = formalCacheKey(holdsSpec(), source);
    const files: Record<string, string> = {
      '/spec.json': JSON.stringify(holdsSpec()),
      [SOURCE_PATH]: source,
      '/cache.json': JSON.stringify({
        schema: 'code-analyzer/verify-cache/1',
        entries: { 'payment-flow': { key, result: { report: 'x', hasDefect: true } } },
      }),
    };
    const io = captureIo(files);
    executeFormalVerify('/spec.json', { cache: '/cache.json' }, io);
    expect(io.code).toBe(FORMAL_EXIT_ERROR);
    expect(io.err).toContain(
      "[code-analyzer] invalid cache: cached result for 'payment-flow' is not a no-defect delivery",
    );
  });

  it('reports an unreadable source and an invalid spec on the cached path without writing', () => {
    const missing: Record<string, string> = {
      '/spec.json': JSON.stringify(holdsSpec({ sourcePath: '/missing.ts' })),
    };
    const io = captureIo(missing);
    executeFormalVerify('/spec.json', { cache: '/cache.json' }, io);
    expect(io.code).toBe(FORMAL_EXIT_ERROR);
    expect(io.out).toContain('ERROR: cannot read source');
    expect(missing['/cache.json']).toBeUndefined();

    for (const invalid of [
      spec({ schema: 'foreign/spec/9' }),
      spec({ invariants: [] }),
      spec({ machine: '' }),
    ]) {
      const files: Record<string, string> = {
        '/spec.json': JSON.stringify(invalid),
        [SOURCE_PATH]: DOUBLE_CHARGE_SOURCE,
      };
      const bad = captureIo(files);
      executeFormalVerify('/spec.json', { cache: '/cache.json', format: 'json' }, bad);
      expect(bad.code).toBe(FORMAL_EXIT_ERROR);
      const out = parseJson<ResultJson>(bad.out);
      expect(out.ok).toBe(false);
      expect(out.cache).toEqual({ hit: false, stored: false });
      expect(files['/cache.json']).toBeUndefined();
    }
  });

  it('a source that vanishes between the key read and verification fails without storing', () => {
    const files: Record<string, string> = { '/spec.json': JSON.stringify(holdsSpec()) };
    let reads = 0;
    let out = '';
    let code: number | undefined;
    const io: FormalCommandIo = {
      exists: (path) => path in files,
      readFile: (path) => {
        if (path === '/spec.json') return files['/spec.json']!;
        reads += 1;
        if (reads === 1) return DOUBLE_CHARGE_SOURCE;
        throw new Error('vanished');
      },
      writeFile: (path, bytes) => {
        files[path] = bytes;
      },
      stdout: (text) => {
        out += text;
      },
      stderr: () => undefined,
      exit: (value) => {
        code = value;
      },
    };
    executeFormalVerify('/spec.json', { cache: '/cache.json' }, io);
    expect(code).toBe(FORMAL_EXIT_ERROR);
    expect(out).toContain('ERROR: cannot read source: vanished');
    expect(files['/cache.json']).toBeUndefined();
  });

  it('reports a non-Error source-read throw as its string form', () => {
    const files: Record<string, string> = { '/spec.json': JSON.stringify(holdsSpec()) };
    let out = '';
    let code: number | undefined;
    const io: FormalCommandIo = {
      exists: (path) => path in files,
      readFile: (path) => {
        if (path === '/spec.json') return files['/spec.json']!;
        // eslint-disable-next-line @typescript-eslint/only-throw-error -- deliberately a non-Error, to cover the String(error) branch
        throw 'disk on fire';
      },
      writeFile: (path, bytes) => {
        files[path] = bytes;
      },
      stdout: (text) => {
        out += text;
      },
      stderr: () => undefined,
      exit: (value) => {
        code = value;
      },
    };
    executeFormalVerify('/spec.json', { cache: '/cache.json' }, io);
    expect(code).toBe(FORMAL_EXIT_ERROR);
    expect(out).toContain('ERROR: cannot read source: disk on fire');
  });
});

describe('R-304 command surface and formatter', () => {
  it('exposes --cache and --budget-ms on formal verify and dispatches through them', async () => {
    const files: Record<string, string> = {
      '/spec.json': JSON.stringify(holdsSpec()),
      [SOURCE_PATH]: DOUBLE_CHARGE_SOURCE,
    };
    let out = '';
    let code: number | undefined;
    const io: FormalCommandIo = {
      exists: (path) => path in files,
      readFile: (path) => files[path]!,
      writeFile: (path, bytes) => {
        files[path] = bytes;
      },
      stdout: (text) => {
        out += text;
      },
      stderr: () => undefined,
      exit: (value) => {
        code = value;
      },
      now: () => 0,
    };
    const command = createFormalCommand(io);
    const verify = command.commands[0]!;
    expect(verify.options.map((option) => option.long)).toEqual(
      expect.arrayContaining(['--format', '--output', '--cache', '--budget-ms']),
    );
    await command.parseAsync([
      'node',
      'formal',
      'verify',
      '/spec.json',
      '--cache',
      '/cache.json',
      '--budget-ms',
      '500',
      '--format',
      'json',
    ]);
    expect(code).toBe(FORMAL_EXIT_OK);
    expect(parseJson<ResultJson>(out).cache).toEqual({ hit: false, stored: true });
  });

  it('formats the cache line and json field directly, and omits both without a report', () => {
    const parsed = runFormalVerify(holdsSpec(), () => DOUBLE_CHARGE_SOURCE);
    expect(formatFormalResult(parsed, 'text')).not.toContain('cache:');
    expect(formatFormalResult(parsed, 'json')).not.toContain('"cache"');
    expect(formatFormalResult(parsed, 'text', { hit: true, stored: false })).toContain(
      'cache: hit (unchanged obligation, source and backend)',
    );
    expect(formatFormalResult(parsed, 'text', { hit: false, stored: true })).toContain(
      'cache: miss (result stored)',
    );
    const finding = runFormalVerify(spec(), () => DOUBLE_CHARGE_SOURCE);
    expect(formatFormalResult(finding, 'text', { hit: false, stored: false })).toContain(
      'cache: miss (finding, not stored)',
    );
    expect(
      parseJson<{ cache: unknown }>(
        formatFormalResult(parsed, 'json', { hit: false, stored: false }),
      ).cache,
    ).toEqual({ hit: false, stored: false });
    expect(formatFormalResult(parsed, 'sarif', { hit: true, stored: false })).toBe(
      formatFormalResult(parsed, 'sarif'),
    );
  });
});
