/**
 * **The discovery question is priced from the emitted comments before it is bought.** (R-340, §397)
 *
 * The unit suite drives `martian-discovery-price.mjs` with a synthetic two-pull-request corpus: the addressable
 * never-named population and its distribution over pull requests, the bar table at the registered cap of two claims per
 * pull request, the incumbent-precision rule, the fresh draw's three outcome rows, the reader validations and the
 * tamper refusals of the committed record's arithmetic and pins.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import type { DiscoveryRecord } from '../../../scripts/martian-discovery-price.mjs';
import {
  CAP,
  DISCOVERY_VERSION,
  FRESH_VERDICTS,
  INCUMBENT_MEAN,
  PULL_REQUESTS,
  TABLE,
  VERDICTS,
  assertDiscoveryPrice,
  barAt,
  decisionOf,
  discoveryAt,
  freshOf,
  freshVerdictOf,
} from '../../../scripts/martian-discovery-price.mjs';
import { frequencyOf } from '../../../scripts/martian-read-side-price.mjs';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const RECORD_PATH = join(ROOT, 'benchmarks', 'martian-discovery-price.json');

const A = 'https://example.test/org/repo/pull/1';
const B = 'https://example.test/org/repo/pull/2';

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

const CATEGORIES: Record<string, readonly string[]> = {
  [A]: ['bug', 'bug', 'bug', 'bug', 'bug', 'bug', 'bug'],
  [B]: ['bug'],
};

function syntheticMatrix() {
  return {
    prs: {
      [A]: { tools: { 'agentix-e': { rows: ROWS_A } } },
      [B]: { tools: { 'agentix-e': { rows: ROWS_B } } },
    },
  };
}

const committed = (): DiscoveryRecord =>
  JSON.parse(readFileSync(RECORD_PATH, 'utf8')) as DiscoveryRecord;

/** A fifty-pull-request corpus where every row is credited: the fresh reader's accepted path. */
function freshInputs(overrides: { harness?: any; matrix?: unknown } = {}) {
  const urls: string[] = [];
  const prs: Record<string, unknown> = {};
  const notes = new Map<string, string[]>();
  const names = new Map<string, Set<string>>();
  const categories: Record<string, readonly string[]> = {};
  for (let at = 0; at < PULL_REQUESTS; at += 1) {
    const url = `https://example.test/org/repo/pull/${String(at + 1)}`;
    urls.push(url);
    prs[url] = {
      tools: {
        'agentix-e': {
          rows: [{ i: 0, path: 'src/a.ts', line: 1, matches: [0], text: 'alphaOne leak' }],
        },
      },
    };
    notes.set(url, ['alphaOne leak']);
    names.set(url, new Set(['alphaOne']));
    categories[url] = ['bug'];
  }
  const harness: any = {
    configuration: {
      agent: 'on',
      agentFold: 'file',
      agentRounds: 4,
      emissionBudget: 7,
      agentDiscovery: CAP,
    },
    prsScored: PULL_REQUESTS,
    agentArm: {
      counters: {
        noRepository: 0,
        discoveryCalls: PULL_REQUESTS,
        discoveryFiled: 40,
        discoveryCapped: 2,
        modelCalls: 500,
        draftsFiled: 200,
      },
    },
    generationSpend: { costUsd: 1.05 },
    ...overrides.harness,
  } as any;
  return {
    matrix: overrides.matrix ?? { prs },
    harness,
    field: { judge: { unanswered: 0 } } as any,
    names,
    notes,
    categories,
    run: '1',
    matrixPath: 'benchmarks/fresh.json',
    harnessPath: 'benchmarks/fresh-harness.json',
    fieldPath: 'benchmarks/fresh-field.json',
  };
}

type Loose = {
  version: string;
  budget: number;
  cap: any;
  draws: any[];
  decision: string;
  fresh: any;
};

describe('the discovery bar is the credits the floor asks for divided by the comments a pass would add', () => {
  it('prices an added comment at the all-173 floor', () => {
    // R-337 at budget 7: 165 comments / 62 true positives; adding 10 comments asks 6 credits (0.60), 100 asks 23.
    expect(barAt({ truePositives: 62, emitted: 165, added: 10 })).toEqual({
      added: 10,
      creditsNeeded: 6,
      precisionNeeded: 0.6,
    });
    expect(barAt({ truePositives: 62, emitted: 165, added: 100 })).toEqual({
      added: 100,
      creditsNeeded: 23,
      precisionNeeded: 0.23,
    });
    expect(barAt({ truePositives: 63, emitted: 160, added: 100 })).toEqual({
      added: 100,
      creditsNeeded: 21,
      precisionNeeded: 0.21,
    });
  });

  it('names an empty addition as no precision and a paid bar as zero', () => {
    expect(barAt({ truePositives: 62, emitted: 165, added: 0 }).precisionNeeded).toBeNull();
    // A target the reader already clears needs no added comment to convert.
    expect(barAt({ truePositives: 62, emitted: 165, added: 10, target: 0.1 }).precisionNeeded).toBe(
      0,
    );
  });

  it('prints the table at the registered counts and the draw bar at the cap', () => {
    expect(TABLE).toEqual([10, 20, 50, 100, 150, 200]);
    expect(CAP).toBe(2);
    expect(PULL_REQUESTS).toBe(50);
  });
});

