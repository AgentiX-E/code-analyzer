// **What a credit-raising device must convert before the promotion rule would accept it.**
//
// The queue after R-324 is one product question - earn back part of the 683 reference comments the shipped cut does
// not credit - and the repository already owns the two files that turn that question into arithmetic: the shipped cut
// (`benchmarks/aacr-pool-operating-point.json`), where the absent goldens sit (`benchmarks/aacr-absent-anatomy.json`)
// and the promotion rule (`promotion-rule.json`). This suite guards the arithmetic:
//
// 1. **The bar is read from the rule.** A test moves `minimumDelta` and watches every shape's required credits move.
// 2. **A fold costs no comments and an extra comment is paid for in the denominator.** The fold needs 35 credits for
//    0 comments; one comment per at-line absent golden writes 434 and needs 129 of them.
// 3. **The identities are asserted where a test can reach them** - `creditsRequired` is the target solved for TP at
//    the shape's own comment count, and the shares are those credits over their populations.
// 4. **The prose is generated from the numbers**: a sentence quoting a figure the table no longer holds is refused.

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  assertCreditPrice,
  creditPrice,
  ANATOMY_PATH,
  OPERATING_POINT_PATH,
  READING_VERSION,
  RULE_PATH,
} from '../../../scripts/aacr-credit-price.mjs';
import type { CreditPrice, CreditShape } from '../../../scripts/aacr-credit-price.mjs';

const POINT = OPERATING_POINT_PATH;
const ANATOMY = ANATOMY_PATH;
const RULE = RULE_PATH;
const READING = 'benchmarks/aacr-credit-price.json';

const read = (path: string) => JSON.parse(readFileSync(path, 'utf8'));

/** The committed reading, typed, so a test that indexes into it is checked against the shape the artifact has. */
const pricing = () => read(READING) as CreditPrice;

const inputs = () => ({
  operatingPoint: read(POINT),
  anatomy: read(ANATOMY),
  rule: read(RULE),
});

/**
 * **A synthetic pool, so the arithmetic can be exercised on values this corpus does not contain.**
 *
 * The committed reading lands every shape `reachable` and prices only the reaches the anatomy names; a test that read
 * only the artifact would never execute a changed bar or a reach with no credits to draw from.
 */
function synthetic({
  minimumDelta = 0.04,
  absent = 300,
  reaches = [
    { name: 'at-line', count: 200 },
    { name: 'elsewhere', count: 100 },
  ],
  shipped = { cut: 'synthetic:cut', emitted: 600, tp: 300, precision: 0.5, recall: 0.3, f1: 0.5 },
  goldens = 1000,
}: {
  minimumDelta?: number;
  absent?: number;
  reaches?: { name: string; count: number }[];
  shipped?: {
    cut: string;
    emitted: number;
    tp: number;
    precision: number;
    recall: number;
    f1: number;
  };
  goldens?: number;
} = {}) {
  return {
    operatingPoint: {
      rowSet: { pullRequests: 50, goldens, findings: 1200 },
      shipped,
    },
    anatomy: {
      rowSet: { goldens, credited: goldens - absent, absent },
      byReach: reaches,
    },
    rule: {
      version: 2,
      metric: 'pullRequestArm.f1',
      primary: 'f1',
      minimumDelta,
      guards: { precision: 0.2, recall: 0.15 },
      minimumSample: { pullRequests: 30, goldens: 300 },
    },
  };
}

