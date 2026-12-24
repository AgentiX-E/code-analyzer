/**
 * **The claim-rewriting and coverage devices are priced from the emitted comments before either is bought.**
 * (R-339, §394–§395)
 *
 * The unit suite drives `martian-rewrite-price.mjs` with a synthetic two-pull-request corpus: the rewrite reach over
 * the emitted false positives, the near-worded set its rule is read on, the named-only-by-credited and
 * named-only-later accounting, the sibling control and the credited base rate, the coverage class size and its
 * additive table, the two decisions, and the tamper refusals of the committed record's arithmetic and pins.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import type { RewriteRecord } from '../../../scripts/martian-rewrite-price.mjs';
import {
  ADDITIONS,
  BOTH_CLOSED,
  NEAR_SWEEP,
  NEAR_WORDED,
  REWRITE_VERSION,
  VERDICTS,
  assertRewritePrice,
  decisionOf,
  identifierOverlapOf,
  medianOf,
  rewriteAt,
} from '../../../scripts/martian-rewrite-price.mjs';
import { FLOORS } from '../../../scripts/martian-agent-floor.mjs';
import { frequencyOf, siblingByPullRequest } from '../../../scripts/martian-read-side-price.mjs';
import { conversionsNeeded } from '../../../scripts/lib/symbol-anatomy.mjs';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const RECORD_PATH = join(ROOT, 'benchmarks', 'martian-rewrite-price.json');

const A = 'https://example.test/org/repo/pull/1';
const B = 'https://example.test/org/repo/pull/2';

/** Seven slice rows for A, one post-budget row and one later row; one slice row for B naming `betaTwo`. */
const ROWS_A = [
  { i: 0, path: 'src/a.ts', line: 10, matches: [0], text: 'alphaOne leak deltaFour' },
  { i: 1, path: 'src/a.ts', line: 20, matches: [], text: 'betaTwo stale' },
  { i: 2, path: 'src/a.ts', line: 30, matches: [], text: 'gammaThree other' },
  { i: 3, path: 'src/a.ts', line: 40, matches: [], text: 'alphaOne secondary' },
  { i: 4, path: 'src/a.ts', line: 50, matches: [], text: 'filler padding quux' },
  { i: 5, path: 'src/a.ts', line: 60, matches: [], text: 'filler padding other' },
  { i: 6, path: 'src/a.ts', line: 70, matches: [], text: 'filler padding third' },
  { i: 7, path: 'src/a.ts', line: 80, matches: [5], text: 'post budget zetaSix' },
  { i: 8, path: 'src/a.ts', line: 90, matches: [], text: 'etaSeven later' },
];

const ROWS_B = [{ i: 0, path: 'src/b.ts', line: 5, matches: [0], text: 'iotaNine betaTwo leak' }];

const NOTES = new Map<string, string[]>([
  [
    A,
    [
      'alphaOne leak',
      'betaTwo stale',
      'gammaThree silent mask',
      'deltaFour ghost',
      'epsilonFive orphan',
      'zetaSix beyond',
      'etaSeven noise',
    ],
  ],
  [B, ['iotaNine leak']],
]);

const NAMES = new Map<string, Set<string>>([
  [
    A,
    new Set([
      'alphaOne',
      'betaTwo',
      'gammaThree',
      'deltaFour',
      'epsilonFive',
      'zetaSix',
      'etaSeven',
      'thetaEight',
    ]),
  ],
  [B, new Set(['iotaNine'])],
]);

function synthetic() {
  const matrix = {
    prs: {
      [A]: { tools: { 'agentix-e': { rows: ROWS_A } } },
      [B]: { tools: { 'agentix-e': { rows: ROWS_B } } },
    },
  };
  return {
    matrix,
    notes: NOTES,
    names: NAMES,
    frequency: frequencyOf(NOTES),
    siblings: siblingByPullRequest([...NOTES.keys()]),
  };
}

const committed = (): RewriteRecord =>
  JSON.parse(readFileSync(RECORD_PATH, 'utf8')) as RewriteRecord;

