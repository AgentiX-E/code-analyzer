// **A cut the pool prefers is not a cut that may ship, and the rule that decides is a file.**
//
// §266 published eighty cuts of one run's verdicts and sorted them by the figure they publish, so the best cut sits at the
// top of a table and a reader's eye does the promoting. `promotion-rule.json` is the repository's own answer to *may a
// challenger replace the shipped configuration*, and until this suite it had only ever been applied to arms that cost a
// run each. This suite guards the application:
//
// 1. **The incumbent is the cut that ships** and is not offered as a challenger to itself.
// 2. **The bar is read from the rule**, so a test can move it and watch the verdicts move with it - a bar typed into the
//    script would have been a second copy of the acceptance criteria.
// 3. **The refusal is a consequence and not a sentence**: `exhausted` is checked against the emptiness of the admissible
//    list, and a file that says "closed" over a row that clears the bar is refused.
// 4. **The shortfall is stated in goldens**, because `2·TP/(C+G)` is the shortest form of F1 and `TP` is the only term a
//    device can move.

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  admissibility,
  assertAdmissibility,
  READING_VERSION,
  RULE_PATH,
} from '../../../scripts/aacr-cut-admissibility.mjs';
import type { CutAdmissibility } from '../../../scripts/aacr-cut-admissibility.mjs';

const POINT = 'benchmarks/aacr-pool-operating-point.json';
const READING = 'benchmarks/aacr-cut-admissibility.json';

const read = (path: string) => JSON.parse(readFileSync(path, 'utf8'));

/** The committed reading, typed, so a test that indexes into it is checked against the shape the artifact has. */
const verdicts = () => read(READING) as CutAdmissibility;

const inputs = () => ({ operatingPoint: read(POINT), rule: read(RULE_PATH) });

/**
 * **A synthetic operating point, so the guards can be exercised on values this corpus does not contain.**
 *
 * The committed sweep clears neither the resolution nor any floor, which means the guard branches of the rule have no row
 * to run on. A test that only read the artifact would assert the refusal and never execute the acceptance.
 */
function synthetic({
  shippedF1 = 0.4,
  challenger = { f1: 0.44, precision: 0.45, recall: 0.4 },
  rowSet = { pullRequests: 100, goldens: 800, findings: 1000 },
} = {}) {
  const point = (f1: number, precision: number, recall: number, cut: string) => ({
    cut,
    emitted: 1000,
    tp: 400,
    precision,
    recall,
    f1,
  });
  return {
    rowSet,
    shipped: point(shippedF1, 0.5, 0.34, 'drop:test+budget:12'),
    sweep: [point(challenger.f1, challenger.precision, challenger.recall, 'budget:20')],
    choice: { folds: 1, majorityCut: 'budget:20', majorityFolds: 1, honest: { f1: 0.41 } },
  };
}

describe('the rule the repository already wrote down decides which cuts may ship', () => {
  it('recomputes the committed verdicts from the operating point and the rule', () => {
    expect(admissibility(inputs())).toEqual(verdicts());
  });

  it('defends the shipped cut and does not offer it as a challenger to itself', () => {
    const reading = verdicts();
    expect(reading.incumbent.cut).toBe('drop:test+drop-path:test+budget:12');
    expect(reading.verdicts.map((verdict) => verdict.cut)).not.toContain(reading.incumbent.cut);
    // The sweep holds eighty cuts and one of them is the incumbent, so seventy-nine are judged.
    expect(reading.verdicts).toHaveLength(read(POINT).sweep.length - 1);
  });

  it('finds no admissible cut, and the exhaustion is the emptiness of the list rather than a sentence', () => {
    const reading = verdicts();
    expect(reading.admissible).toEqual([]);
    expect(reading.exhausted).toBe(true);
    expect(reading.best.cut).toBe('drop:test+drop-path:test+budget:20');
    expect(reading.best.delta).toBeLessThan(reading.resolution);
    expect(reading.best.shortfall).toBeCloseTo(reading.resolution - reading.best.delta, 4);
  });

  it('states the shortfall in goldens, which is the only term a producer can move', () => {
    const reading = verdicts();
    const best = reading.verdicts[0]!;
    const target = reading.incumbent.f1 + reading.resolution;
    const needed = Math.ceil((target * (best.emitted + reading.rowSet.goldens)) / 2) - best.tp;
    expect(best.goldensShortOfBar).toBe(Math.max(0, needed));
    // **The number the next device has to beat**, quoted so a round that buys something cheaper can be refused.
    expect(best.goldensShortOfBar).toBeGreaterThan(0);
  });

  it('publishes the held-out figure as a second reading of the same question, not as a candidate', () => {
    const reading = verdicts();
    expect(reading.honest?.cut).toBe(read(POINT).choice.majorityCut);
    expect(reading.honest?.f1).toBe(read(POINT).choice.honest.f1);
    expect(reading.honest?.delta).toBeCloseTo(reading.honest!.f1 - reading.incumbent.f1, 4);
    // The procedure's own figure is also inside the resolution, so neither reading of the sweep is promotable.
    expect(reading.honest!.delta).toBeLessThan(reading.resolution);
  });

  it('refuses to judge the upper bound, and says why in the file', () => {
    const reading = verdicts();
    expect(reading.excluded.map((entry) => entry.field)).toEqual(['unionCredit']);
    expect(reading.excluded[0]?.why).toMatch(/upper bound/);
  });
});

