// **The credit bar read a second way: the at-line family counts calibrated on the corpus category.**
//
// The aim of §369 estimates each at-line absent-golden family by context strata over forty hand-read seats. The same
// forty seats also carry the corpus's own category, and `byReachAndCategory` counts that category over the whole
// at-line reach, so a second estimator exists that never touches the context strata. This suite guards it:
//
// 1. **The calibration is a ratio estimator on a known covariate.** `Σ_c N_c · m_c / n_c` over the at-line category
//    populations, with each category's Wilson interval scaled to its population.
// 2. **The context arm is not re-invented**: the same seats recomputed along context must equal the aim's published
//    numbers; the calibration sits beside them, never replaces them, and the reading says whether the verdicts agree.
// 3. **A family-only device pays for its comments on both arms**, so the second reading prices the same shape at its
//    own estimate and marks reachability on that arm.
// 4. **The identities are asserted where a test can reach them**, and the prose is read for the figures it claims.

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  assertCreditCalibrate,
  creditCalibrate,
  ANATOMY_PATH,
  PRICE_PATH,
  READING_VERSION,
} from '../../../scripts/aacr-credit-calibrate.mjs';
import type {
  CalibrationArm,
  CreditCalibration,
  FamilyCalibration,
} from '../../../scripts/aacr-credit-calibrate.mjs';

const PRICE = PRICE_PATH;
const ANATOMY = ANATOMY_PATH;
const READING = 'benchmarks/aacr-credit-calibrate.json';

const read = (path: string) => JSON.parse(readFileSync(path, 'utf8'));

/** The committed reading, typed, so a test that indexes into it is checked against the shape the artifact has. */
const calibrating = () => read(READING) as CreditCalibration;

const inputs = () => ({
  price: read(PRICE),
  anatomy: read(ANATOMY),
});

/**
 * **A synthetic pool and sample, so the calibration can be exercised on values this corpus does not contain.**
 *
 * Six at-line seats in three context strata of two, over four at-line categories of 12 / 12 / 3 / 3 goldens, priced at
 * target 0.85 on 80 of 100 credits at 100 comments. The seat families are chosen so the context and category arms
 * disagree in magnitude (defect 10 vs 12, performance 5 vs 3) while agreeing on the verdict, and a higher target
 * leaves defect reachable only on the category arm.
 */
function synthetic({ target = 0.85 }: { target?: number } = {}) {
  const rows = [
    {
      key: 'a',
      context: 'Diff Level',
      category: 'Code Defect',
      family: 'defect',
      relation: 'different',
    },
    {
      key: 'b',
      context: 'Diff Level',
      category: 'Code Defect',
      family: 'defect',
      relation: 'different',
    },
    {
      key: 'c',
      context: 'File Level',
      category: 'Maintainability and Readability',
      family: 'convention',
      relation: 'different',
    },
    {
      key: 'd',
      context: 'File Level',
      category: 'Maintainability and Readability',
      family: 'docs',
      relation: 'different',
    },
    {
      key: 'e',
      context: 'Repo Level',
      category: 'Performance',
      family: 'performance',
      relation: 'different',
    },
    {
      key: 'f',
      context: 'Repo Level',
      category: 'Security Vulnerability',
      family: 'convention',
      relation: 'different',
    },
  ];
  const fold = Math.ceil((Math.round(target * 10_000) * 200) / 20_000) - 80;
  return {
    price: {
      incumbent: { cut: 'synthetic:cut', emitted: 100, tp: 80, f1: 0.8 },
      rowSet: { pullRequests: 50, goldens: 100, findings: 120 },
      target,
      fold: { creditsRequired: fold },
    },
    anatomy: {
      rowSet: { goldens: 100, absent: 30, credited: 70 },
      byReach: [
        { name: 'at-line', count: 30 },
        { name: 'elsewhere-on-file', count: 0 },
      ],
      byReachAndContext: [
        { reach: 'at-line', axis: 'Diff Level', count: 10 },
        { reach: 'at-line', axis: 'File Level', count: 10 },
        { reach: 'at-line', axis: 'Repo Level', count: 10 },
        { reach: 'elsewhere-on-file', axis: 'Diff Level', count: 0 },
      ],
      byReachAndCategory: [
        { reach: 'at-line', axis: 'Code Defect', count: 12 },
        { reach: 'at-line', axis: 'Maintainability and Readability', count: 12 },
        { reach: 'at-line', axis: 'Performance', count: 3 },
        { reach: 'at-line', axis: 'Security Vulnerability', count: 3 },
        { reach: 'elsewhere-on-file', axis: 'Code Defect', count: 0 },
      ],
      sample: {
        size: rows.length,
        strata: [
          { context: 'Diff Level', size: 2 },
          { context: 'File Level', size: 2 },
          { context: 'Repo Level', size: 2 },
        ],
        rows,
      },
    },
  };
}

