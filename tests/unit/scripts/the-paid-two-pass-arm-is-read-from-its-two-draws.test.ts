/**
 * **The paid two-pass arm is read from its two fresh draws under the rule fixed before they ran.** (R-344, §404)
 *
 * The unit suite drives `martian-two-pass-arm.mjs` with synthetic two-pull-request matrices and artifact shapes: the
 * acceptance checks §403 fixed, the budget-7 reading of each draw, the pair's mean and clearing sets, the decision
 * rule, the record builder's input refusals and every tamper the record's assertion refuses.
 */
import { describe, expect, it } from 'vitest';

import {
  DRAWS,
  PRICE,
  PRE_REGISTRATION,
  VERDICTS,
  assertTwoPassArm,
  acceptanceOf,
  decisionOf,
  drawOf,
  twoPassArmRecord,
} from '../../../scripts/martian-two-pass-arm.mjs';

const A = 'https://example.test/org/repo/pull/1';
const B = 'https://example.test/org/repo/pull/2';

const CATEGORIES: Record<string, string[]> = {
  [A]: ['bug', 'bug', 'bug', 'bug', 'bug', 'bug', 'bug', 'bug', 'bug', 'bug', 'bug', 'bug', 'bug'],
  [B]: ['bug', 'bug', 'bug', 'bug', 'bug', 'bug', 'bug', 'bug', 'bug', 'bug', 'bug', 'bug', 'bug'],
};

type Row = { path: string; matches: number[] };

function matrixOf(rowsByPr: Record<string, Row[]>): { prs: Record<string, unknown> } {
  const prs: Record<string, unknown> = {};
  for (const url of [A, B]) {
    prs[url] = {
      goldens: CATEGORIES[url]?.length ?? 0,
      tools: { 'agentix-e': { ranked: false, rows: rowsByPr[url] ?? [] } },
    };
  }
  return { prs };
}

