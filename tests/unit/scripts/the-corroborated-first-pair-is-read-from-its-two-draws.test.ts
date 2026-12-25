/**
 * **As a researcher, the §407 corroboration-first pair is read from its two draws under the rule fixed before they
 * ran** (R-347, §411).
 *
 * The unit suite drives `martian-two-pass-corroborated.mjs` with synthetic matrices, harness artifacts and field
 * records: the acceptance checks (including the three that say the order was asked for), the arrival-order re-cut,
 * one draw's reading, the confirmed and refused decisions, and every tamper the record assertion refuses.
 */
import { describe, expect, it } from 'vitest';

import {
  BUDGET,
  CORROBORATED_VERSION,
  DRAWS,
  PRE_REGISTRATION,
  VERDICTS,
  acceptanceOf,
  arrivalRecutOf,
  assertTwoPassCorroborated,
  decisionOf,
  drawOf,
  twoPassCorroboratedRecord,
} from '../../../scripts/martian-two-pass-corroborated.mjs';

const A = 'https://example.test/org/repo/pull/1';
const B = 'https://example.test/org/repo/pull/2';

const CATEGORIES: Record<string, string[]> = {
  [A]: ['bug', 'bug', 'bug'],
  [B]: ['bug'],
};

interface RowInput {
  readonly path: string;
  readonly matches: readonly number[];
  readonly agreement?: number;
  readonly arrival?: number;
}

function rowOf(input: RowInput): Record<string, unknown> {
  return {
    path: input.path,
    matches: [...input.matches],
    severityRank: 3,
    score: 0.5,
    arrival: input.arrival ?? 0,
    pathCrowding: null,
    evidence: { agreement: input.agreement ?? 1 },
  };
}

function matrixOf(rowsByPr: Record<string, RowInput[]>): { prs: Record<string, unknown> } {
  const prs: Record<string, unknown> = {};
  for (const url of [A, B]) {
    prs[url] = {
      goldens: CATEGORIES[url]?.length ?? 0,
      tools: { 'agentix-e': { ranked: false, rows: (rowsByPr[url] ?? []).map(rowOf) } },
    };
  }
  return { prs };
}

/** A pre-cap pool of eight rows in A (the eighth cut by the ceiling), three of which credit a golden. */
function clearingMatrix(): { prs: Record<string, unknown> } {
  const empty = (path: string, arrival: number, agreement = 1): RowInput => ({
    path,
    matches: [],
    agreement,
    arrival,
  });
  return matrixOf({
    [A]: [
      { path: 'a0.ts', matches: [0], agreement: 2, arrival: 3 },
      { path: 'a1.ts', matches: [1], agreement: 2, arrival: 4 },
      empty('a2.ts', 5),
      empty('a3.ts', 6),
      empty('a4.ts', 7),
      empty('a5.ts', 8),
      empty('a6.ts', 9),
      { path: 'a7.ts', matches: [2], agreement: 1, arrival: 0 },
    ],
    [B]: [{ path: 'b0.ts', matches: [0], agreement: 1, arrival: 0 }],
  });
}

/** All-empty rows: a draw that clears no floor. */
function emptyMatrix(): { prs: Record<string, unknown> } {
  return matrixOf({
    [A]: [{ path: 'a0.ts', matches: [], agreement: 2, arrival: 0 }],
    [B]: [{ path: 'b0.ts', matches: [], agreement: 1, arrival: 0 }],
  });
}

interface HarnessOverrides {
  prsScored?: number;
  configuration?: Record<string, unknown>;
  options?: Record<string, unknown>;
  counters?: Record<string, unknown>;
}

function harnessOf(overrides: HarnessOverrides = {}): Record<string, unknown> {
  const configuration: Record<string, unknown> = {
    agent: 'on',
    agentFold: 'file',
    agentRounds: 4,
    agentDiscovery: 2,
    agentPasses: 2,
    agentCorroboratedFirst: 'on',
    emissionBudget: BUDGET,
    ...(overrides.configuration as Record<string, unknown> | undefined),
  };
  const options: Record<string, unknown> = {
    passes: 2,
    corroboratedFirst: true,
    ...(overrides.options as Record<string, unknown> | undefined),
  };
  const counters: Record<string, unknown> = {
    checkoutFailures: 0,
    noRepository: 0,
    discoveryCalls: 100,
    modelCalls: 3712,
    toolCalls: 7685,
    readChars: 32759202,
    draftsFiled: 715,
    filtered: 8,
    groundingReads: 540,
    ...(overrides.counters as Record<string, unknown> | undefined),
  };
  return {
    prsScored: overrides.prsScored ?? 50,
    configuration,
    agentArm: { options, counters },
  };
}

