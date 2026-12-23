// **Which family of at-line absent goldens can pay the credit bar, and what conversion a device aimed at it needs.**
//
// R-325 priced the bar (`benchmarks/aacr-credit-price.json`): a fold needs 34 credits at no extra comments and one
// comment per at-line absent golden writes 433 and needs 129 of them. The anatomy carries a hand-read sample of forty
// seats, drawn from the at-line absent goldens and stratified by context level. This suite guards the aim:
//
// 1. **The estimate is stratified, not pooled.** Each family's at-line count is `Σ_h N_h · m_h / n_h` over the three
//    context populations and its interval is the strata's own Wilson intervals scaled to those populations.
// 2. **A family-only device pays for its comments**, so its conversion bar is the credits the target asks for at that
//    comment count over the comments it writes - and a family that cannot supply them is marked unreachable.
// 3. **The same-claim arm adds no comments**, so it is priced against the fold's bar instead of a conversion rate.
// 4. **The identities are asserted where a test can reach them**, and the prose is read for the figures it claims.

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  assertCreditAim,
  creditAim,
  ANATOMY_PATH,
  PRICE_PATH,
  READING_VERSION,
} from '../../../scripts/aacr-credit-aim.mjs';
import type { CreditAim, FamilyAim } from '../../../scripts/aacr-credit-aim.mjs';

const PRICE = PRICE_PATH;
const ANATOMY = ANATOMY_PATH;
const READING = 'benchmarks/aacr-credit-aim.json';

const read = (path: string) => JSON.parse(readFileSync(path, 'utf8'));

/** The committed reading, typed, so a test that indexes into it is checked against the shape the artifact has. */
const aiming = () => read(READING) as CreditAim;

const inputs = () => ({
  price: read(PRICE),
  anatomy: read(ANATOMY),
});

/**
 * **A synthetic pool and sample, so the arithmetic can be exercised on values this corpus does not contain.**
 *
 * The committed sample has no unreachable family and its same-claim arm fails the fold bar; a test that read only the
 * artifact would never execute either branch. The synthetic prices target 0.85 on 80 of 100 credits at 100 comments
 * and a 100-golden pool, with three at-line context strata of 10 each and six seats.
 */
function synthetic({
  target = 0.85,
  fold = 5,
  rows = [
    { key: 'a', context: 'Diff Level', family: 'defect', relation: 'different' },
    { key: 'b', context: 'Diff Level', family: 'defect', relation: 'different' },
    { key: 'c', context: 'File Level', family: 'defect', relation: 'different' },
    { key: 'd', context: 'File Level', family: 'convention', relation: 'different' },
    { key: 'e', context: 'Repo Level', family: 'convention', relation: 'different' },
    { key: 'f', context: 'Repo Level', family: 'docs', relation: 'same' },
  ],
  strata = [
    { context: 'Diff Level', size: 2 },
    { context: 'File Level', size: 2 },
    { context: 'Repo Level', size: 2 },
  ],
}: {
  target?: number;
  fold?: number;
  rows?: { key: string; context: string; family: string; relation: string }[];
  strata?: { context: string; size: number }[];
} = {}) {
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
      sample: { size: rows.length, strata, rows },
    },
  };
}