/** One draw that clears both floors: thirteen credits out of thirteen comments on all-26 / Core-26 goldens. */
const CLEAR_ROWS: Row[] = [
  { path: 'src/shared.ts', matches: [0] },
  { path: 'src/a.ts', matches: [1] },
  { path: 'src/b.ts', matches: [2] },
  { path: 'src/c.ts', matches: [3] },
  { path: 'src/d.ts', matches: [4] },
  { path: 'src/e.ts', matches: [5] },
  { path: 'src/f.ts', matches: [6] },
  { path: 'src/g.ts', matches: [7] },
  { path: 'src/h.ts', matches: [8] },
  { path: 'src/i.ts', matches: [9] },
  { path: 'src/j.ts', matches: [10] },
  { path: 'src/k.ts', matches: [11] },
  { path: 'src/l.ts', matches: [12] },
];
const CLEAR_MATRIX = matrixOf({ [A]: CLEAR_ROWS, [B]: [] });
const EMPTY_MATRIX = matrixOf({ [A]: [], [B]: [] });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function harnessOf(overrides: Record<string, unknown> = {}): any {
  return {
    prsScored: 50,
    configuration: {
      agent: 'on',
      agentFold: 'file',
      agentRounds: 4,
      agentDiscovery: 2,
      agentPasses: 2,
      emissionBudget: 7,
    },
    agentArm: {
      options: { passes: 2 },
      counters: {
        modelCalls: 3600,
        toolCalls: 7000,
        readChars: 30_000_000,
        draftsFiled: 700,
        filtered: 8,
        groundingReads: 640,
        checkoutFailures: 0,
        noRepository: 0,
        foldedSites: 120,
        foldedConcerns: 300,
        foldedRemoved: 180,
        discoveryCalls: 100,
        discoveryFiled: 110,
        discoveryCapped: 0,
        passes: 2,
        passDrafts: [340, 360],
      },
    },
    ...overrides,
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function fieldOf(overrides: Record<string, unknown> = {}): any {
  return {
    judge: { model: 'deepseek-chat', unanswered: 0 },
    rows: [{ isOurs: true, candidates: 13, tp: 13, precision: 1, recall: 0.5, f1: 0.6667 }],
    ...overrides,
  };
}

function inputsOf(
  overrides: Record<string, { matrix?: unknown; harness?: unknown; field?: unknown }> = {},
) {
  const inputs: Record<string, { matrix: unknown; harness: unknown; field: unknown }> = {};
  for (const entry of DRAWS) {
    inputs[entry.key] = {
      matrix: CLEAR_MATRIX,
      harness: harnessOf(),
      field: fieldOf(),
      ...overrides[entry.key],
    };
  }
  return inputs;
}

describe('the acceptance checks are the ones §403 fixed before the dispatches', () => {
  const base = acceptanceOf({ harness: harnessOf(), field: fieldOf() });

  it('passes on a conforming two-pass artifact and names every check', () => {
    expect(base.ok).toBe(true);
    expect(base.checks.map((entry) => entry.name)).toEqual([
      'prsScored',
      'checkoutFailures',
      'noRepository',
      'agent',
      'agentFold',
      'agentRounds',
      'agentDiscovery',
      'agentPasses',
      'emissionBudget',
      'optionsPasses',
      'discoveryCalls',
      'judgeUnanswered',
    ]);
    expect(base.checks.every((entry) => entry.ok)).toBe(true);
  });

  const tamper: Array<[string, () => { harness: unknown; field: unknown }]> = [
    ['prsScored', () => ({ harness: harnessOf({ prsScored: 49 }), field: fieldOf() })],
    [
      'checkoutFailures',
      () => ({
        harness: harnessOf({
          agentArm: {
            options: { passes: 2 },
            counters: {
              ...(harnessOf().agentArm as { counters: object }).counters,
              checkoutFailures: 1,
            },
          },
        }),
        field: fieldOf(),
      }),
    ],
    [
      'noRepository',
      () => ({
        harness: harnessOf({
          agentArm: {
            options: { passes: 2 },
            counters: {
              ...(harnessOf().agentArm as { counters: object }).counters,
              noRepository: 1,
            },
          },
        }),
        field: fieldOf(),
      }),
    ],
    [
      'agent',
      () => ({
        harness: harnessOf({
          configuration: { ...(harnessOf().configuration as object), agent: 'off' },
        }),
        field: fieldOf(),
      }),
    ],
    [
      'agentFold',
      () => ({
        harness: harnessOf({
          configuration: { ...(harnessOf().configuration as object), agentFold: 'off' },
        }),
        field: fieldOf(),
      }),
    ],
    [
      'agentRounds',
      () => ({
        harness: harnessOf({
          configuration: { ...(harnessOf().configuration as object), agentRounds: 6 },
        }),
        field: fieldOf(),
      }),
    ],
    [
      'agentDiscovery',
      () => ({
        harness: harnessOf({
          configuration: { ...(harnessOf().configuration as object), agentDiscovery: 0 },
        }),
        field: fieldOf(),
      }),
    ],
    [
      'agentPasses',
      () => ({
        harness: harnessOf({
          configuration: { ...(harnessOf().configuration as object), agentPasses: 1 },
        }),
        field: fieldOf(),
      }),
    ],
    [
      'emissionBudget',
      () => ({
        harness: harnessOf({
          configuration: { ...(harnessOf().configuration as object), emissionBudget: 8 },
        }),
        field: fieldOf(),
      }),
    ],
    [
      'optionsPasses',
      () => ({
        harness: harnessOf({
          agentArm: {
            options: { passes: 1 },
            counters: (harnessOf().agentArm as { counters: object }).counters,
          },
        }),
        field: fieldOf(),
      }),
    ],
    [
      'discoveryCalls',
      () => ({
        harness: harnessOf({
          agentArm: {
            options: { passes: 2 },
            counters: {
              ...(harnessOf().agentArm as { counters: object }).counters,
              discoveryCalls: 49,
            },
          },
        }),
        field: fieldOf(),
      }),
    ],
    [
      'judgeUnanswered',
      () => ({
        harness: harnessOf(),
        field: fieldOf({ judge: { model: 'deepseek-chat', unanswered: 1 } }),
      }),
    ],
  ];

  it.each(tamper)('flips ok to false when %s is off', (name, build) => {
    const outcome = acceptanceOf(build());
    expect(outcome.ok).toBe(false);
    expect(outcome.checks.find((entry) => entry.name === name)?.ok).toBe(false);
  });

  it('refuses artifacts that are not this arm', () => {
    expect(() => acceptanceOf({ harness: {}, field: fieldOf(), key: 'D1' })).toThrow(
      /D1 harness artifact is not a reading-agent arm/u,
    );
    expect(() => acceptanceOf({ harness: harnessOf(), field: {}, key: 'D2' })).toThrow(
      /D2 field record holds no judge/u,
    );
  });
});

describe('a draw read is its budget-7 reading beside its acceptance and counters', () => {
  it('reads the first seven rows at budget 7 and copies the counters in order', () => {
    const draw = drawOf({
      entry: DRAWS[0] as (typeof DRAWS)[number],
      matrix: CLEAR_MATRIX,
      harness: harnessOf(),
      field: fieldOf(),
      categories: CATEGORIES,
    });
    expect(draw.key).toBe('D1');
    expect(draw.reading.comments).toBe(7);
    expect(draw.reading.truePositives).toBe(7);
    expect(draw.reading.f1).toBe(0.4242);
    expect(draw.reading.clearsFloors).toBe(true);
    expect(draw.fieldReading).toEqual({ precision: 1, recall: 0.5, f1: 0.6667, candidates: 13 });
    expect(draw.fieldMatchesReading).toBe(false);
    expect(draw.acceptance.ok).toBe(true);
    expect(draw.counters.passes).toBe(2);
    expect(draw.counters.passDrafts).toEqual([340, 360]);
    expect(draw.counters.checkoutFailures).toBe(0);
  });

  it('refuses a draw missing its matrix, harness or field record', () => {
    const entry = DRAWS[0] as (typeof DRAWS)[number];
    expect(() =>
      drawOf({
        entry,
        matrix: undefined,
        harness: harnessOf(),
        field: fieldOf(),
        categories: CATEGORIES,
      }),
    ).toThrow(/holds no matrix for D1/u);
    expect(() =>
      drawOf({
        entry,
        matrix: CLEAR_MATRIX,
        harness: undefined,
        field: fieldOf(),
        categories: CATEGORIES,
      }),
    ).toThrow(/holds no harness artifact for D1/u);
    expect(() =>
      drawOf({
        entry,
        matrix: CLEAR_MATRIX,
        harness: harnessOf(),
        field: undefined,
        categories: CATEGORIES,
      }),
    ).toThrow(/holds no field record for D1/u);
  });
});

describe('the §403 decision rule: confirmed only when both draws clear both floors and pass acceptance', () => {
  function drawsOf(matrices: [unknown, unknown], harnesses: [unknown, unknown]) {
    return DRAWS.map((entry, at) =>
      drawOf({
        entry,
        matrix: matrices[at],
        harness: harnesses[at],
        field: fieldOf(),
        categories: CATEGORIES,
      }),
    );
  }

  it('confirms a pair of clearing, accepted draws and records the pair mean', () => {
    const record = twoPassArmRecord({
      inputs: inputsOf(),
      categories: CATEGORIES,
    });
    expect(record.decision).toBe(VERDICTS.confirmed);
    expect(record.pair.mean.f1).toBe(0.4242);
    expect(record.pair.mean.coreF1).toBe(0.4242);
    expect(record.pair.mean.comments).toBe(7);
    expect(record.pair.allClear).toBe(true);
    expect(record.pair.allAccepted).toBe(true);
    expect(record.pair.clearing).toEqual({ all: ['D1', 'D2'], core: ['D1', 'D2'] });
    expect(record.price).toEqual(PRICE);
    expect(record.preRegistration).toEqual(PRE_REGISTRATION);
    expect(record.next.verdict).toMatch(/reproduces the \$0 price/u);
  });

  it('refuses when one draw misses either floor even if both pass acceptance', () => {
    const record = twoPassArmRecord({
      inputs: inputsOf({ D2: { matrix: EMPTY_MATRIX } }),
      categories: CATEGORIES,
    });
    expect(record.decision).toBe(VERDICTS.refused);
    expect(record.pair.clearing.all).toEqual(['D1']);
    expect(record.pair.allClear).toBe(false);
    expect(record.pair.allAccepted).toBe(true);
    expect(record.next.change).toMatch(/closes as a default candidate/u);
  });

  it('refuses when both draws clear but one fails an acceptance check', () => {
    const record = twoPassArmRecord({
      inputs: inputsOf({ D1: { harness: harnessOf({ prsScored: 49 }) } }),
      categories: CATEGORIES,
    });
    expect(record.decision).toBe(VERDICTS.refused);
    expect(record.pair.allClear).toBe(true);
    expect(record.pair.allAccepted).toBe(false);
  });

  it('refuses a decision over fewer than two draws', () => {
    expect(() =>
      decisionOf(drawsOf([CLEAR_MATRIX, CLEAR_MATRIX], [harnessOf(), harnessOf()]).slice(0, 1)),
    ).toThrow(/needs 2 fresh draws, received 1/u);
  });
});

describe('the record asserts its own arithmetic and pins', () => {
  const record = twoPassArmRecord({ inputs: inputsOf(), categories: CATEGORIES });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const clone = () => JSON.parse(JSON.stringify(record)) as any;

  it('prints one summary line naming each draw and the decision', () => {
    expect(assertTwoPassArm(record)).toBe(
      'two-pass arm green: D1 0.4242 / 0.4242, D2 0.4242 / 0.4242 -> two-pass-confirmed',
    );
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const tamper: Array<[string, (copy: any) => void, RegExp]> = [
    ['version', (copy) => (copy.version = 'other'), /not a martian-two-pass-arm-v1 record/u],
    ['budget', (copy) => (copy.budget = 8), /emission budget moved/u],
    ['floor', (copy) => (copy.floors.all = 0.4), /floors moved/u],
    ['section', (copy) => (copy.preRegistration.section = 402), /pre-registration section moved/u],
    [
      'commit',
      (copy) => (copy.preRegistration.commit = 'deadbeef'),
      /pre-registration commit moved/u,
    ],
    ['unknown draw', (copy) => (copy.draws[0].key = 'D9'), /unknown draw D9/u],
    ['duplicate draw', (copy) => (copy.draws[1].key = 'D1'), /duplicate draw D1/u],
    ['run pin', (copy) => (copy.draws[0].run = '1'), /D1 pins moved/u],
    ['matrix pin', (copy) => (copy.draws[0].matrix = 'x.json'), /D1 pins moved/u],
    ['harness pin', (copy) => (copy.draws[0].harness = 'x.json'), /D1 pins moved/u],
    ['field pin', (copy) => (copy.draws[0].field = 'x.json'), /D1 pins moved/u],
    ['no comments', (copy) => (copy.draws[0].reading.comments = 0), /D1 counts are not a reading/u],
    [
      'more credits than comments',
      (copy) => (copy.draws[0].reading.truePositives = 99),
      /D1 counts are not a reading/u,
    ],
    ['f1', (copy) => (copy.draws[0].reading.f1 = 0.5), /D1 f1 does not rebuild/u],
    [
      'precision',
      (copy) => (copy.draws[0].reading.precision = 0.5),
      /D1 precision does not rebuild/u,
    ],
    ['recall', (copy) => (copy.draws[0].reading.recall = 0.5), /D1 recall does not rebuild/u],
    ['core f1', (copy) => (copy.draws[0].reading.coreF1 = 0.5), /D1 core f1 does not rebuild/u],
    ['clears', (copy) => (copy.draws[0].reading.clearsFloors = false), /D1 floor claim moved/u],
    [
      'acceptance list',
      (copy) => (copy.draws[0].acceptance.checks = []),
      /D1 holds no acceptance checks/u,
    ],
    [
      'acceptance ok',
      (copy) => (copy.draws[0].acceptance.ok = false),
      /D1 acceptance is not the conjunction of its checks/u,
    ],
    ['missing draw', (copy) => copy.draws.pop(), /expected 2 draws/u],
    ['pair', (copy) => (copy.pair.mean.f1 = 0.5), /pair block does not rebuild/u],
    [
      'decision',
      (copy) => (copy.decision = VERDICTS.refused),
      /decision does not follow the §403 rule/u,
    ],
    ['next', (copy) => (copy.next.verdict = undefined), /names no next step/u],
  ];

  it.each(tamper)('refuses a tampered %s', (_name, mutate, pattern) => {
    const copy = clone();
    mutate(copy);
    expect(() => assertTwoPassArm(copy)).toThrow(pattern);
  });
});
