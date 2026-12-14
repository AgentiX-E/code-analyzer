// @code-analyzer — The ranking policy travels with the figure it produced
//
// **A figure whose ordering is not recorded cannot be attributed to a product.** R-259 recorded the score and severity
// rank that produced the emitted order, so a later policy can be re-cut from the same verdicts; R-261 changes the order
// itself - severity, then path crowding, then score - and the run that measures it has to write the policy name beside
// the numbers. **Three links have to agree and each has a distinct failure**:
//
//   1. the harness writes the engine's own `RANKING_POLICY` constant into `configuration.ranking`;
//   2. `engineOf` reads it back onto the record without inventing it for runs that predate the field;
//   3. the board page and the selection curve draw the breadth order from the record rather than from prose.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { engineOf } from '../../../scripts/martian-field.mjs';
import { page } from '../../../scripts/martian-field-page.mjs';

const HARNESS = readFileSync('.github/scripts/run-martian-harness.mjs', 'utf8');
const RECORD = (): any => JSON.parse(readFileSync('benchmarks/martian-field.json', 'utf8'));
const SELECTION = (): any =>
  JSON.parse(readFileSync('benchmarks/martian-selection-curve.json', 'utf8'));

describe('the ranking policy is written by the harness and read back by the record', () => {
  it('imports the policy constant from the engine and writes it into the configuration after the import', () => {
    const imported = HARNESS.indexOf(
      'RANKING_POLICY, SEVERITY_ORDER, collectDiffFacts, weighFinding',
    );
    const written = HARNESS.indexOf('ranking = RANKING_POLICY');
    expect(imported).toBeGreaterThan(-1);
    expect(written).toBeGreaterThan(-1);
    // **The import precedes the write**, because the harness builds its base record before the dynamic import and a
    // constant read there was in its temporal dead zone: run `49305780602` failed with
    // `Cannot access 'RANKING_POLICY' before initialization` before the first model call.
    expect(written).toBeGreaterThan(imported);
  });

  it('keeps the recorded policy on the engine record, and adds nothing when the run wrote none', () => {
    const policy = 'severity desc, agreement desc, path-crowding asc, score desc, arrival';
    expect(engineOf({ configuration: { remarks: 'off', ranking: policy } }, null)).toEqual({
      remarks: 'off',
      source: 'recorded',
      ranking: policy,
    });
    const older = engineOf({ configuration: { remarks: 'off' } }, null);
    expect(older).toEqual({ remarks: 'off', source: 'recorded' });
    expect('ranking' in older).toBe(false);
  });

  it('drops an empty ranking rather than recording an unnamed ordering', () => {
    expect(engineOf({ configuration: { remarks: 'off', ranking: '' } }, null)).toEqual({
      remarks: 'off',
      source: 'recorded',
    });
  });
});

