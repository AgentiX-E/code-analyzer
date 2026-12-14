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
    const policy = 'severity desc, path-crowding asc, score desc, arrival';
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
  it('is version v3 and prices crowding at k=3 against the emitted order', () => {
    const curve = SELECTION();
    expect(curve.version).toBe('martian-selection-curve-v3');
    const ours = curve.arms['agentix-e'];
    expect(ours.crowded.order).toBe('severity-rank desc, path-crowding asc, score desc, arrival');
    expect(ours.crowded.available).toBe(true);
    expect(ours.crowded.scored).toBe(true);
    expect(ours.crowded.bestCut).toEqual({ budget: 3, f1: 0.3115 });
    expect(ours.crowded.gainAtBestCut).toBe(0.0187);
    expect(ours.crowded.remainingLoss).toBe(0.1745);
    expect(ours.crowded.curve.find((point: any) => point.budget === 3).f1).toBe(0.3115);
    // **At the published budget every comment is kept**, so the breadth order changes nothing there.
    expect(ours.crowded.curve.find((point: any) => point.budget === 12).f1).toBe(0.2548);
    // The competitor arm records no rank keys and is not re-cut.
    expect(curve.arms['open-code-review-deepseek'].crowded.available).toBe(false);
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
    expect(drawn).toContain('Breadth order, best cut');
    expect(drawn).toContain('k = 3 · 31.15% (+1.87 pts)');
    expect(drawn).toContain('0.1745 pts');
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
        ranking: 'severity desc, path-crowding asc, score desc, arrival',
      },
    };
    expect(page(withRanking)).toContain(
      'Ranking: <code>severity desc, path-crowding asc, score desc, arrival</code>',
    );
    expect(page(RECORD())).not.toContain('Ranking: <code>');
  });
});