describe('the credit bar names which family can pay it', () => {
  it('recomputes the committed reading from the committed price and anatomy', () => {
    expect(creditAim(inputs())).toEqual(aiming());
  });

  it('prices each family from its stratified estimate and records the families with no seat', () => {
    const reading = aiming();
    expect(reading.version).toBe('aacr-credit-aim-v1');
    expect(reading.rowSet.sample).toBe(40);
    expect(reading.rowSet.atLine).toBe(433);
    expect(reading.foldCreditsRequired).toBe(34);
    expect(reading.population.reduce((sum, row) => sum + row.atLine, 0)).toBe(433);
    expect(reading.population.reduce((sum, row) => sum + row.sampled, 0)).toBe(40);
    expect(reading.aims.map((aim) => aim.family)).toEqual([
      'defect',
      'convention',
      'docs',
      'performance',
    ]);
    expect(reading.unseen).toEqual(['security']);
    expect(reading.sameClaim).toMatchObject({ relation: 'same', seats: 1, creditsRequired: 34 });
    expect(reading.aims.every((aim) => aim.strata.length === 3)).toBe(true);
    expect(
      reading.aims.map((aim) => [
        aim.family,
        aim.estimate,
        aim.low,
        aim.high,
        aim.extraComments,
        aim.creditsRequired,
        aim.reachable,
      ]),
    ).toEqual([
      ['defect', 195.8, 99.6, 300.6, 196, 77, true],
      ['convention', 179.3, 87.6, 287.6, 179, 73, true],
      ['docs', 52.4, 14.7, 162.6, 52, 46, true],
      ['performance', 5.5, 1, 102.4, 6, 36, false],
    ]);
    expect(reading.sameClaim).toMatchObject({
      estimate: 5.5,
      low: 1,
      high: 102.4,
      clearsAtPoint: false,
      clearsAtLow: false,
    });
  });

  it('estimates each family and its bounds by stratum on the synthetic sample', () => {
    const reading = creditAim(synthetic());
    expect(reading.target).toBe(0.85);
    expect(reading.foldCreditsRequired).toBe(5);
    expect(
      reading.aims.map((aim) => [aim.family, aim.estimate, aim.low, aim.high, aim.share]),
    ).toEqual([
      ['defect', 15, 4.4, 25.6, 0.5],
      ['convention', 10, 1.9, 24.7, 0.3333],
      ['docs', 5, 0.9, 22.2, 0.1667],
    ]);
    expect(reading.unseen).toEqual(['performance', 'security']);
  });

  it('prices a reachable family at its own comment count and marks a family that cannot pay it unreachable', () => {
    const reading = creditAim(synthetic());
    const [defect, convention, docs] = reading.aims as FamilyAim[];
    expect(defect).toMatchObject({
      extraComments: 15,
      commentsAfter: 115,
      creditsRequired: 12,
      conversion: 0.8,
      reachable: true,
    });
    expect(convention).toMatchObject({
      extraComments: 10,
      commentsAfter: 110,
      creditsRequired: 10,
      conversion: 1,
      reachable: true,
    });
    expect(docs).toMatchObject({
      extraComments: 5,
      commentsAfter: 105,
      creditsRequired: 8,
      conversion: 1.6,
      reachable: false,
    });
  });

  it('prices the same-claim arm against the fold bar at the point estimate and the lower bound', () => {
    const reading = creditAim(synthetic());
    expect(reading.sameClaim).toMatchObject({
      seats: 1,
      estimate: 5,
      low: 0.9,
      high: 22.2,
      creditsRequired: 5,
      clearsAtPoint: true,
      clearsAtLow: false,
    });
    expect(aiming().sameClaim.clearsAtPoint).toBe(false);
  });

  it('states the aim in the prose it generates, sentence by sentence', () => {
    const reading = creditAim(synthetic());
    expect(reading.why[0]).toContain('0.85');
    expect(reading.why[0]).toContain('100 comments');
    expect(reading.why[0]).toContain('5 credits');
    const docs = reading.why.find((line) => line.startsWith('the docs family holds'));
    expect(docs).toContain('5.0 at-line goldens');
    expect(docs).toContain('8 of them');
    expect(docs).toContain('more credits than the family holds');
    expect(reading.why.at(-1)).toContain('1 same-claim seat among 6 projects to 5.0');
  });

  it('passes its own identities and prints what it aimed at', () => {
    const printed = assertCreditAim(aiming());
    expect(printed).toContain('credit aim green');
    expect(printed).toContain('fold 34 credits');
    expect(assertCreditAim(creditAim(synthetic()))).toContain(
      'credit aim green: bar 0.8500 (fold 5 credits)',
    );
  });

  it('refuses a reading whose arithmetic does not close', () => {
    const base = aiming();
    const first = base.aims[0] as FamilyAim;
    const withAim = (change: Partial<FamilyAim>, at = 0): CreditAim =>
      ({
        ...base,
        aims: base.aims.map((aim, index) => (index === at ? { ...aim, ...change } : aim)),
      }) as CreditAim;
    const cases: [string, CreditAim, RegExp][] = [
      ['wrong version', { ...base, version: 'v0' }, /not this instrument's version/u],
      ['no population', { ...base, population: [] }, /no at-line population table/u],
      [
        'at-line rows denied',
        { ...base, rowSet: { ...base.rowSet, atLine: 1 } },
        /population rows sum/u,
      ],
      [
        'sampled seats denied',
        { ...base, rowSet: { ...base.rowSet, sample: 1 } },
        /sampled seats sum/u,
      ],
      ['incumbent f1 denied', { ...base, incumbent: { ...base.incumbent, f1: 0.41 } }, /not 2·TP/u],
      ['fold bar denied', { ...base, foldCreditsRequired: 35 }, /the fold bar says/u],
      ['no aims', { ...base, aims: [] }, /aims at no family/u],
      [
        'two families share a name',
        {
          ...base,
          aims: [first, { ...first }],
        },
        /share a name/u,
      ],
      [
        'unknown stratum',
        withAim({ strata: [{ context: 'Nowhere', count: 1 }, ...first.strata.slice(1)] }),
        /unknown stratum/u,
      ],
      ['seats denied', withAim({ seats: 1 }), /seats and its strata hold/u],
      ['estimate denied', withAim({ estimate: 1.5 }), /estimate or interval/u],
      ['share denied', withAim({ share: 0.1 }), /share of the reach/u],
      [
        'comment count denied',
        withAim({ extraComments: 1 }),
        /comment count its own estimate denies/u,
      ],
      [
        'comments after denied',
        withAim({ commentsAfter: 1 }),
        /comment count its own shape denies/u,
      ],
      ['credits denied', withAim({ creditsRequired: 1 }), /credits where its own counts/u],
      ['conversion denied', withAim({ conversion: 0.5 }), /conversion its own counts deny/u],
      ['reachability flipped', withAim({ reachable: false }), /marked reachable/u],
      ['not a family', withAim({ family: 'security-free' }), /is not a family/u],
      [
        'family seats do not fill the sample',
        {
          ...base,
          aims: base.aims.slice(0, 1),
        },
        /family seats sum/u,
      ],
      [
        'same-claim bar moved',
        { ...base, sameClaim: { ...base.sameClaim, creditsRequired: 1 } },
        /not the fold bar/u,
      ],
      [
        'same-claim point verdict flipped',
        { ...base, sameClaim: { ...base.sameClaim, clearsAtPoint: !base.sameClaim.clearsAtPoint } },
        /point estimate its own numbers deny/u,
      ],
      [
        'same-claim low verdict flipped',
        { ...base, sameClaim: { ...base.sameClaim, clearsAtLow: !base.sameClaim.clearsAtLow } },
        /lower bound its own numbers deny/u,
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
        'same-claim sentence omits the bar',
        { ...base, why: [...base.why.slice(0, -1), 'nothing about the same claim'] },
        /same-claim sentence does not quote/u,
      ],
    ];
    for (const [name, reading, pattern] of cases)
      expect(() => assertCreditAim(reading), name).toThrow(pattern);
  });

  it('refuses inputs that cannot support an aim', () => {
    const base = synthetic();
    const price = (change: Record<string, unknown>) => ({
      ...base,
      price: { ...base.price, ...change },
    });
    const anatomy = (change: Record<string, unknown>) => ({
      ...base,
      anatomy: { ...base.anatomy, ...change },
    });
    const sample = (change: Record<string, unknown>) => ({
      ...base,
      anatomy: { ...base.anatomy, sample: { ...base.anatomy.sample, ...change } },
    });
    const cases: [string, ReturnType<typeof synthetic>, RegExp][] = [
      [
        'no integer incumbent',
        price({ incumbent: { cut: 'x', emitted: 'many', tp: 1, f1: 0.8 } }),
        /no integer comment/u,
      ],
      ['no target', price({ target: 0 }), /no positive target/u],
      [
        'more credits than comments',
        price({ incumbent: { cut: 'x', emitted: 10, tp: 20, f1: 0.8 } }),
        /credits more goldens/u,
      ],
      ['fold disagrees with the target', price({ fold: { creditsRequired: 6 } }), /fold says 6/u],
      [
        'anatomy of another pool',
        anatomy({ rowSet: { goldens: 99, absent: 30, credited: 69 } }),
        /not about one pool/u,
      ],
      [
        'no integer absent count',
        anatomy({ rowSet: { goldens: 100, absent: 'many', credited: 70 } }),
        /no integer absent count/u,
      ],
      [
        'no at-line reach',
        anatomy({ byReach: [{ name: 'elsewhere-on-file', count: 0 }] }),
        /no at-line reach/u,
      ],
      [
        'at-line count not an integer',
        anatomy({ byReach: [{ name: 'at-line', count: 'all' }] }),
        /at-line reach has no integer count/u,
      ],
      [
        'no at-line context table',
        anatomy({
          byReachAndContext: [{ reach: 'elsewhere-on-file', axis: 'Diff Level', count: 0 }],
        }),
        /no at-line context table/u,
      ],
      [
        'context row with no name',
        anatomy({
          byReachAndContext: [
            { reach: 'at-line', axis: '', count: 10 },
            { reach: 'at-line', axis: 'File Level', count: 10 },
            { reach: 'at-line', axis: 'Repo Level', count: 10 },
          ],
        }),
        /no name or no integer count/u,
      ],
      [
        'context rows do not sum to the reach',
        anatomy({
          byReachAndContext: [
            { reach: 'at-line', axis: 'Diff Level', count: 10 },
            { reach: 'at-line', axis: 'File Level', count: 10 },
            { reach: 'at-line', axis: 'Repo Level', count: 9 },
          ],
        }),
        /at-line context rows sum/u,
      ],
      [
        'sample size disagrees with its rows',
        anatomy({ sample: { ...base.anatomy.sample, size: 5 } }),
        /holds 6/u,
      ],
      [
        'no strata',
        anatomy({ sample: { ...base.anatomy.sample, strata: [] } }),
        /holds no strata/u,
      ],
      [
        'seat in an unknown context',
        sample({
          rows: [
            { key: 'a', context: 'Nowhere', family: 'defect', relation: 'different' },
            ...base.anatomy.sample.rows.slice(1),
          ],
        }),
        /not an at-line context stratum/u,
      ],
      [
        'seat labelled an unknown family',
        sample({
          rows: [
            { key: 'a', context: 'Diff Level', family: 'style', relation: 'different' },
            ...base.anatomy.sample.rows.slice(1),
          ],
        }),
        /is labelled style/u,
      ],
      [
        'seat labelled an unknown relation',
        sample({
          rows: [
            { key: 'a', context: 'Diff Level', family: 'defect', relation: 'near' },
            ...base.anatomy.sample.rows.slice(1),
          ],
        }),
        /has relation near/u,
      ],
      [
        'stratum in an unknown context',
        sample({
          strata: [{ context: 'Nowhere', size: 2 }, ...base.anatomy.sample.strata.slice(1)],
        }),
        /not an at-line context/u,
      ],
      [
        'stratum size disagrees with its seats',
        sample({
          strata: [{ context: 'Diff Level', size: 3 }, ...base.anatomy.sample.strata.slice(1)],
        }),
        /says 3 seats and holds 2/u,
      ],
      [
        'strata do not fill the sample',
        sample({
          strata: [
            { context: 'Diff Level', size: 2 },
            { context: 'File Level', size: 2 },
          ],
        }),
        /not an at-line context|sum to/u,
      ],
      [
        'an at-line stratum with no seat',
        anatomy({
          byReach: [
            { name: 'at-line', count: 31 },
            { name: 'elsewhere-on-file', count: 0 },
          ],
          byReachAndContext: [
            { reach: 'at-line', axis: 'Diff Level', count: 10 },
            { reach: 'at-line', axis: 'File Level', count: 10 },
            { reach: 'at-line', axis: 'Repo Level', count: 10 },
            { reach: 'at-line', axis: 'Whole Repo', count: 1 },
          ],
        }),
        /no sampled seat/u,
      ],
      [
        'a stratum larger than its population',
        anatomy({
          byReach: [
            { name: 'at-line', count: 3 },
            { name: 'elsewhere-on-file', count: 0 },
          ],
          byReachAndContext: [
            { reach: 'at-line', axis: 'Diff Level', count: 1 },
            { reach: 'at-line', axis: 'File Level', count: 1 },
            { reach: 'at-line', axis: 'Repo Level', count: 1 },
          ],
        }),
        /says 2 seats and its at-line population holds 1/u,
      ],
    ];
    for (const [name, input, pattern] of cases)
      expect(() => creditAim(input), name).toThrow(pattern);
  });

  it('exposes its version and runs as a CLI with out, check and assert', () => {
    expect(READING_VERSION).toBe('aacr-credit-aim-v1');
    const dir = mkdtempSync(join(tmpdir(), 'aacr-credit-aim-'));
    const out = join(dir, 'aim.json');
    const run = (args: string[]) =>
      execFileSync('node', ['scripts/aacr-credit-aim.mjs', ...args], { encoding: 'utf8' });

    expect(run(['--price', PRICE, '--anatomy', ANATOMY, '--out', out])).toContain('written');
    expect(read(out)).toEqual(aiming());
    expect(run(['--price', PRICE, '--anatomy', ANATOMY, '--check', out])).toContain(
      'byte for byte',
    );
    expect(run(['--price', PRICE, '--anatomy', ANATOMY, '--assert', out])).toContain(
      'credit aim green',
    );

    writeFileSync(out, `${JSON.stringify({ ...aiming(), target: 0.9 }, null, 2)}\n`);
    expect(() => run(['--price', PRICE, '--anatomy', ANATOMY, '--check', out])).toThrowError(
      /not the recomputation/u,
    );
    expect(() => run(['--price', PRICE, '--anatomy', ANATOMY, '--assert', out])).toThrowError(
      /failed its own arithmetic/u,
    );
    expect(() => run(['--price', PRICE])).toThrowError(
      /usage: node scripts\/aacr-credit-aim\.mjs/u,
    );
  });
});