describe('the selection curve carries the breadth order as its own arm', () => {
  it('records the shipped breadth curve and the best cut it reaches on the paid matrix', () => {
    const curve = SELECTION();
    expect(curve.version).toBe('martian-selection-curve-v4');
    const ours = curve.arms['agentix-e'];
    expect(ours.crowded.order).toBe('severity-rank desc, path-crowding asc, score desc, arrival');
    expect(ours.crowded.available).toBe(true);
    expect(ours.crowded.scored).toBe(true);
    expect(ours.shipped.f1).toBe(0.2659);
    expect(ours.shipped.truePositives).toBe(90);
    expect(ours.shipped.emitted).toBe(504);
    // **The harness emitted the crowded order**, so re-cutting the same rows into that order changes nothing: the
    // breadth arm and the emitted arm meet at `k = 5` and the `0.0864` loss is what a better ranker still owes the
    // `0.4269` ceiling.
    expect(ours.crowded.bestCut).toEqual({ budget: 5, f1: 0.3405 });
    expect(ours.crowded.gainAtBestCut).toBe(0);
    expect(ours.crowded.remainingLoss).toBe(0.0864);
    expect(ours.crowded.ceilingAtBestCut.f1).toBe(0.4269);
    expect(ours.crowded.curve.find((point: any) => point.budget === 3).f1).toBe(0.324);
    // **At the published budget every comment is kept**, so breadth is exercised only below it.
    expect(ours.crowded.curve.find((point: any) => point.budget === 12).f1).toBe(0.2659);
    // **The corroboration arm is R-262's policy re-cut from the same rows**: corroboration before crowding reaches
    // `k = 5` F1 `0.3549` and leaves `0.0720` owed to the `0.4269` ceiling.
    expect(ours.corroborated.order).toBe(
      'severity-rank desc, agreement desc, path-crowding asc, score desc, arrival',
    );
    expect(ours.corroborated.available).toBe(true);
    expect(ours.corroborated.bestCut).toEqual({ budget: 5, f1: 0.3549 });
    expect(ours.corroborated.gainAtBestCut).toBe(0.0144);
    expect(ours.corroborated.remainingLoss).toBe(0.072);
    expect(ours.corroborated.curve.find((point: any) => point.budget === 3).f1).toBe(0.3115);
    // The competitor arm records no rank keys and is not re-cut.
    const theirs = curve.arms['open-code-review-deepseek'];
    expect(theirs.shipped.f1).toBe(0.2697);
    expect(theirs.shipped.truePositives).toBe(94);
    expect(theirs.crowded.available).toBe(false);
    expect(theirs.corroborated.available).toBe(false);
  });

  it('reproduces the committed curve from the committed matrix', () => {
    expect(() =>
      execFileSync(
        'node',
        [
          'scripts/martian-selection-curve.mjs',
          'benchmarks/martian-judge-matrix.json',
          '--field',
          'benchmarks/field-comparison.json',
          '--json',
          'benchmarks/martian-selection-curve.json',
          '--check',
        ],
        { encoding: 'utf8' },
      ),
    ).not.toThrow();
  });
});

describe('the board page draws the breadth order and the ranking policy', () => {
  it('adds the breadth column and prices its own best cut', () => {
    const drawn = page(RECORD(), null, null, null, null, SELECTION());
    expect(drawn).toContain('F1 breadth order');
    expect(drawn).toContain('F1 corroborated order');
    expect(drawn).toContain('Breadth order, best cut');
    expect(drawn).toContain('Corroboration order, best cut');
    expect(drawn).toContain('k = 5 · 35.49% (+1.44 pts)');
    expect(drawn).toContain('0.0720 pts');
  });

  it('shows a dash and says so when a selection record carries no breadth arm', () => {
    const selection = SELECTION();
    const ours = selection.arms['agentix-e'];
    const without = { ...ours };
    delete without.crowded;
    const drawn = page(RECORD(), null, null, null, null, {
      ...selection,
      arms: { ...selection.arms, 'agentix-e': without },
    });
    expect(drawn).toContain('F1 breadth order');
    expect(drawn).toContain('not recorded');
    expect(drawn).toContain('cannot be re-derived');
  });

  it('names the recorded ranking policy in the footer, and omits the line for runs that wrote none', () => {
    const withRanking = {
      ...RECORD(),
      configuration: {
        ...RECORD().configuration,
        ranking: 'severity desc, agreement desc, path-crowding asc, score desc, arrival',
      },
    };
    expect(page(withRanking)).toContain(
      'Ranking: <code>severity desc, agreement desc, path-crowding asc, score desc, arrival</code>',
    );
    expect(page(RECORD())).not.toContain('Ranking: <code>');

    // **The entry-point arm carries its own policy**, because its row is the one the new ranking produced and the main
    // board is the historical file-scope record whose footer has no policy to name.
    const view = JSON.parse(readFileSync('benchmarks/martian-field-pr-scope.json', 'utf8'));
    const rankedView = {
      ...view,
      configuration: {
        ...view.configuration,
        ranking: 'severity desc, agreement desc, path-crowding asc, score desc, arrival',
      },
    };
    expect(page(RECORD(), null, null, rankedView)).toContain(
      ', ranking <code>severity desc, agreement desc, path-crowding asc, score desc, arrival</code>.',
    );
  });
});