type Loose = {
  version: string;
  budget: number;
  thresholds: { nearWorded: number; sweep: number[] };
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
    buckets: {
      credited: number;
      cutByBudget: number;
      namedNotCredited: number;
      neverNamed: number;
    };
    rewrite: {
      named: number;
      reach: number;
      reachShare: number;
      namedByCreditedComments: number;
      namedByLaterRows: number;
      distinctFalsePositives: number;
      nearWorded: number;
      nearWordedShare: number;
      maxSymbolCoverage: number;
      medianSymbolCoverage: number;
      maxIdentifierOverlap: number;
      medianIdentifierOverlap: number;
      wrongPullRequest: { reach: number; denominator: number; uncontrolled: number; rate: number };
      creditedBaseRate: {
        credited: number;
        reach: number;
        reachRate: number;
        nearWorded: number;
        nearWordedShare: number;
      };
      creditsNeeded: { all: number; core: number };
      conversionNeeded: { all: number; core: number };
    };
    coverage: {
      neverNamed: number;
      diffNamed: number;
      diffNamedShare: number;
      diffNames: number;
      namedBySlice: number;
      uncoveredDiffNames: number;
      blindCreditsNeeded: number;
      additions: Array<{ added: number; creditsNeeded: number }>;
      maxAdditionsPayable: number | null;
    };
  }>;
  thresholdSweep: Array<{ nearWorded: number; rewrite: string }>;
  decision: { rewrite: string; coverage: string; overall: string };
  rule: string;
  summary: string;
};