describe('the bar is read from the rule, so changing the rule changes the verdicts', () => {
  it('accepts a challenger that clears every floor of the rule', () => {
    const { rule } = inputs();
    const reading = admissibility({ operatingPoint: synthetic(), rule });
    expect(reading.admissible).toEqual(['budget:20']);
    expect(reading.exhausted).toBe(false);
    expect(reading.verdicts[0]?.passesResolution).toBe(true);
    expect(reading.verdicts[0]?.passesGuards).toBe(true);
  });

  it('refuses a challenger below the precision floor even when its F1 clears the resolution', () => {
    const { rule } = inputs();
    const reading = admissibility({
      operatingPoint: synthetic({ challenger: { f1: 0.46, precision: 0.19, recall: 0.45 } }),
      rule,
    });
    const verdict = reading.verdicts[0]!;
    expect(verdict.passesResolution).toBe(true);
    expect(verdict.passesGuards).toBe(false);
    expect(verdict.admissible).toBe(false);
    // The promotion is refused for a reason the rule names, so the record can say which floor it missed.
    expect(rule.guards.precision).toBe(0.2);
  });

  it('refuses a challenger below the recall floor even when its F1 clears the resolution', () => {
    const { rule } = inputs();
    const reading = admissibility({
      operatingPoint: synthetic({ challenger: { f1: 0.46, precision: 0.5, recall: 0.14 } }),
      rule,
    });
    expect(reading.verdicts[0]?.passesGuards).toBe(false);
    expect(reading.verdicts[0]?.admissible).toBe(false);
  });

  it('refuses every challenger when the row set is below the rule minimum sample', () => {
    const { rule } = inputs();
    const reading = admissibility({
      operatingPoint: synthetic({
        rowSet: { pullRequests: 29, goldens: 800, findings: 1000 },
      }),
      rule,
    });
    expect(reading.rowSet.sampleSufficient).toBe(false);
    expect(reading.admissible).toEqual([]);
    expect(reading.verdicts[0]?.admissible).toBe(false);
  });

  it('moves the bar when the rule moves, without a line of code changing', () => {
    const { operatingPoint, rule } = inputs();
    // **A bar of zero is a bar of "no worse than the incumbent"**, and it admits exactly the cuts that are at least as
    // good - eight of the seventy-nine, which is itself a reading: seventy-one cuts of these verdicts are strictly worse
    // than the one that ships, and the sweep's length is not the number of opportunities in it.
    const reading = admissibility({ operatingPoint, rule: { ...rule, minimumDelta: 0 } });
    const atLeastAsGood = reading.verdicts.filter(
      (verdict) => verdict.f1 >= reading.incumbent.f1,
    ).length;
    expect(reading.admissible.length).toBe(atLeastAsGood);
    expect(reading.admissible.length).toBeGreaterThan(0);
    expect(reading.admissible.length).toBeLessThan(reading.verdicts.length);
    expect(reading.exhausted).toBe(false);
  });

  it('refuses a rule with no bar, rather than judging against a threshold that is not there', () => {
    const { operatingPoint, rule } = inputs();
    expect(() =>
      admissibility({ operatingPoint, rule: { ...rule, minimumDelta: undefined } }),
    ).toThrow(/no minimumDelta/);
    expect(() =>
      admissibility({ operatingPoint, rule: { ...rule, minimumSample: { pullRequests: 0 } } }),
    ).toThrow(/minimum sample/);
  });

  it('refuses an operating point with no incumbent, and one with no challengers', () => {
    const { rule } = inputs();
    expect(() => admissibility({ operatingPoint: { sweep: [] }, rule })).toThrow(/no shipped cut/);
    expect(() =>
      admissibility({
        operatingPoint: { shipped: { cut: 'budget:12', f1: 0.4 }, sweep: [], rowSet: {} },
        rule,
      }),
    ).toThrow(/no sweep/);
  });
});