describe('the addressable population is the never-named goldens the diff names, distributed over pull requests', () => {
  it('counts them per pull request and keeps the reading and bucket census', () => {
    const priced = discoveryAt({
      matrix: syntheticMatrix(),
      notes: NOTES,
      names: NAMES,
      frequency: frequencyOf(NOTES),
      categories: CATEGORIES,
    });
    expect(priced.reading.comments).toBe(8);
    expect(priced.reading.truePositives).toBe(2);
    expect(priced.buckets).toEqual({
      credited: 2,
      cutByBudget: 1,
      namedNotCredited: 4,
      neverNamed: 1,
    });
    // `epsilonFive orphan` sits in A, diff-named and named by no row; `etaSeven` is named by a later row.
    expect(priced.addressable).toEqual({
      neverNamedDiffNamed: 1,
      pullRequestsWithAddressable: 1,
      maxPerPullRequest: 1,
      histogram: { '0': 1, '1': 1 },
    });
    expect(priced.incumbentPrecision).toBe(0.25);
    expect(priced.registered).toMatchObject({
      capPerPullRequest: 2,
      pullRequests: 50,
      maxAdded: 100,
    });
    expect(priced.bars).toHaveLength(TABLE.length);
  });

  it('refuses a matrix without rows or a golden the corpus does not hold', () => {
    expect(() =>
      discoveryAt({
        matrix: {},
        notes: NOTES,
        names: NAMES,
        frequency: frequencyOf(NOTES),
        categories: CATEGORIES,
      }),
    ).toThrow(/holds no pull requests/u);
    expect(() =>
      discoveryAt({
        matrix: {
          prs: {
            [A]: { tools: { 'agentix-e': { rows: ROWS_A } } },
            [B]: { tools: { 'agentix-e': { rows: ROWS_B } } },
          },
        },
        notes: new Map([[A, NOTES.get(A) ?? []]]),
        names: NAMES,
        frequency: frequencyOf(NOTES),
        categories: CATEGORIES,
      }),
    ).toThrow(/golden corpus does not hold/u);
    expect(() =>
      discoveryAt({
        matrix: { prs: { [A]: { tools: {} } } },
        notes: NOTES,
        names: NAMES,
        frequency: frequencyOf(NOTES),
        categories: CATEGORIES,
      }),
    ).toThrow(/holds no agentix-e rows/u);
  });
});

describe('the decision rule is the incumbent precision and nothing else', () => {
  const draw = (precisionNeeded: number | null, incumbentPrecision: number) => ({
    registered: {
      capPerPullRequest: CAP,
      pullRequests: PULL_REQUESTS,
      maxAdded: 100,
      creditsNeeded: 0,
      precisionNeeded,
    },
    incumbentPrecision,
  });

  it('opens only when both draws need no more than the reader already achieves', () => {
    expect(decisionOf([draw(0.21, 0.3938), draw(0.23, 0.3758)])).toBe(VERDICTS.open);
    expect(decisionOf([draw(0.3758, 0.3758), draw(0.23, 0.3758)])).toBe(VERDICTS.open);
    expect(decisionOf([draw(0.3759, 0.3758), draw(0.23, 0.3758)])).toBe(VERDICTS.closed);
    expect(decisionOf([draw(0.21, 0.3938), draw(null, 0.3758)])).toBe(VERDICTS.closed);
    expect(decisionOf([])).toBe(VERDICTS.open);
  });

  it('applies the fresh draw’s pre-registered outcome table at its boundaries', () => {
    expect(freshVerdictOf({ f1: 0.3967, coreF1: 0.4008 })).toBe(FRESH_VERDICTS.aboveMean);
    expect(freshVerdictOf({ f1: 0.3966, coreF1: 0.4007 })).toBe(FRESH_VERDICTS.floorClearing);
    expect(freshVerdictOf({ f1: 0.3858, coreF1: 0.3735 })).toBe(FRESH_VERDICTS.floorClearing);
    expect(freshVerdictOf({ f1: 0.3857, coreF1: 0.3735 })).toBe(FRESH_VERDICTS.refused);
    expect(freshVerdictOf({ f1: 0.39, coreF1: 0.3734 })).toBe(FRESH_VERDICTS.refused);
    expect(INCUMBENT_MEAN).toEqual({ all: 0.3966, core: 0.4007 });
  });
});