interface FieldOverrides {
  judge?: Record<string, unknown>;
  configuration?: Record<string, unknown>;
}

function fieldOf(overrides: FieldOverrides = {}): Record<string, unknown> {
  return {
    judge: { unanswered: 0, ...(overrides.judge as Record<string, unknown> | undefined) },
    configuration: {
      agentCorroboratedFirst: 'on',
      ...(overrides.configuration as Record<string, unknown> | undefined),
    },
    rows: [
      { isOurs: true, precision: 0.375, recall: 0.75, f1: 0.5, candidates: 8 },
      { isOurs: false, precision: 0.3, recall: 0.3, f1: 0.3, candidates: 5 },
    ],
  };
}

const ENTRY = DRAWS[0]!;

describe('the §407 corroboration-first pair is read from its two draws under the rule fixed before they ran', () => {
  it('runs every acceptance check of §407 and requires the order in three places', () => {
    const acceptance = acceptanceOf({ harness: harnessOf(), field: fieldOf(), key: 'D1' });
    expect(acceptance.ok).toBe(true);
    const names = acceptance.checks.map((check) => check.name);
    for (const name of [
      'prsScored',
      'checkoutFailures',
      'noRepository',
      'agent',
      'agentFold',
      'agentRounds',
      'agentDiscovery',
      'agentPasses',
      'agentCorroboratedFirst',
      'fieldCorroboratedFirst',
      'emissionBudget',
      'optionsPasses',
      'optionsCorroboratedFirst',
      'discoveryCalls',
      'judgeUnanswered',
    ])
      expect(names).toContain(name);
    expect(acceptance.checks.every((check) => check.ok)).toBe(true);
  });

  it('refuses a draw that did not ask for the order in the harness, the options or the field record', () => {
    const offHarness = acceptanceOf({
      harness: harnessOf({ configuration: { agentCorroboratedFirst: 'off' } }),
      field: fieldOf(),
      key: 'D1',
    });
    expect(offHarness.ok).toBe(false);
    expect(
      offHarness.checks.find((check) => check.name === 'agentCorroboratedFirst'),
    ).toMatchObject({ ok: false, expected: 'on', actual: 'off' });

    const offOptions = acceptanceOf({
      harness: harnessOf({ options: { corroboratedFirst: false } }),
      field: fieldOf(),
      key: 'D1',
    });
    expect(offOptions.ok).toBe(false);
    expect(
      offOptions.checks.find((check) => check.name === 'optionsCorroboratedFirst'),
    ).toMatchObject({ ok: false, expected: 'true', actual: false });

    const missingField = acceptanceOf({
      harness: harnessOf(),
      field: { judge: { unanswered: 0 }, rows: [] },
      key: 'D1',
    });
    expect(missingField.ok).toBe(false);
    expect(
      missingField.checks.find((check) => check.name === 'fieldCorroboratedFirst'),
    ).toMatchObject({ ok: false, actual: null });
  });

  it('re-cuts the pre-cap pool in arrival order at the same budget and comments', () => {
    const recut = arrivalRecutOf({
      matrix: clearingMatrix(),
      categories: CATEGORIES,
      budget: BUDGET,
    });
    // As-run (slice of the committed corroborated-first order): A keeps 7 rows (2 credits), B keeps 1 (1 credit).
    expect(recut.reading.comments).toBe(8);
    expect(recut.reading.truePositives).toBe(4);
    expect(recut.reading.f1).toBe(0.6667);
    expect(recut.reading.coreF1).toBe(0.6667);
    expect(recut.sameComments).toBe(true);
    expect(recut.deltaTruePositives).toBe(1);
    expect(recut.deltaF1).toBe(0.1667);
    expect(recut.deltaCoreF1).toBe(0.1667);
    expect(recut.reorderedPrs).toBe(1);
    expect(recut.counterfactual).toBe(true);
    expect(recut.note).toBeNull();
  });

  it('says no arrival counterfactual survives when the arm numbered arrival in its emitted order', () => {
    // **What a corroborated-first matrix actually records**: the arm sorted its comments by agreement before the
    // harness numbered `arrival`, so every pull request's rows are non-increasing in agreement with `arrival` 0..n-1.
    // Re-sorting by `arrival` recovers the emitted order; the block names that instead of passing a no-op as a
    // counterfactual, and the §406 re-cut stays the arrival-order counterfactual.
    const emitted = matrixOf({
      [A]: [
        { path: 'a0.ts', matches: [0], agreement: 2, arrival: 0 },
        { path: 'a1.ts', matches: [], agreement: 1, arrival: 1 },
      ],
      [B]: [{ path: 'b0.ts', matches: [], agreement: 1, arrival: 0 }],
    });
    const recut = arrivalRecutOf({ matrix: emitted, categories: CATEGORIES, budget: BUDGET });
    expect(recut.reorderedPrs).toBe(0);
    expect(recut.counterfactual).toBe(false);
    expect(recut.note).toMatch(/numbered in the emitted order/u);
    expect(recut.sameComments).toBe(true);
    expect(recut.deltaTruePositives).toBe(0);
    expect(recut.deltaF1).toBe(0);
    expect(recut.deltaCoreF1).toBe(0);
  });

  it('reads one draw: both profiles, the field row beside it, agreement, cap tax and counters', () => {
    const draw = drawOf({
      entry: ENTRY,
      matrix: clearingMatrix(),
      harness: harnessOf(),
      field: fieldOf(),
      categories: CATEGORIES,
    });
    const reading = draw.reading;
    expect(reading.comments).toBe(8);
    expect(reading.truePositives).toBe(3);
    expect(reading.goldens).toBe(4);
    expect(reading.f1).toBe(0.5);
    expect(reading.coreF1).toBe(0.5);
    expect(reading.precision).toBe(0.375);
    expect(reading.recall).toBe(0.75);
    expect(reading.clearsFloors).toBe(true);
    expect(draw.fieldMatchesReading).toBe(true);
    expect(draw.fieldReading).toEqual({ precision: 0.375, recall: 0.75, f1: 0.5, candidates: 8 });
    expect(draw.agreement).toEqual({ counts: { '1': 7, '2': 2 }, total: 9, atLeastTwo: 2 });
    expect(draw.capTax).toMatchObject({
      preCap: { comments: 9, truePositives: 4 },
      droppedComments: 1,
      droppedCredits: 1,
      prsOverBudget: 1,
      extraRows: 1,
    });
    expect(draw.counters['modelCalls']).toBe(3712);
    expect(draw.acceptance).toMatchObject({ ok: true });
  });

  it('names the pair confirmed only when both draws clear both floors and both pass acceptance', () => {
    const record = twoPassCorroboratedRecord({
      inputs: {
        D1: { matrix: clearingMatrix(), harness: harnessOf(), field: fieldOf() },
        D2: { matrix: clearingMatrix(), harness: harnessOf(), field: fieldOf() },
      },
      categories: CATEGORIES,
    });
    expect(record.version).toBe(CORROBORATED_VERSION);
    expect(record.decision).toBe(VERDICTS.confirmed);
    expect(record.pair).toMatchObject({
      draws: 2,
      mean: { comments: 8, truePositives: 3, f1: 0.5, coreF1: 0.5 },
      clearing: { all: ['D1', 'D2'], core: ['D1', 'D2'] },
      allClear: true,
      allAccepted: true,
    });
    expect(record.preRegistration).toEqual(PRE_REGISTRATION);
    expect(record.next).toMatchObject({
      verdict: 'a fresh pair asked for the order reproduces the §406 price',
    });
    expect(assertTwoPassCorroborated(record)).toContain(VERDICTS.confirmed);
  });

  it('names the pair refused when a floor is missed or an acceptance check fails', () => {
    const missed = twoPassCorroboratedRecord({
      inputs: {
        D1: { matrix: clearingMatrix(), harness: harnessOf(), field: fieldOf() },
        D2: { matrix: emptyMatrix(), harness: harnessOf(), field: fieldOf() },
      },
      categories: CATEGORIES,
    });
    expect(missed.decision).toBe(VERDICTS.refused);
    expect(missed.pair).toMatchObject({ allClear: false, allAccepted: true });

    const unaccepted = twoPassCorroboratedRecord({
      inputs: {
        D1: { matrix: clearingMatrix(), harness: harnessOf(), field: fieldOf() },
        D2: {
          matrix: clearingMatrix(),
          harness: harnessOf({ configuration: { agentCorroboratedFirst: 'off' } }),
          field: fieldOf(),
        },
      },
      categories: CATEGORIES,
    });
    expect(unaccepted.decision).toBe(VERDICTS.refused);
    expect(unaccepted.pair).toMatchObject({ allClear: true, allAccepted: false });
    expect(unaccepted.next).toMatchObject({
      verdict: 'the re-cut price does not reproduce when the arm is asked for it',
    });
  });

  it('refuses an input that is not a reading-agent draw or misses a floor count', () => {
    expect(() =>
      drawOf({
        entry: ENTRY,
        matrix: clearingMatrix(),
        harness: { prsScored: 50 },
        field: fieldOf(),
        categories: CATEGORIES,
      }),
    ).toThrow(/not a reading-agent arm/);
    expect(() =>
      drawOf({
        entry: ENTRY,
        matrix: clearingMatrix(),
        harness: harnessOf(),
        field: { configuration: { agentCorroboratedFirst: 'on' } },
        categories: CATEGORIES,
      }),
    ).toThrow(/holds no judge/);
    expect(() =>
      decisionOf([
        drawOf({
          entry: ENTRY,
          matrix: clearingMatrix(),
          harness: harnessOf(),
          field: fieldOf(),
          categories: CATEGORIES,
        }),
      ]),
    ).toThrow(/needs 2 fresh draws/);
  });

  it('refuses a tampered record: version, pins, arithmetic, acceptance and decision', () => {
    const base = twoPassCorroboratedRecord({
      inputs: {
        D1: { matrix: clearingMatrix(), harness: harnessOf(), field: fieldOf() },
        D2: { matrix: clearingMatrix(), harness: harnessOf(), field: fieldOf() },
      },
      categories: CATEGORIES,
    });
    const tamper = (edit: (copy: Record<string, unknown>) => void): string => {
      const copy = JSON.parse(JSON.stringify(base)) as Record<string, unknown>;
      edit(copy);
      try {
        assertTwoPassCorroborated(copy);
        return 'accepted';
      } catch (error) {
        return (error as Error).message;
      }
    };
    expect(tamper((copy) => (copy['version'] = 'other'))).toMatch(/not a .* record/);
    expect(
      tamper((copy) => {
        (copy['preRegistration'] as Record<string, unknown>)['commit'] = 'deadbeef';
      }),
    ).toBe('the pre-registration commit moved');
    expect(
      tamper((copy) => {
        (copy['draws'] as Record<string, unknown>[])[0]!['run'] = '1';
      }),
    ).toBe('D1 pins moved');
    expect(
      tamper((copy) => {
        ((copy['draws'] as Record<string, unknown>[])[0]!['reading'] as Record<string, unknown>)[
          'f1'
        ] = 0.9;
      }),
    ).toBe('D1 f1 does not rebuild');
    expect(
      tamper((copy) => {
        const draw = (copy['draws'] as Record<string, unknown>[])[0]!;
        const acceptance = draw['acceptance'] as { checks: ReadonlyArray<Record<string, unknown>> };
        (acceptance as { checks: unknown }).checks = acceptance.checks.filter(
          (check) => check['name'] !== 'agentCorroboratedFirst',
        );
      }),
    ).toBe('D1 acceptance does not check agentCorroboratedFirst');
    expect(
      tamper((copy) => {
        (copy['pair'] as Record<string, unknown>)['mean'] = { comments: 0 };
      }),
    ).toBe('the pair block does not rebuild from the draws');
    expect(tamper((copy) => (copy['decision'] = VERDICTS.refused))).toBe(
      'the decision does not follow the §407 rule',
    );
    expect(tamper((copy) => delete copy['next'])).toBe('the record names no next step');
  });
});