describe('the credit bar is priced before a device is bought', () => {
  it('recomputes the committed reading from the three committed files', () => {
    expect(creditPrice(inputs())).toEqual(pricing());
  });

  it('prices the fold at zero extra comments and each reach at one comment per absent golden', () => {
    const reading = pricing();
    expect(reading.target).toBe(0.4362);
    expect(reading.fold).toMatchObject({
      label: 'fold',
      extraComments: 0,
      commentsAfter: 1002,
      creditsRequired: 35,
      creditsAvailable: 683,
      creditsPerExtraComment: null,
      reachable: true,
    });
    expect(
      reading.shapes.map((shape) => [shape.reach, shape.extraComments, shape.creditsRequired]),
    ).toEqual([
      ['existing comments', 0, 35],
      ['at-line', 434, 129],
      ['elsewhere-on-file', 181, 74],
      ['no-finding-on-file', 68, 49],
      ['all-absent', 683, 183],
    ]);
  });

  it('states the bar in the prose it generates, sentence by sentence', () => {
    const reading = pricing();
    expect(reading.why[0]).toContain('0.0281');
    expect(reading.why[0]).toContain('0.4081');
    expect(reading.why[0]).toContain('0.4362');
    expect(reading.why[1]).toContain('35 credits');
    expect(reading.why[1]).toContain('1002 comments');
    expect(reading.why[2]).toContain('129 credits');
    expect(reading.why[2]).toContain('29.72 %');
  });

  it('reads the bar from the rule rather than from a constant', () => {
    const base = creditPrice(inputs());
    const steeper = creditPrice({ ...inputs(), rule: { ...inputs().rule, minimumDelta: 0.06 } });
    expect(steeper.target).toBe(0.4681);
    expect(steeper.fold.creditsRequired).toBeGreaterThan(base.fold.creditsRequired);
    expect(steeper.shapes[1]?.creditsRequired).toBeGreaterThan(
      base.shapes[1]?.creditsRequired ?? 0,
    );
  });

  it('solves 2·TP/(C+G) for TP at each shape on a synthetic pool', () => {
    const reading = creditPrice(synthetic());
    // target 0.54, goldens 1,000, shipped 600 comments / 300 credits.
    expect(reading.target).toBe(0.54);
    expect(reading.fold).toMatchObject({
      creditsRequired: 132,
      commentsAfter: 600,
      shareOfAvailable: 0.44,
      shareOfAbsent: 0.44,
    });
    const atLine = reading.shapes[1] as CreditShape;
    expect(atLine).toMatchObject({
      extraComments: 200,
      commentsAfter: 800,
      creditsRequired: 186,
      shareOfAvailable: 0.93,
      shareOfAbsent: 0.62,
      creditsPerExtraComment: 0.93,
      reachable: true,
    });
    expect(reading.shapes.at(-1)).toMatchObject({ reach: 'all-absent', extraComments: 300 });
  });

  it('marks a shape unreachable when the credits it needs exceed the reach it draws from', () => {
    const reading = creditPrice(
      synthetic({
        reaches: [
          { name: 'tiny', count: 5 },
          { name: 'rest', count: 295 },
        ],
      }),
    );
    const tiny = reading.shapes[1] as CreditShape;
    expect(tiny.reachable).toBe(false);
    expect(tiny.creditsRequired).toBeGreaterThan(tiny.creditsAvailable);
  });

  it('marks the sample insufficient when the row set is below the rule minimum', () => {
    const reading = creditPrice({
      ...synthetic(),
      operatingPoint: {
        ...synthetic().operatingPoint,
        rowSet: { pullRequests: 10, goldens: 1000, findings: 10 },
      },
    });
    expect(reading.rowSet.sampleSufficient).toBe(false);
    expect(creditPrice(inputs()).rowSet.sampleSufficient).toBe(true);
  });

  it('passes its own identities and prints what it priced', () => {
    const printed = assertCreditPrice(pricing());
    expect(printed).toContain('credit price green');
    expect(printed).toContain('fold needs 35 credits');
    expect(printed).toContain('at-line 129/434');
  });

  it('refuses a reading whose arithmetic does not close', () => {
    const base = pricing();
    const withShape = (change: Partial<CreditShape>, at = 1) => {
      const shapes = base.shapes.map((shape, index) =>
        index === at ? { ...shape, ...change } : shape,
      );
      return { ...base, shapes } as CreditPrice;
    };
    const cases: [string, CreditPrice, RegExp][] = [
      [
        'wrong version',
        { ...base, version: 'v0' } as CreditPrice,
        /not this instrument's version/u,
      ],
      ['resolution moved', { ...base, resolution: 0.03 }, /two different numbers/u],
      ['target moved', { ...base, target: 0.44 }, /not the bar added/u],
      [
        'incumbent f1 denied',
        { ...base, incumbent: { ...base.incumbent, f1: 0.41 }, target: 0.4381 },
        /not 2·TP/u,
      ],
      ['no shapes', { ...base, shapes: [] }, /prices no shape/u],
      ['comment count denied', withShape({ commentsAfter: 1 }), /comment count/u],
      ['credits denied', withShape({ creditsRequired: 1 }), /credits where its own counts/u],
      ['reachability flipped', withShape({ reachable: false }), /marked reachable/u],
      ['absent share denied', withShape({ shareOfAbsent: 0.1 }), /share of the absent goldens/u],
      ['reach share denied', withShape({ shareOfAvailable: 0.1 }), /conversion of its reach/u],
      ['fold prices a comment', withShape({ creditsPerExtraComment: 1 }, 0), /prices a comment/u],
      ['per-comment rate denied', withShape({ creditsPerExtraComment: 0.5 }), /per-comment rate/u],
      [
        'fold not first',
        {
          ...base,
          shapes: [
            base.shapes[1] as CreditShape,
            base.shapes[0] as CreditShape,
            ...base.shapes.slice(2),
          ],
        },
        /not the first shape/u,
      ],
      [
        'opening omits the bar',
        { ...base, why: ['nothing to see', ...base.why.slice(1)] },
        /does not quote 0.0281/u,
      ],
      [
        'fold sentence omits credits',
        { ...base, why: [base.why[0] ?? '', 'folded', ...base.why.slice(2)] },
        /fold sentence/u,
      ],
      [
        'reach sentence omits figure',
        { ...base, why: base.why.map((line) => line.replace('129 credits', 'credits')) },
        /does not quote 129/u,
      ],
    ];
    for (const [name, reading, pattern] of cases) {
      expect(() => assertCreditPrice(reading), name).toThrow(pattern);
    }
  });

  it('refuses an input that cannot produce a bar', () => {
    const rule = inputs().rule;
    const cases: [string, unknown, RegExp][] = [
      [
        'no minimum delta',
        creditPrice.bind(null, { ...inputs(), rule: { ...rule, minimumDelta: undefined } }),
        /no minimumDelta/u,
      ],
      [
        'no precision floor',
        creditPrice.bind(null, { ...inputs(), rule: { ...rule, guards: { recall: 0.1 } } }),
        /no precision floor/u,
      ],
      [
        'no recall floor',
        creditPrice.bind(null, { ...inputs(), rule: { ...rule, guards: { precision: 0.1 } } }),
        /no recall floor/u,
      ],
      [
        'no minimum sample',
        creditPrice.bind(null, { ...inputs(), rule: { ...rule, minimumSample: { goldens: 300 } } }),
        /minimum sample of pullRequests/u,
      ],
      [
        'no shipped cut',
        creditPrice.bind(null, { ...inputs(), operatingPoint: { rowSet: { goldens: 10 } } }),
        /no shipped cut/u,
      ],
      [
        'no goldens',
        creditPrice.bind(null, {
          ...inputs(),
          operatingPoint: { rowSet: {}, shipped: { cut: 'x', emitted: 1, tp: 1 } },
        }),
        /no goldens/u,
      ],
      [
        'no integer comments',
        creditPrice.bind(null, {
          ...inputs(),
          operatingPoint: { rowSet: { goldens: 10 }, shipped: { cut: 'x', emitted: 1.5, tp: 1 } },
        }),
        /no integer comment or credit count/u,
      ],
      [
        'more credits than comments',
        creditPrice.bind(null, {
          ...inputs(),
          operatingPoint: { rowSet: { goldens: 10 }, shipped: { cut: 'x', emitted: 1, tp: 2 } },
        }),
        /credits more goldens than it emits comments/u,
      ],
      [
        'no reaches',
        creditPrice.bind(null, {
          ...inputs(),
          anatomy: { rowSet: { goldens: 1419, absent: 683 }, byReach: [] },
        }),
        /no byReach table/u,
      ],
      [
        'anatomy of another pool',
        creditPrice.bind(null, {
          ...inputs(),
          anatomy: { rowSet: { goldens: 10, absent: 1 }, byReach: [{ name: 'a', count: 1 }] },
        }),
        /not about one pool/u,
      ],
      [
        'no integer absent count',
        creditPrice.bind(null, {
          ...inputs(),
          anatomy: {
            rowSet: { goldens: 1419, absent: 'many' },
            byReach: [{ name: 'a', count: 1 }],
          },
        }),
        /no integer absent count/u,
      ],
      [
        'a nameless reach',
        creditPrice.bind(null, {
          ...inputs(),
          anatomy: { rowSet: { goldens: 1419, absent: 2 }, byReach: [{ name: '', count: 2 }] },
        }),
        /no name or no integer count/u,
      ],
      [
        'reaches that do not sum',
        creditPrice.bind(null, {
          ...inputs(),
          anatomy: { rowSet: { goldens: 1419, absent: 683 }, byReach: [{ name: 'a', count: 1 }] },
        }),
        /sum to 1 and the anatomy says 683/u,
      ],
      [
        'nothing absent',
        creditPrice.bind(null, {
          ...inputs(),
          anatomy: { rowSet: { goldens: 1419, absent: 0 }, byReach: [{ name: 'a', count: 0 }] },
        }),
        /nothing to price/u,
      ],
    ];
    for (const [name, call, pattern] of cases) {
      expect(call as () => unknown, name).toThrow(pattern);
    }
  });

  it('runs the CLI: writes the reading, checks it byte for byte, and asserts its arithmetic', () => {
    const directory = mkdtempSync(join(tmpdir(), 'credit-price-'));
    const out = join(directory, 'credit-price.json');
    const stdout = execFileSync(
      process.execPath,
      [
        'scripts/aacr-credit-price.mjs',
        '--operating-point',
        POINT,
        '--anatomy',
        ANATOMY,
        '--rule',
        RULE,
        '--out',
        out,
        '--check',
        READING,
      ],
      { encoding: 'utf8', stdio: 'pipe' },
    );
    expect(stdout).toContain('AACR-CREDIT-PRICE');
    expect(stdout).toContain('is the recomputation, byte for byte (idem)');
    expect(readFileSync(out, 'utf8')).toBe(readFileSync(READING, 'utf8'));

    const asserted = execFileSync(
      process.execPath,
      [
        'scripts/aacr-credit-price.mjs',
        '--operating-point',
        POINT,
        '--anatomy',
        ANATOMY,
        '--rule',
        RULE,
        '--assert',
        READING,
      ],
      { encoding: 'utf8', stdio: 'pipe' },
    );
    expect(asserted).toContain('credit price green');
  });

  it('fails the CLI on a drifted reading, a reading that denies its own arithmetic, and no arguments', () => {
    const directory = mkdtempSync(join(tmpdir(), 'credit-price-'));
    const drifted = join(directory, 'drifted.json');
    const tampered = join(directory, 'tampered.json');
    writeFileSync(drifted, `${readFileSync(READING, 'utf8')} `);
    const base = pricing();
    writeFileSync(
      tampered,
      JSON.stringify({
        ...base,
        shapes: base.shapes.map((shape, index) =>
          index === 0 ? { ...shape, creditsRequired: 1 } : shape,
        ),
      }),
    );
    const run = (args: string[]) => {
      try {
        const output = execFileSync(process.execPath, ['scripts/aacr-credit-price.mjs', ...args], {
          encoding: 'utf8',
          stdio: 'pipe',
        });
        return { status: 0, stdout: output, stderr: '' };
      } catch (error) {
        const failure = error as { status?: number; stdout?: string; stderr?: string };
        return {
          status: failure.status ?? 1,
          stdout: failure.stdout ?? '',
          stderr: failure.stderr ?? '',
        };
      }
    };

    const drift = run([
      '--operating-point',
      POINT,
      '--anatomy',
      ANATOMY,
      '--rule',
      RULE,
      '--check',
      drifted,
    ]);
    expect(drift.status).toBe(1);
    expect(drift.stderr).toContain('is not the recomputation');

    const bad = run([
      '--operating-point',
      POINT,
      '--anatomy',
      ANATOMY,
      '--rule',
      RULE,
      '--assert',
      tampered,
    ]);
    expect(bad.status).toBe(1);
    expect(bad.stderr).toContain('failed its own arithmetic');

    const usage = run([]);
    expect(usage.status).toBe(2);
    expect(usage.stderr).toContain('usage: node scripts/aacr-credit-price.mjs');
  });

  it('names the reading version it writes', () => {
    expect(READING_VERSION).toBe('aacr-credit-price-v1');
    expect(pricing().version).toBe(READING_VERSION);
  });
});