describe('the committed record holds its arithmetic and pins', () => {
  it('publishes discovery-open, reads the fresh arm above the incumbent mean, and passes its own assertions', () => {
    const record = committed();
    expect(record.version).toBe(DISCOVERY_VERSION);
    expect(record.budget).toBe(7);
    expect(record.cap).toEqual({ perPullRequest: 2, pullRequests: 50, maxAdded: 100 });
    expect(record.decision).toBe(VERDICTS.open);
    expect(record.draws.map((draw) => draw.key)).toEqual(['R-336', 'R-337']);
    expect(record.draws.map((draw) => draw.registered.precisionNeeded)).toEqual([0.21, 0.23]);
    expect(record.draws.map((draw) => draw.incumbentPrecision)).toEqual([0.3938, 0.3758]);
    const fresh = record.fresh as unknown as Record<string, any>;
    expect(fresh).not.toBeNull();
    expect(fresh['run']).toBe('51727874018');
    expect(fresh['verdict']).toBe(FRESH_VERDICTS.aboveMean);
    expect(fresh['reading']).toMatchObject({
      comments: 189,
      truePositives: 76,
      f1: 0.4199,
      coreTruePositives: 72,
      coreF1: 0.415,
    });
    expect(fresh['registered']).toEqual({
      capPerPullRequest: 2,
      pullRequests: 50,
      maxAdded: 100,
      creditsNeeded: 14,
      precisionNeeded: 0.14,
    });
    expect(fresh['counters']).toMatchObject({
      discoveryCalls: 50,
      discoveryFiled: 65,
      discoveryCapped: 0,
    });
    expect(assertDiscoveryPrice(record)).toBe(true);
  });

  it('publishes the repeat draw as refused and passes its own assertions', () => {
    const repeat = JSON.parse(
      readFileSync(join(ROOT, 'benchmarks', 'martian-discovery-repeat.json'), 'utf8'),
    ) as DiscoveryRecord;
    expect(assertDiscoveryPrice(repeat)).toBe(true);
    const fresh = repeat.fresh as unknown as Record<string, any>;
    expect(fresh['run']).toBe('51736170319');
    expect(fresh['verdict']).toBe(FRESH_VERDICTS.refused);
    expect(fresh['reading']).toMatchObject({
      comments: 201,
      truePositives: 68,
      f1: 0.3636,
      coreF1: 0.3677,
    });
    expect(fresh['counters']).toMatchObject({
      discoveryCalls: 50,
      discoveryFiled: 60,
      discoveryCapped: 0,
    });
  });

  it('refuses every tampered pin, bucket, bar, histogram and verdict', () => {
    const cases: Array<[string, (record: Loose) => void, RegExp]> = [
      ['version', (r) => (r.version = 'other'), /is not martian-discovery-price-v1/u],
      ['fresh verdict', (r) => (r.fresh.verdict = FRESH_VERDICTS.refused), /fresh draw verdict/u],
      ['fresh bar', (r) => (r.fresh.registered.creditsNeeded = 99), /fresh draw registered bar/u],
      ['fresh calls', (r) => (r.fresh.counters.discoveryCalls = 49), /one discovery question/u],
      ['budget', (r) => (r.budget = 6), /not read at budget 7/u],
      ['cap', (r) => (r.cap.maxAdded = 50), /not read at the registered cap/u],
      ['draw count', (r) => r.draws.pop(), /both committed draws/u],
      ['unknown draw', (r) => (r.draws[0].key = 'R-999'), /unknown draw/u],
      ['reading', (r) => (r.draws[0].reading.truePositives = 64), /reading is not its pin/u],
      ['f1', (r) => (r.draws[0].reading.f1 = 0.39), /reading is not its pin/u],
      ['buckets', (r) => (r.draws[0].buckets.neverNamed = 56), /buckets are not its pin/u],
      ['addressable', (r) => (r.draws[0].addressable.maxPerPullRequest = 4), /addressable/u],
      [
        'histogram',
        (r) => (r.draws[0].addressable.histogram = { '0': 49 }),
        /fifty pull requests/u,
      ],
      ['incumbent', (r) => (r.draws[0].incumbentPrecision = 0.4), /incumbent precision/u],
      ['bar', (r) => (r.draws[0].bars[0].creditsNeeded = 5), /does not follow from its reading/u],
      ['registered', (r) => (r.draws[0].registered.creditsNeeded = 22), /not its table row/u],
      ['decision', (r) => (r.decision = VERDICTS.closed), /not the rule/u],
      [
        'fresh verdict',
        (r) =>
          (r.fresh = {
            verdict: FRESH_VERDICTS.refused,
            reading: {
              comments: 1,
              truePositives: 1,
              goldens: 173,
              f1: 0.9,
              coreTruePositives: 1,
              coreGoldens: 158,
              coreF1: 0.9,
            },
            registered: { creditsNeeded: 0, precisionNeeded: 0 },
            counters: { discoveryCalls: 50 },
          }),
        /outcome the pre-registered table names/u,
      ],
      [
        'fresh bar',
        (r) =>
          (r.fresh = {
            verdict: FRESH_VERDICTS.aboveMean,
            reading: {
              comments: 1,
              truePositives: 1,
              goldens: 173,
              f1: 0.9,
              coreTruePositives: 1,
              coreGoldens: 158,
              coreF1: 0.9,
            },
            registered: { creditsNeeded: 9, precisionNeeded: 0.1 },
            counters: { discoveryCalls: 50 },
          }),
        /registered bar is not its reading/u,
      ],
      [
        'fresh counters',
        (r) =>
          (r.fresh = {
            verdict: FRESH_VERDICTS.aboveMean,
            reading: {
              comments: 1,
              truePositives: 1,
              goldens: 173,
              f1: 0.9,
              coreTruePositives: 1,
              coreGoldens: 158,
              coreF1: 0.9,
            },
            registered: { creditsNeeded: 52, precisionNeeded: 0.52 },
            counters: { discoveryCalls: 49 },
          }),
        /one discovery question per pull request/u,
      ],
    ];
    for (const [name, mutate, pattern] of cases) {
      const copy = JSON.parse(JSON.stringify(committed())) as Loose;
      mutate(copy);
      expect(() => assertDiscoveryPrice(copy as unknown as DiscoveryRecord), name).toThrow(pattern);
    }
  });
});