describe('the credit bar is read a second way on the corpus category', () => {
  it('recomputes the committed calibration from the committed price and anatomy', () => {
    expect(creditCalibrate(inputs())).toEqual(calibrating());
  });

  it('reads both arms of every family from the synthetic sample and keeps the families with a seat', () => {
    const reading = creditCalibrate(synthetic());
    expect(READING_VERSION).toBe('aacr-credit-calibrate-v1');
    expect(reading.rowSet.sample).toBe(6);
    expect(reading.rowSet.atLine).toBe(30);
    expect(reading.foldCreditsRequired).toBe(5);
    expect(reading.families.map((row) => row.family)).toEqual([
      'defect',
      'convention',
      'docs',
      'performance',
    ]);
    expect(reading.unseen).toEqual(['security']);
    expect(
      reading.families.map((row) => [
        row.family,
        row.context.estimate,
        row.context.low,
        row.context.high,
        row.category.estimate,
        row.category.low,
        row.category.high,
      ]),
    ).toEqual([
      ['defect', 10, 3.4, 23.2, 12, 4.1, 24.7],
      ['convention', 10, 1.9, 24.7, 9, 1.8, 24.1],
      ['docs', 5, 0.9, 22.2, 6, 1.1, 23.5],
      ['performance', 5, 0.9, 22.2, 3, 0.6, 21.2],
    ]);
    expect(reading.families.every((row) => row.byContext.length === 3)).toBe(true);
    expect(reading.families.every((row) => row.byCategory.length === 4)).toBe(true);
    expect(reading.families.reduce((total, row) => total + row.seats, 0)).toBe(6);
  });

  it('prices each family at its category estimate and records where the two arms agree', () => {
    const reading = creditCalibrate(synthetic());
    const defect = reading.families[0] as FamilyCalibration;
    const convention = reading.families[1] as FamilyCalibration;
    const docs = reading.families[2] as FamilyCalibration;
    const performance = reading.families[3] as FamilyCalibration;
    expect(defect.context).toMatchObject({
      extraComments: 10,
      commentsAfter: 110,
      creditsRequired: 10,
      conversion: 1,
      reachable: true,
    });
    expect(defect.category).toMatchObject({
      extraComments: 12,
      commentsAfter: 112,
      creditsRequired: 11,
      conversion: 0.9167,
      reachable: true,
    });
    expect(convention.category).toMatchObject({
      extraComments: 9,
      commentsAfter: 109,
      creditsRequired: 9,
      conversion: 1,
      reachable: true,
    });
    expect(docs.category).toMatchObject({
      extraComments: 6,
      commentsAfter: 106,
      creditsRequired: 8,
      conversion: 1.3333,
      reachable: false,
    });
    expect(performance.category).toMatchObject({
      extraComments: 3,
      commentsAfter: 103,
      creditsRequired: 7,
      conversion: 2.3333,
      reachable: false,
    });
    expect(reading.families.map((row) => row.verdictAgrees)).toEqual([true, true, true, true]);
  });

  it('reads a different verdict on one family when the target rises, and says so', () => {
    const reading = creditCalibrate(synthetic({ target: 0.865 }));
    expect(reading.foldCreditsRequired).toBe(7);
    expect(reading.families.map((row) => row.verdictAgrees)).toEqual([false, true, true, true]);
    expect(reading.why.at(-1)).toBe(
      'the two readings agree on the verdict for 3 of 4 families and differ on defect',
    );
    expect(assertCreditCalibrate(reading)).toContain('3 of 4 agree');
  });

  it('states the two readings in the prose it generates, sentence by sentence', () => {
    const reading = creditCalibrate(synthetic());
    expect(reading.why[0]).toContain('0.8500');
    expect(reading.why[0]).toContain('100 comments');
    expect(reading.why[0]).toContain('4 corpus categories');
    expect(reading.why[0]).toContain('6 labelled seats');
    const docs = reading.why.find((line) => line.startsWith('the docs family holds'));
    expect(docs).toContain('6.0 at-line goldens');
    expect(docs).toContain('1.1 to 23.5');
    expect(docs).toContain('against 5.0 from the context strata');
    expect(docs).toContain('writes 6 comments and must convert 8 of them (133.33 %)');
    expect(docs).toContain('more credits than the family holds');
    expect(reading.why.at(-1)).toBe(
      'the two readings agree on the verdict for every family: defect, convention reachable, docs, performance not',
    );
  });

  it('passes its own identities and prints what it calibrated', () => {
    const printed = assertCreditCalibrate(calibrating());
    expect(printed).toContain('credit calibrate green');
    expect(printed).toContain('4 of 4 agree');
    expect(assertCreditCalibrate(creditCalibrate(synthetic()))).toBe(
      'credit calibrate green: bar 0.8500 (fold 5 credits); defect 12.0 cal / 10.0 ctx -> 12 comments, 11 credits ' +
        '(91.67 %); convention 9.0 cal / 10.0 ctx -> 9 comments, 9 credits (100.00 %); docs 6.0 cal / 5.0 ctx -> ' +
        '6 comments, 8 credits (133.33 %); performance 3.0 cal / 5.0 ctx -> 3 comments, 7 credits (233.33 %); ' +
        '4 of 4 agree',
    );
  });

  it('refuses a reading whose arithmetic does not close', () => {
    const base = creditCalibrate(synthetic());
    const first = base.families[0] as FamilyCalibration;
    const withFamily = (change: Partial<FamilyCalibration>, at = 0): CreditCalibration =>
      ({
        ...base,
        families: base.families.map((row, index) => (index === at ? { ...row, ...change } : row)),
      }) as CreditCalibration;
    const withArm = (
      which: 'context' | 'category',
      change: Partial<CalibrationArm>,
      at = 0,
    ): CreditCalibration =>
      withFamily(
        {
          [which]: { ...(base.families[at] as FamilyCalibration)[which], ...change },
        } as Partial<FamilyCalibration>,
        at,
      );
    const categories = base.population as { category: string; atLine: number; sampled: number }[];
    const contexts = base.contextPopulation as {
      context: string;
      atLine: number;
      sampled: number;
    }[];
    const categoryRow = (change: Record<string, unknown>) =>
      categories.map((row, index) => (index === 0 ? { ...row, ...change } : row));
    const contextRow = (change: Record<string, unknown>) =>
      contexts.map((row, index) => (index === 0 ? { ...row, ...change } : row));
    const cases: [string, CreditCalibration, RegExp][] = [
      ['wrong version', { ...base, version: 'v0' }, /not this instrument's version/u],
      ['no context population', { ...base, contextPopulation: [] }, /no context population table/u],
      ['no category population', { ...base, population: [] }, /no category population table/u],
      [
        'category row with no name',
        { ...base, population: categoryRow({ category: '' }) },
        /category population has a row with no name/u,
      ],
      [
        'two category rows share a name',
        {
          ...base,
          population: categories.map((row, index) =>
            index === 1 ? { ...row, category: categories[0]?.category ?? '' } : row,
          ),
        },
        /share a name/u,
      ],
      [
        'category with no integer population',
        { ...base, population: categoryRow({ atLine: 1.5 }) },
        /no integer population/u,
      ],
      [
        'category with no sampled seat',
        { ...base, population: categoryRow({ sampled: 0 }) },
        /no sampled seat/u,
      ],
      [
        'category sampling more than it holds',
        { ...base, population: categoryRow({ sampled: 99 }) },
        /samples 99 of/u,
      ],
      [
        'category rows do not sum to the reach',
        { ...base, population: categoryRow({ atLine: 11 }) },
        /category rows sum/u,
      ],
      [
        'category sampled seats do not sum to the sample',
        { ...base, population: categoryRow({ sampled: 1 }) },
        /category sampled seats sum/u,
      ],
      [
        'context rows do not sum to the reach',
        { ...base, contextPopulation: contextRow({ atLine: 11 }) },
        /context rows sum/u,
      ],
      [
        'context rows sampled seats do not sum to the sample',
        { ...base, contextPopulation: contextRow({ sampled: 1 }) },
        /context sampled seats sum/u,
      ],
      ['incumbent f1 denied', { ...base, incumbent: { ...base.incumbent, f1: 0.41 } }, /not 2·TP/u],
      ['fold bar denied', { ...base, foldCreditsRequired: 6 }, /the fold bar says/u],
      ['no families', { ...base, families: [] }, /no family table/u],
      ['two families share a name', { ...base, families: [first, { ...first }] }, /share a name/u],
      [
        'unknown context stratum',
        withFamily({ byContext: [{ context: 'Nowhere', count: 2 }, ...first.byContext.slice(1)] }),
        /unknown context stratum/u,
      ],
      [
        'unknown category stratum',
        withFamily({
          byCategory: [{ category: 'Nowhere', count: 2 }, ...first.byCategory.slice(1)],
        }),
        /unknown category stratum/u,
      ],
      [
        'context seats denied',
        withFamily({
          byContext: first.byContext.map((row, index) =>
            index === 0 ? { ...row, count: 1 } : row,
          ),
        }),
        /counts sum to/u,
      ],
      [
        'context estimate denied',
        withArm('context', { estimate: 1.5 }),
        /context estimate or interval/u,
      ],
      [
        'category estimate denied',
        withArm('category', { estimate: 1.5 }),
        /category estimate or interval/u,
      ],
      [
        'comment count denied',
        withArm('category', { extraComments: 1 }),
        /writes a comment count/u,
      ],
      [
        'comments after denied',
        withArm('context', { commentsAfter: 1 }),
        /comment count its own shape/u,
      ],
      [
        'credits denied',
        withArm('category', { creditsRequired: 1 }),
        /credits where its own counts/u,
      ],
      [
        'conversion denied',
        withArm('category', { conversion: 0.5 }),
        /conversion its own counts deny/u,
      ],
      ['reachability flipped', withArm('context', { reachable: false }), /marked reachable/u],
      [
        'verdict agreement flipped',
        withFamily({ verdictAgrees: false }),
        /verdict agreement its own arms deny/u,
      ],
      ['not a family', withFamily({ family: 'grooming' }), /is not a family/u],
      [
        'family seats do not fill the sample',
        { ...base, families: base.families.slice(0, 1) },
        /family seats sum/u,
      ],
      [
        'opening sentence omits the bar',
        { ...base, why: ['nothing to read here', ...base.why.slice(1)] },
        /opening sentence does not quote/u,
      ],
      [
        'family sentence omits the estimate',
        {
          ...base,
          why: base.why.map((line) =>
            line.startsWith('the defect family holds') ? 'the defect family holds a number' : line,
          ),
        },
        /defect sentence does not quote/u,
      ],
      [
        'closing sentence omits the agreement',
        { ...base, why: [...base.why.slice(0, -1), 'nothing about the agreement'] },
        /closing sentence does not say/u,
      ],
    ];
    for (const [name, reading, pattern] of cases)
      expect(() => assertCreditCalibrate(reading), name).toThrow(pattern);
  });

  it('refuses inputs that cannot support a calibration', () => {
    const base = synthetic();
    const anatomy = (change: Record<string, unknown>) => ({
      ...base,
      anatomy: { ...base.anatomy, ...change },
    });
    const sample = (change: Record<string, unknown>) => ({
      ...base,
      anatomy: { ...base.anatomy, sample: { ...base.anatomy.sample, ...change } },
    });
    const rows = base.anatomy.sample.rows;
    const cases: [string, ReturnType<typeof synthetic>, RegExp][] = [
      [
        'no at-line category table',
        anatomy({
          byReachAndCategory: [{ reach: 'elsewhere-on-file', axis: 'Code Defect', count: 0 }],
        }),
        /no at-line category table/u,
      ],
      [
        'category row with no name',
        anatomy({
          byReachAndCategory: [
            { reach: 'at-line', axis: '', count: 12 },
            { reach: 'at-line', axis: 'Maintainability and Readability', count: 12 },
            { reach: 'at-line', axis: 'Performance', count: 3 },
            { reach: 'at-line', axis: 'Security Vulnerability', count: 3 },
          ],
        }),
        /category row with no name or no integer count/u,
      ],
      [
        'category rows do not sum to the reach',
        anatomy({
          byReachAndCategory: [
            { reach: 'at-line', axis: 'Code Defect', count: 11 },
            { reach: 'at-line', axis: 'Maintainability and Readability', count: 12 },
            { reach: 'at-line', axis: 'Performance', count: 3 },
            { reach: 'at-line', axis: 'Security Vulnerability', count: 3 },
          ],
        }),
        /at-line category rows sum/u,
      ],
      [
        'seat in an unknown category',
        sample({ rows: [{ ...rows[0], category: 'Nowhere' }, ...rows.slice(1)] }),
        /not an at-line category of this pool/u,
      ],
      [
        'category with no sampled seat',
        sample({
          rows: rows.map((row) => (row.key === 'e' ? { ...row, category: 'Code Defect' } : row)),
        }),
        /has no sampled seat/u,
      ],
    ];
    for (const [name, input, pattern] of cases)
      expect(() => creditCalibrate(input), name).toThrow(pattern);
  });

  it('exposes its version and runs as a CLI with out, check and assert', () => {
    expect(READING_VERSION).toBe('aacr-credit-calibrate-v1');
    const dir = mkdtempSync(join(tmpdir(), 'aacr-credit-calibrate-'));
    const out = join(dir, 'calibration.json');
    const run = (args: string[]) =>
      execFileSync('node', ['scripts/aacr-credit-calibrate.mjs', ...args], { encoding: 'utf8' });

    expect(run(['--price', PRICE, '--anatomy', ANATOMY, '--out', out])).toContain('written');
    expect(read(out)).toEqual(calibrating());
    expect(run(['--price', PRICE, '--anatomy', ANATOMY, '--check', out])).toContain(
      'byte for byte',
    );
    expect(run(['--price', PRICE, '--anatomy', ANATOMY, '--assert', out])).toContain(
      'credit calibrate green',
    );

    writeFileSync(out, `${JSON.stringify({ ...calibrating(), target: 0.9 }, null, 2)}\n`);
    expect(() => run(['--price', PRICE, '--anatomy', ANATOMY, '--check', out])).toThrowError(
      /not the recomputation/u,
    );
    expect(() => run(['--price', PRICE, '--anatomy', ANATOMY, '--assert', out])).toThrowError(
      /failed its own arithmetic/u,
    );
    expect(() => run(['--price', PRICE])).toThrowError(
      /usage: node scripts\/aacr-credit-calibrate\.mjs/u,
    );
  });
});