describe('pricing the rewriting and coverage devices', () => {
  it('reads a median and an identifier overlap without a model', () => {
    expect(medianOf([])).toBe(0);
    expect(medianOf([5])).toBe(5);
    expect(medianOf([3, 1, 2])).toBe(2);
    expect(medianOf([0.3333, 0.5])).toBe(0.5);
    expect(identifierOverlapOf([], [])).toBe(0);
    expect(identifierOverlapOf(['a', 'b'], ['b', 'c'])).toBeCloseTo(1 / 3, 6);
    expect(identifierOverlapOf(['a'], ['a'])).toBe(1);
  });

  it('places every golden in its §393 bucket and reads the rewriting reach from the emitted false positives', () => {
    const { matrix, notes, names, frequency, siblings } = synthetic();
    const priced = rewriteAt({ matrix, notes, names, frequency, siblings });
    expect(priced.comments).toBe(8);
    expect(priced.truePositives).toBe(2);
    expect(priced.buckets).toEqual({
      credited: 2,
      cutByBudget: 1,
      namedNotCredited: 4,
      neverNamed: 1,
    });
    expect(priced.rewrite.named).toBe(4);
    expect(priced.rewrite.reach).toBe(2);
    expect(priced.rewrite.reachShare).toBe(0.5);
    expect(priced.rewrite.namedByCreditedComments).toBe(1);
    expect(priced.rewrite.namedByLaterRows).toBe(1);
    expect(priced.rewrite.distinctFalsePositives).toBe(2);
    expect(priced.rewrite.nearWorded).toBe(1);
    expect(priced.rewrite.nearWordedShare).toBe(0.25);
    expect(priced.rewrite.maxSymbolCoverage).toBe(0.5);
    expect(priced.rewrite.medianSymbolCoverage).toBe(0.5);
    expect(priced.rewrite.maxIdentifierOverlap).toBe(1);
    expect(priced.rewrite.medianIdentifierOverlap).toBe(1);
  });

  it('reads the sibling control and the credited base rate beside the reach', () => {
    const { matrix, notes, names, frequency, siblings } = synthetic();
    const priced = rewriteAt({ matrix, notes, names, frequency, siblings });
    expect(priced.rewrite.wrongPullRequest).toEqual({
      reach: 1,
      denominator: 2,
      uncontrolled: 0,
      rate: 0.5,
    });
    expect(priced.rewrite.creditedBaseRate).toEqual({
      credited: 2,
      reach: 1,
      reachRate: 0.5,
      nearWorded: 1,
      nearWordedShare: 0.5,
    });
  });

  it('counts the coverage class from the diff names no emitted comment names and prices its additions', () => {
    const { matrix, notes, names, frequency, siblings } = synthetic();
    const priced = rewriteAt({ matrix, notes, names, frequency, siblings });
    expect(priced.coverage.neverNamed).toBe(1);
    expect(priced.coverage.diffNamed).toBe(1);
    expect(priced.coverage.diffNamedShare).toBe(1);
    expect(priced.coverage.diffNames).toBe(9);
    expect(priced.coverage.namedBySlice).toBe(5);
    expect(priced.coverage.uncoveredDiffNames).toBe(4);
    const blind = conversionsNeeded({
      truePositives: 2,
      emitted: 8 + 4,
      goldens: 173,
      target: FLOORS.all,
    }).replacement;
    expect(priced.coverage.blindCreditsNeeded).toBe(blind);
    expect(priced.coverage.additions.map((row) => row.added)).toEqual([...ADDITIONS]);
    for (const row of priced.coverage.additions)
      expect(row.creditsNeeded).toBe(
        conversionsNeeded({
          truePositives: 2,
          emitted: 8 + row.added,
          goldens: 173,
          target: FLOORS.all,
        }).replacement,
      );
    expect(priced.coverage.maxAdditionsPayable).toBeNull();
  });

  it('opens a device only when every draw clears it, and names the combined verdict', () => {
    const draw = (near: number, blind: number, reachable: number) =>
      ({
        rewrite: { nearWordedShare: near },
        coverage: { blindCreditsNeeded: blind, diffNamed: reachable },
      }) as unknown as Parameters<typeof decisionOf>[0][number];
    expect(decisionOf([draw(0.5, 4, 4), draw(0.5, 2, 8)])).toEqual({
      rewrite: VERDICTS.rewriteOpen,
      coverage: VERDICTS.coverageOpen,
      overall: 'devices-open',
    });
    expect(decisionOf([draw(0.49, 2, 8), draw(0.5, 2, 8)]).rewrite).toBe(VERDICTS.rewriteClosed);
    expect(decisionOf([draw(0.5, 5, 4), draw(0.5, 2, 8)]).coverage).toBe(VERDICTS.coverageClosed);
    expect(decisionOf([draw(0.5, 5, 4), draw(0.5, 9, 2)])).toEqual({
      rewrite: VERDICTS.rewriteOpen,
      coverage: VERDICTS.coverageClosed,
      overall: 'devices-open',
    });
    expect(decisionOf([draw(0, 5, 4), draw(0, 9, 2)]).overall).toBe(BOTH_CLOSED);
    expect(decisionOf([draw(0, 5, 4), draw(0, 9, 2)], 0)).toEqual({
      rewrite: VERDICTS.rewriteOpen,
      coverage: VERDICTS.coverageClosed,
      overall: 'devices-open',
    });
  });

  it('refuses a matrix with no pull requests, a pull request with no rows or a pull request the corpus does not hold', () => {
    const { notes, names, frequency, siblings } = synthetic();
    expect(() => rewriteAt({ matrix: { prs: {} }, notes, names, frequency, siblings })).toThrow(
      'no pull requests',
    );
    expect(() =>
      rewriteAt({
        matrix: { prs: { [A]: { tools: { 'agentix-e': {} } } } },
        notes,
        names,
        frequency,
        siblings,
      }),
    ).toThrow('no agentix-e rows');
    expect(() =>
      rewriteAt({
        matrix: { prs: { [B]: { tools: { 'agentix-e': { rows: [] } } } } },
        notes: new Map(),
        names,
        frequency,
        siblings,
      }),
    ).toThrow('golden corpus does not hold');
  });

  it('asserts the committed record and reads its closed decision', () => {
    const record = committed();
    expect(record.version).toBe(REWRITE_VERSION);
    expect(record.thresholds.nearWorded).toBe(NEAR_WORDED);
    expect(record.thresholds.sweep).toEqual([...NEAR_SWEEP]);
    const line = assertRewritePrice(record);
    expect(line).toContain('R-336 near-worded 2/49 (0.0408)');
    expect(line).toContain('R-337 near-worded 1/62 (0.0161)');
    expect(line).toContain('devices-closed');
    expect(record.decision).toEqual({
      rewrite: VERDICTS.rewriteClosed,
      coverage: VERDICTS.coverageClosed,
      overall: BOTH_CLOSED,
    });
    expect(record.thresholdSweep.every((row) => row.rewrite === VERDICTS.rewriteClosed)).toBe(true);
    expect(record.draws[1]?.rewrite.creditsNeeded).toEqual({ all: 4, core: 2 });
    expect(record.draws[1]?.rewrite.conversionNeeded).toEqual({ all: 0.0833, core: 0.0417 });
    expect(record.draws[1]?.coverage.additions).toContainEqual({ added: 180, creditsNeeded: 38 });
    expect(record.draws[1]?.coverage.maxAdditionsPayable).toBe(180);
    expect(record.draws[0]?.coverage.maxAdditionsPayable).toBe(242);
  });

  it('refuses a tampered record, pin by pin', () => {
    const cases: Array<[string, (record: Loose) => void, RegExp]> = [
      ['version', (r) => (r.version = 'other'), /version is/],
      ['budget', (r) => (r.budget = 5), /record budget is/],
      ['threshold', (r) => (r.thresholds.nearWorded = 0.25), /near-worded threshold moved/],
      ['sweep', (r) => (r.thresholds.sweep = [0.5]), /threshold sweep moved/],
      ['draws', (r) => r.draws.pop(), /does not hold the two draws/],
      ['draw key', (r) => (r.draws[0]!.key = 'R-999'), /draw 0 is not R-336/],
      ['reading', (r) => (r.draws[0]!.reading.comments = 161), /reading moved/],
      ['f1', (r) => (r.draws[0]!.reading.f1 = 0.5), /all F1/],
      ['core', (r) => (r.draws[0]!.reading.coreF1 = 0.5), /Core F1/],
      ['clears', (r) => (r.draws[0]!.reading.clearsFloors = true), /clearsFloors/],
      ['buckets', (r) => (r.draws[0]!.buckets.cutByBudget = 5), /buckets moved/],
      ['bucket sum', (r) => (r.draws[0]!.buckets.neverNamed = 56), /buckets moved/],
      ['reach', (r) => (r.draws[0]!.rewrite.reach = 36), /rewrite census moved/],
      ['near', (r) => (r.draws[0]!.rewrite.nearWorded = 3), /rewrite census moved/],
      [
        'distinct',
        (r) => (r.draws[0]!.rewrite.distinctFalsePositives = 37),
        /rewrite census moved/,
      ],
      [
        'reach share',
        (r) => (r.draws[0]!.rewrite.reachShare = 0.5),
        /reach share does not rebuild/,
      ],
      ['near share', (r) => (r.draws[0]!.rewrite.nearWordedShare = 0.5), /near-worded share/],
      ['coverage', (r) => (r.draws[0]!.rewrite.maxSymbolCoverage = 0.4), /maximum symbol coverage/],
      [
        'wrong control',
        (r) => (r.draws[0]!.rewrite.wrongPullRequest.reach = 1),
        /wrong-pull-request control/,
      ],
      [
        'wrong rate',
        (r) => (r.draws[0]!.rewrite.wrongPullRequest.rate = 0.5),
        /wrong-pull-request rate/,
      ],
      [
        'base',
        (r) => (r.draws[0]!.rewrite.creditedBaseRate.reach = 22),
        /credited base rate moved/,
      ],
      [
        'base reach',
        (r) => (r.draws[0]!.rewrite.creditedBaseRate.reachRate = 0.5),
        /credited reach rate/,
      ],
      [
        'base near',
        (r) => (r.draws[0]!.rewrite.creditedBaseRate.nearWorded = 1),
        /credited base rate moved/,
      ],
      [
        'base near share',
        (r) => (r.draws[0]!.rewrite.creditedBaseRate.nearWordedShare = 1),
        /near-worded share does not rebuild/,
      ],
      ['credits', (r) => (r.draws[0]!.rewrite.creditsNeeded.all = 3), /credits needed moved/],
      [
        'conversion all',
        (r) => (r.draws[0]!.rewrite.conversionNeeded.all = 0.5),
        /all conversion needed/,
      ],
      [
        'conversion core',
        (r) => (r.draws[0]!.rewrite.conversionNeeded.core = 0.5),
        /Core conversion needed/,
      ],
      ['never named', (r) => (r.draws[0]!.coverage.neverNamed = 56), /coverage census moved/],
      ['diff named', (r) => (r.draws[0]!.coverage.diffNamed = 47), /coverage census moved/],
      ['diff names', (r) => (r.draws[0]!.coverage.diffNames = 8918), /coverage census moved/],
      ['named slice', (r) => (r.draws[0]!.coverage.namedBySlice = 899), /coverage census moved/],
      [
        'share',
        (r) => (r.draws[0]!.coverage.diffNamedShare = 0.5),
        /diff-named share does not rebuild/,
      ],
      [
        'uncovered',
        (r) => (r.draws[0]!.coverage.uncoveredDiffNames = 8018),
        /uncovered diff names/,
      ],
      ['blind', (r) => (r.draws[0]!.coverage.blindCreditsNeeded = 1548), /blind credits needed/],
      ['additions', (r) => r.draws[0]!.coverage.additions.pop(), /additions table does not hold/],
      [
        'addition row',
        (r) => (r.draws[0]!.coverage.additions[0]!.added = 5),
        /addition row 0 moved/,
      ],
      [
        'addition credits',
        (r) => (r.draws[0]!.coverage.additions[0]!.creditsNeeded = 9),
        /addition row 4 does not rebuild/,
      ],
      [
        'payable',
        (r) => (r.draws[0]!.coverage.maxAdditionsPayable = 241),
        /maxAdditionsPayable is not the maximum/,
      ],
      [
        'payable zero',
        (r) => (r.draws[0]!.coverage.maxAdditionsPayable = null),
        /maxAdditionsPayable is null/,
      ],
      ['decision', (r) => (r.decision.rewrite = VERDICTS.rewriteOpen), /does not follow the rule/],
      ['overall', (r) => (r.decision.overall = 'devices-open'), /does not follow the rule/],
      ['sweep row', (r) => (r.thresholdSweep[0]!.nearWorded = 0.3), /threshold sweep row 0 moved/],
      [
        'sweep verdict',
        (r) => (r.thresholdSweep[0]!.rewrite = VERDICTS.rewriteOpen),
        /does not follow the rule/,
      ],
    ];
    for (const [name, mutate, expected] of cases) {
      const record = structuredClone(committed()) as unknown as Loose;
      mutate(record);
      expect(() => assertRewritePrice(record as unknown as RewriteRecord), name).toThrow(expected);
    }
  });
});
