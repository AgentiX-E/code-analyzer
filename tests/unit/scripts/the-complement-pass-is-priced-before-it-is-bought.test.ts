// @code-analyzer — the at-line complement pass is priced before it is bought
//
// **The bar is arithmetic on two committed files**: the record names how many pull-request/file pairs already carry a
// finding (one call each), and the credit aim names the at-line credits the promotion rule needs. The assertions below
// recompute the committed artifact and refuse a record whose conversion or call arithmetic was edited.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import {
  READING_VERSION,
  assertComplementPrice,
  callPopulation,
  complementPrice,
  familyBars,
} from '../../../scripts/aacr-complement-price.mjs';

const read = (path: string) => JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;

const record = () => ({
  pulls: {
    'https://github.com/o/r/pull/1': {
      detail: [{ path: 'src/a.ts' }, { path: 'src/a.ts' }, { path: 'src/b.ts' }],
    },
    'https://github.com/o/r/pull/2': { detail: [] },
    'https://github.com/o/r/pull/3': { detail: [{ path: 'src/c.ts' }] },
  },
});

const aim = () => ({
  rowSet: { atLine: 20 },
  aims: [
    { family: 'defect', extraComments: 10, creditsRequired: 4, conversion: 0.4, reachable: true },
    {
      family: 'performance',
      extraComments: 2,
      creditsRequired: 3,
      conversion: 1.5,
      reachable: false,
    },
  ],
});

const price = () => ({
  shapes: [
    { label: 'fold', creditsRequired: 2 },
    { label: 'one-comment-per-at-line', creditsRequired: 6 },
  ],
});

describe('the complement pass price', () => {
  it('counts distinct commented files rather than findings or pull requests', () => {
    expect(callPopulation(record())).toEqual({
      pullRequests: 3,
      commentedPullRequests: 2,
      commentedFiles: 3,
      findings: 4,
    });
  });

  it('audits a record entry with no detail array rather than treating it as a finding', () => {
    const sparse = { pulls: { u: { detail: [{ path: 'a' }] }, v: {} } };
    expect(callPopulation(sparse).findings).toBe(1);
    expect(callPopulation(sparse).commentedFiles).toBe(1);
  });

  it('reads family bars from the aim rows', () => {
    const bars = familyBars(aim());
    expect(bars).toHaveLength(2);
    expect(bars[0]).toMatchObject({ family: 'defect', comments: 10, creditsRequired: 4 });
    expect(bars[1]?.reachable).toBe(false);
  });

  it('prices the pass at credits over calls and at-line comments', () => {
    const reading = complementPrice(record(), aim(), price());
    expect(reading.version).toBe(READING_VERSION);
    expect(reading.atLine).toBe(20);
    expect(reading.creditsRequired).toBe(6);
    expect(reading.conversionRequired).toBeCloseTo(0.3);
    expect(reading.creditsPerCallRequired).toBeCloseTo(2);
    expect(reading.families).toHaveLength(2);
  });

  it('refuses an aim with no at-line credit requirement', () => {
    expect(() => complementPrice(record(), aim(), { shapes: [] })).toThrow(
      /no positive at-line credit/,
    );
  });

  it('refuses an aim with no at-line population', () => {
    expect(() => complementPrice(record(), { ...aim(), rowSet: {} }, price())).toThrow(
      /no at-line population/,
    );
  });

  it('refuses a record with no commented file', () => {
    expect(() => complementPrice({ pulls: {} }, aim(), price())).toThrow(/no commented file/);
  });

  it('asserts the identities and returns the printed reading', () => {
    const reading = complementPrice(record(), aim(), price());
    expect(assertComplementPrice(reading)).toContain('6 credits over 3 calls');
  });

  it('refuses a tampered conversion, call price, family row or empty row set', () => {
    const reading = complementPrice(record(), aim(), price());
    expect(() => assertComplementPrice({ ...reading, conversionRequired: 0.9 })).toThrow(
      /conversionRequired/,
    );
    expect(() => assertComplementPrice({ ...reading, creditsPerCallRequired: 0.1 })).toThrow(
      /creditsPerCallRequired/,
    );
    expect(() => assertComplementPrice({ ...reading, families: [] })).toThrow(/no family bars/);
    expect(() =>
      assertComplementPrice({
        ...reading,
        families: [{ family: 'x', comments: 0, creditsRequired: 1, conversion: 1 }],
      }),
    ).toThrow(/no comments/);
    expect(() =>
      assertComplementPrice({
        ...reading,
        families: [{ family: 'x', comments: 10, creditsRequired: 4, conversion: 0.9 }],
      }),
    ).toThrow(/conversion is not/);
    expect(() => assertComplementPrice({ ...reading, rowSet: { commentedFiles: 0 } })).toThrow(
      /no commented-file population/,
    );
    expect(() => assertComplementPrice({ ...reading, atLine: 0 })).toThrow(/no at-line population/);
    expect(() => assertComplementPrice({ ...reading, creditsRequired: 0 })).toThrow(
      /no credit requirement/,
    );
  });

  it('recomputes the committed artifact from the committed inputs', () => {
    const committed = read('benchmarks/aacr-complement-price.json');
    const recomputed = complementPrice(
      read('benchmarks/aacr/competitor-baseline.json') as never,
      read('benchmarks/aacr-credit-aim.json'),
      read('benchmarks/aacr-credit-price.json'),
    );
    expect(committed).toEqual(JSON.parse(JSON.stringify(recomputed)));
    expect(committed['rowSet']).toMatchObject({ commentedFiles: 775, findings: 1816 });
  });
});