describe('assertAdmissibility refuses a file whose prose has outrun its arithmetic', () => {
  it('passes the committed reading and quotes the bar', () => {
    const verdict = assertAdmissibility(verdicts());
    expect(verdict).toContain('green');
    expect(verdict).toContain('0 admissible');
    expect(verdict).toContain(verdicts().resolution.toFixed(4));
  });

  it('refuses a refusal that does not quote the numbers it is a refusal about', () => {
    const reading = verdicts();
    // **The paragraph is the part a reader remembers**, and the part a hand edit would survive. A `whyClosed` that quotes
    // a figure the table no longer holds is two claims about one fact.
    expect(() =>
      assertAdmissibility({
        ...reading,
        whyClosed: ['the pool prefers another cut, and we have decided not to take it'],
      }),
    ).toThrow(/the paragraph and the table are two claims about one fact/);
  });

  it('refuses a delta its own F1 and the incumbent deny', () => {
    const reading = verdicts();
    const moved = reading.verdicts.map((verdict, at) =>
      at === 0 ? { ...verdict, delta: verdict.delta + 0.02 } : verdict,
    );
    expect(() => assertAdmissibility({ ...reading, verdicts: moved })).toThrow(/publishes a delta/);
  });

  it('refuses an admissible list that names a row its own verdict refuses', () => {
    const reading = verdicts();
    expect(() =>
      assertAdmissibility({ ...reading, admissible: [reading.verdicts[0]!.cut], exhausted: false }),
    ).toThrow(/which its own row refuses/);
  });

  it('refuses a best cut that is not the first row of the table', () => {
    const reading = verdicts();
    expect(() =>
      assertAdmissibility({
        ...reading,
        best: { ...reading.best, cut: reading.verdicts[1]!.cut },
      }),
    ).toThrow(/best cut is not the first row/);
  });

  it('refuses a version it is not, and a resolution that is not the bar it applies', () => {
    const reading = verdicts();
    expect(() => assertAdmissibility({ ...reading, version: 'other-v9' })).toThrow(
      /not this instrument/,
    );
    expect(() => assertAdmissibility({ ...reading, resolution: 0.01 })).toThrow(
      /two different numbers/,
    );
  });

  it('refuses a row that credits more goldens than it emits', () => {
    const reading = verdicts();
    const broken = reading.verdicts.map((verdict, at) =>
      at === 0 ? { ...verdict, tp: verdict.emitted + 1 } : verdict,
    );
    expect(() => assertAdmissibility({ ...reading, verdicts: broken })).toThrow(
      /more goldens than comments/,
    );
  });
});

describe('the reading is a function of two files, and CI holds it to the recomputation', () => {
  it('is byte-identical when the CLI recomputes it, and refuses a tampered copy', () => {
    const directory = mkdtempSync(join(tmpdir(), 'cut-admissibility-'));
    const out = join(directory, 'reading.json');
    execFileSync(
      process.execPath,
      [
        'scripts/aacr-cut-admissibility.mjs',
        '--operating-point',
        POINT,
        '--rule',
        RULE_PATH,
        '--out',
        out,
        '--check',
        READING,
      ],
      { encoding: 'utf8' },
    );
    expect(readFileSync(out, 'utf8')).toBe(readFileSync(READING, 'utf8'));

    const tampered = join(directory, 'tampered.json');
    writeFileSync(
      tampered,
      readFileSync(READING, 'utf8').replace('"exhausted": true', '"exhausted": false'),
    );
    expect(() =>
      execFileSync(
        process.execPath,
        [
          'scripts/aacr-cut-admissibility.mjs',
          '--operating-point',
          POINT,
          '--rule',
          RULE_PATH,
          '--check',
          tampered,
        ],
        { encoding: 'utf8', stdio: 'pipe' },
      ),
    ).toThrow();
  });

  it('carries the rule it applied, so a reading months later can be re-decided', () => {
    const reading = verdicts();
    const rule = read(RULE_PATH);
    expect(reading.rule.version).toBe(rule.version);
    expect(reading.rule.metric).toBe(rule.metric);
    expect(reading.rule.minimumDelta).toBe(rule.minimumDelta);
    expect(reading.rule.guards).toEqual(rule.guards);
    expect(reading.rule.minimumSample).toEqual(rule.minimumSample);
    expect(reading.version).toBe(READING_VERSION);
  });
});