describe('the fresh draw is read only when it is the registered arm', () => {
  it('reads a fifty-pull-request fresh draw and classifies it above the incumbent mean', () => {
    const fresh = freshOf(freshInputs());
    expect(fresh.key).toBe('R-340');
    expect(fresh.reading.comments).toBe(50);
    expect(fresh.reading.truePositives).toBe(50);
    expect(fresh.counters.discoveryCalls).toBe(50);
    expect(fresh.counters.discoveryFiled).toBe(40);
    expect(fresh['verdict']).toBe(FRESH_VERDICTS.aboveMean);
    expect(fresh.spendUsd).toBe(1.05);
  });

  const refusals: Array<[string, Record<string, any>, RegExp]> = [
    ['agent off', { configuration: { agent: 'off' } }, /did not run the reading agent/u],
    ['fold off', { configuration: { agentFold: 'off' } }, /did not fold by file/u],
    ['rounds', { configuration: { agentRounds: 6 } }, /four rounds/u],
    ['budget', { configuration: { emissionBudget: 12 } }, /budget 7/u],
    ['discovery', { configuration: { agentDiscovery: 1 } }, /registered discovery cap/u],
    ['scored', { prsScored: 49 }, /fifty pull requests/u],
  ];

  it('refuses a harness record that is not the registered arm', () => {
    for (const [name, patch, pattern] of refusals) {
      const base = {
        agent: 'on',
        agentFold: 'file',
        agentRounds: 4,
        emissionBudget: 7,
        agentDiscovery: CAP,
      };
      const harness: any = {
        configuration: { ...base, ...(patch['configuration'] as Record<string, unknown>) },
        prsScored: patch['prsScored'] ?? PULL_REQUESTS,
        agentArm: { counters: { noRepository: 0, discoveryCalls: PULL_REQUESTS } },
        generationSpend: { costUsd: 0 },
      };
      expect(() => freshOf(freshInputs({ harness })), name).toThrow(pattern);
    }
  });

  it('refuses a run that could not read a repository or asked fewer questions than pull requests', () => {
    const noRepo = freshInputs();
    (noRepo.harness.agentArm.counters as Record<string, number>)['noRepository'] = 2;
    expect(() => freshOf(noRepo)).toThrow(/could not read a repository/u);
    const fewer = freshInputs();
    (fewer.harness.agentArm.counters as Record<string, number>)['discoveryCalls'] = 49;
    expect(() => freshOf(fewer)).toThrow(/one discovery question per pull request/u);
  });
});
