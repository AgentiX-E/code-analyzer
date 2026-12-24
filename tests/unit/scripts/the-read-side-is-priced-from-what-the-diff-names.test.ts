/**
 * **The read-side device is priced from what the project's own diff names before it is bought.** (R-338, §392)
 *
 * The unit suite drives `martian-read-side-price.mjs` with a synthetic two-pull-request corpus: token frequency over
 * the answer key, the sibling control, the credited/missed census with its three missed buckets, the decision rule, and
 * the tamper refusals of the committed record's arithmetic and pins.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import type { ReadSideRecord } from '../../../scripts/martian-read-side-price.mjs';
import {
  DECISIONS,
  PRIMARY_CAP,
  READING_VERSION,
  THRESHOLD,
  assertReadSide,
  decisionOf,
  frequencyOf,
  readSideAt,
  repositoryOf,
  siblingByPullRequest,
} from '../../../scripts/martian-read-side-price.mjs';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const RECORD_PATH = join(ROOT, 'benchmarks', 'martian-read-side-price.json');

const A = 'https://example.test/org/repo/pull/1';
const B = 'https://example.test/org/repo/pull/2';
const LONE = 'https://example.test/other/repo/pull/9';

/** Seven slice rows for A (row 0 credits golden 0, rows 1..6 name `alphaOne`) plus a row past the budget. */
const ROWS_A = [
  { matches: [0], text: 'alphaOne leak' },
  { matches: [], text: 'alphaOne leak' },
  { matches: [], text: 'alphaOne leak' },
  { matches: [], text: 'alphaOne leak' },
  { matches: [], text: 'alphaOne leak' },
  { matches: [], text: 'alphaOne leak' },
  { matches: [], text: 'alphaOne leak' },
  { matches: [1], text: 'betaTwo crash' },
];

const ROWS_B = [{ matches: [0], text: 'gammaThree stale' }];

function synthetic() {
  const matrix = {
    prs: {
      [A]: { tools: { 'agentix-e': { rows: ROWS_A } } },
      [B]: { tools: { 'agentix-e': { rows: ROWS_B } } },
    },
  };
  const notes = new Map<string, string[]>([
    [A, ['the `alphaOne` leak', 'betaTwo crash', 'epsilonFive race', 'alphaOne silent catch']],
    [B, ['gammaThree stale']],
  ]);
  const names = new Map<string, Set<string>>([
    [A, new Set(['alphaOne', 'helperX'])],
    [B, new Set(['gammaThree'])],
  ]);
  const frequency = frequencyOf(notes);
  return { matrix, notes, names, frequency };
}

function committed(): ReadSideRecord {
  return JSON.parse(readFileSync(RECORD_PATH, 'utf8')) as ReadSideRecord;
}

type Loose = {
  version: string;
  budget: number;
  caps: { sweep: number[]; primary: number; threshold: number };
  draws: Array<{
    key: string;
    run: string;
    matrix: string;
    reading: {
      comments: number;
      truePositives: number;
      goldens: number;
      f1: number;
      coreTruePositives: number;
      coreGoldens: number;
      coreF1: number;
      clearsFloors: boolean;
    };
    credited: { n: number; diffNamed: number; rate: number };
    missed: { n: number; diffNamed: number; rate: number };
    wrongPullRequest: {
      diffNamed: number;
      denominator: number;
      uncontrolled: number;
      rate: number;
    };
    buckets: { cutByBudget: number; namedNotCredited: number; neverNamed: number };
    sweep: Array<{
      cap: number;
      creditedDiffNamed: number;
      creditedRate: number;
      missedDiffNamed: number;
      missedRate: number;
      wrongDiffNamed: number;
      wrongDenominator: number;
      wrongRate: number;
    }>;
    prize: {
      all: { replacement: number; additive: number };
      core: { replacement: number; additive: number };
    };
  }>;
  decision: string;
  rule: string;
  summary: string;
};

describe('pricing the read-side context selection', () => {
  it('counts token frequency over the answer key per pull request', () => {
    const frequency = frequencyOf(
      new Map([
        [A, ['alphaOne betaTwo', 'alphaOne gammaThree']],
        [B, ['betaTwo deltaFour']],
      ]),
    );
    expect(frequency.get('alphaOne')).toBe(1);
    expect(frequency.get('betaTwo')).toBe(2);
    expect(frequency.get('deltaFour')).toBe(1);
    expect(frequency.get('missing')).toBeUndefined();
  });

  it('names repositories and pairs each pull request with its sorted sibling in the same repository', () => {
    expect(repositoryOf(A)).toBe('org/repo');
    expect(repositoryOf(LONE)).toBe('other/repo');
    expect(repositoryOf('not a url')).toBe('');
    const siblings = siblingByPullRequest([A, B, LONE]);
    expect(siblings.get(A)).toBe(B);
    expect(siblings.get(B)).toBe(A);
    expect(siblings.has(LONE)).toBe(false);
  });

  it('reads the credited and missed census, the wrong-pull-request control and the three missed buckets', () => {
    const { matrix, notes, names, frequency } = synthetic();
    const census = readSideAt({ matrix, notes, names, frequency, cap: PRIMARY_CAP });
    expect(census.credited).toBe(2);
    expect(census.creditedDiffNamed).toBe(2);
    expect(census.creditedRate).toBe(1);
    expect(census.missed).toBe(3);
    expect(census.missedDiffNamed).toBe(1);
    expect(census.missedRate).toBeCloseTo(1 / 3, 3);
    expect(census.wrongDiffNamed).toBe(0);
    expect(census.wrongDenominator).toBe(3);
    expect(census.wrongUncontrolled).toBe(0);
    expect(census.wrongRate).toBe(0);
    expect(census.cutByBudget).toBe(1);
    expect(census.namedNotCredited).toBe(1);
    expect(census.neverNamed).toBe(1);
  });

  it('counts a missed golden whose pull request has no sibling as uncontrolled rather than as a wrong pull request', () => {
    const { names, frequency } = synthetic();
    const lone = {
      prs: {
        [LONE]: { tools: { 'agentix-e': { rows: [{ matches: [], text: 'alphaOne leak' }] } } },
      },
    };
    const loneNotes = new Map([[LONE, ['alphaOne leak']]]);
    const census = readSideAt({ matrix: lone, notes: loneNotes, names, frequency });
    expect(census.missed).toBe(1);
    expect(census.wrongUncontrolled).toBe(1);
    expect(census.wrongDenominator).toBe(0);
    expect(census.wrongRate).toBe(0);
    expect(census.namedNotCredited).toBe(0);
    expect(census.neverNamed).toBe(1);
  });

  it('refuses a matrix with no pull requests, a pull request with no rows or a pull request the corpus does not hold', () => {
    const { notes, names, frequency } = synthetic();
    expect(() => readSideAt({ matrix: { prs: {} }, notes, names, frequency })).toThrow(
      'no pull requests',
    );
    expect(() =>
      readSideAt({
        matrix: { prs: { [A]: { tools: { 'agentix-e': {} } } } },
        notes,
        names,
        frequency,
      }),
    ).toThrow('no agentix-e rows');
    expect(() =>
      readSideAt({
        matrix: { prs: { [LONE]: { tools: { 'agentix-e': { rows: [] } } } } },
        notes,
        names,
        frequency,
      }),
    ).toThrow('golden corpus does not hold');
  });

  it('closes the read-side device only when every draw clears the threshold', () => {
    const draw = (rate: number) =>
      ({ missed: { rate } }) as unknown as Parameters<typeof decisionOf>[0][number];
    expect(decisionOf([draw(0.92), draw(0.94)])).toBe(DECISIONS.closed);
    expect(decisionOf([draw(THRESHOLD), draw(1)])).toBe(DECISIONS.closed);
    expect(decisionOf([draw(0.79), draw(0.94)])).toBe(DECISIONS.open);
    expect(decisionOf([draw(0.92), draw(0.5)])).toBe(DECISIONS.open);
  });

  it('asserts the committed record and reads its decision', () => {
    const line = assertReadSide(committed());
    expect(line).toContain('R-336 101/110 diff-named (0.9182)');
    expect(line).toContain('R-337 104/111 diff-named (0.9369)');
    expect(line).toContain(
      READING_VERSION === 'martian-read-side-price-v1' ? 'read-side-closed' : '',
    );
  });

  it('refuses a tampered record, pin by pin', () => {
    const cases: Array<[string, (record: Loose) => void, RegExp]> = [
      ['version', (r) => (r.version = 'other'), /version is/],
      ['budget', (r) => (r.budget = 5), /record budget is/],
      ['primary cap', (r) => (r.caps.primary = 2), /primary cap moved/],
      ['threshold', (r) => (r.caps.threshold = 0.5), /threshold moved/],
      ['sweep', (r) => (r.caps.sweep = [1, 2]), /cap sweep moved/],
      ['draws', (r) => r.draws.pop(), /does not hold the two draws/],
      ['draw key', (r) => (r.draws[0]!.key = 'R-999'), /draw 0 is not R-336/],
      ['reading', (r) => (r.draws[0]!.reading.comments = 161), /reading moved/],
      ['f1', (r) => (r.draws[0]!.reading.f1 = 0.5), /all F1/],
      ['core', (r) => (r.draws[0]!.reading.coreF1 = 0.5), /Core F1/],
      ['clears', (r) => (r.draws[0]!.reading.clearsFloors = true), /clearsFloors/],
      ['sum', (r) => (r.draws[0]!.credited.n = 64), /do not sum to the goldens/],
      ['credited', (r) => (r.draws[0]!.credited.diffNamed = 58), /credited census moved/],
      ['missed', (r) => (r.draws[0]!.missed.diffNamed = 102), /missed census moved/],
      ['missed rate', (r) => (r.draws[0]!.missed.rate = 0.5), /missed rate does not rebuild/],
      ['credited rate', (r) => (r.draws[0]!.credited.rate = 0.5), /credited rate does not rebuild/],
      [
        'wrong control',
        (r) => (r.draws[0]!.wrongPullRequest.diffNamed = 1),
        /wrong-pull-request control/,
      ],
      ['wrong rate', (r) => (r.draws[0]!.wrongPullRequest.rate = 0.5), /wrong-pull-request rate/],
      ['buckets', (r) => (r.draws[0]!.buckets.cutByBudget = 5), /buckets moved/],
      ['sweep length', (r) => r.draws[0]!.sweep.pop(), /sweep does not hold/],
      ['sweep cap', (r) => (r.draws[0]!.sweep[0]!.cap = 2), /sweep cap 0 moved/],
      [
        'sweep missed',
        (r) => (r.draws[0]!.sweep[0]!.missedDiffNamed = 5),
        /sweep cap 1 missed rate/,
      ],
      [
        'sweep credited',
        (r) => (r.draws[0]!.sweep[0]!.creditedDiffNamed = 5),
        /sweep cap 1 credited rate/,
      ],
      ['sweep wrong', (r) => (r.draws[0]!.sweep[0]!.wrongDiffNamed = 5), /sweep cap 1 wrong rate/],
      [
        'primary row',
        (r) => {
          r.draws[0]!.sweep[0]!.missedDiffNamed = 103;
          r.draws[0]!.sweep[0]!.missedRate = 0.9364;
        },
        /primary sweep row disagrees/,
      ],
      ['prize', (r) => (r.draws[0]!.prize.all.replacement = 9), /prize does not rebuild/],
      ['decision', (r) => (r.decision = DECISIONS.open), /does not follow the rule/],
    ];
    for (const [name, mutate, expected] of cases) {
      const record = structuredClone(committed()) as unknown as Loose;
      mutate(record);
      expect(() => assertReadSide(record as unknown as ReadSideRecord), name).toThrow(expected);
    }
  });
});
