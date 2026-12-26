/**
 * **The review-scope grid is priced before a device or a pair is bought.** (R-352, §418)
 *
 * §416 and §417 closed how a pull request's slots are spent: no evidence order, no ceiling from four to twelve,
 * re-ordering or moving the budget buys the floor. That left one direction unpriced - changing what is reviewed at
 * all. Seven device families at twenty-two named parameters (evidence gates, severity and score floors, path scopes,
 * near-duplicate text suppression, a directory cap, pull-request abstention) are applied to the rows the three
 * committed budget-7 folded draws actually emitted and scored by the board's own maximum matching. This file pins the
 * grid's anchors, the baseline, the pre-registered rule that closes it, the selection each device performs, and the
 * refusal paths that keep a tampered record from printing as a measurement.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  assertScope,
  renderScope,
  SCOPE_CELLS,
  SCOPE_DRAWS,
  SCOPE_FAMILIES,
  SCOPE_VERSION,
  scopeCurve,
} from '../../../scripts/martian-agent-scope.mjs';
import { CAP_BUDGET, FLOORS } from '../../../scripts/martian-agent-order.mjs';
import { goldenCategoriesOf } from '../../../scripts/martian-pooled-price.mjs';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const read = (path: string) => JSON.parse(readFileSync(join(ROOT, path), 'utf8'));
const categories = () => goldenCategoriesOf(join(ROOT, 'benchmarks', 'martian', 'golden_comments'));
const matrices = () => Object.fromEntries(SCOPE_DRAWS.map((draw) => [draw.key, read(draw.matrix)]));
const RUN = () => scopeCurve({ matrices: matrices(), categories: categories() });

interface TamperRecord {
  [key: string]: any;
  version: string;
  cells: any[];
  devices: any[];
  source: any;
  baseline: any;
  best: any;
  verdict: string;
}
const clone = (value: unknown): TamperRecord => JSON.parse(JSON.stringify(value)) as TamperRecord;

const family = (key: string) => SCOPE_FAMILIES.find((known) => known.key === key)!;

describe('the review-scope grid is read from the emitted rows of the committed budget-7 draws', () => {
  it('is deterministic and its committed record rebuilds byte for byte', () => {
    const first = renderScope(RUN());
    expect(renderScope(RUN())).toBe(first);
    expect(readFileSync(join(ROOT, 'benchmarks', 'martian-agent-scope.json'), 'utf8')).toBe(first);
  });

  it('anchors the baseline on the rows the three budget-7 runs emitted and repeats the §416 baseline exactly', () => {
    const record = RUN();
    expect(record.version).toBe(SCOPE_VERSION);
    expect(record.floors).toEqual(FLOORS);
    expect(record.baselineBudget).toBe(CAP_BUDGET);
    expect(record.source.goldens).toBe(173);
    expect(record.source.coreGoldens).toBe(158);
    expect(record.source.draws.map((draw) => draw.key)).toEqual(
      SCOPE_DRAWS.map((draw) => draw.key),
    );
    expect(record.source.draws.map((draw) => draw.rows)).toEqual([160, 165, 174]);
    expect(record.baseline.reads).toEqual([
      {
        key: 'R-336',
        comments: 160,
        truePositives: 63,
        f1: 0.3784,
        coreTruePositives: 62,
        coreF1: 0.3899,
      },
      {
        key: 'R-337',
        comments: 165,
        truePositives: 62,
        f1: 0.3669,
        coreTruePositives: 59,
        coreF1: 0.3653,
      },
      {
        key: 'R-348',
        comments: 174,
        truePositives: 62,
        f1: 0.3573,
        coreTruePositives: 59,
        coreF1: 0.3554,
      },
    ]);
    expect(record.baseline.meanAll).toBe(0.3675);
    expect(record.baseline.meanCore).toBe(0.3702);
    expect(record.baseline.spreadAll).toBe(0.0211);
    expect(record.baseline.spreadCore).toBe(0.0345);
  });

  it('holds one cell per named device and parameter, in grid order, and closes all twenty-two', () => {
    const record = RUN();
    expect(record.devices).toEqual(
      SCOPE_FAMILIES.map((known) => ({
        key: known.key,
        rule: known.rule,
        grid: [...known.grid],
      })),
    );
    expect(record.cells).toHaveLength(22);
    expect(
      SCOPE_FAMILIES.flatMap((known) => known.grid.map((param) => `${known.key}/${String(param)}`)),
    ).toEqual(record.cells.map((cell) => `${cell.family}/${String(cell.param)}`));
    for (const cell of record.cells) {
      expect(cell.clearsBothFloors).toBe(false);
      expect(cell.opens).toBe(false);
      expect(cell.clearsBothFloors && cell.beatsSpread).toBe(false);
      expect(cell.comments).toBeLessThanOrEqual(
        record.source.draws.reduce((sum, draw) => sum + draw.rows, 0),
      );
      expect(cell.truePositives).toBeLessThanOrEqual(3 * 66);
      expect(cell.reads).toHaveLength(3);
    }
    expect(record.cells.map((cell) => `${cell.family}/${String(cell.param)}`)).toEqual(
      SCOPE_CELLS.map((cell) => `${cell.family}/${String(cell.param)}`),
    );
  });

  it('names evidence-gate unhedged as the best cell at +0.24 / +0.26 points, far inside the spread and below both floors', () => {
    const record = RUN();
    expect(record.best).toEqual({
      family: 'evidenceGate',
      param: 'unhedged',
      meanAll: 0.3699,
      meanCore: 0.3728,
      deltaAll: 0.0024,
      deltaCore: 0.0026,
    });
    const best = record.cells.find(
      (cell) => cell.family === 'evidenceGate' && cell.param === 'unhedged',
    )!;
    // Twelve hedged rows leave the three draws (499 -> 487) and one true positive leaves with them (187 -> 186).
    expect(best.comments).toBe(487);
    expect(best.truePositives).toBe(186);
    expect(best.meanAll).toBeLessThan(FLOORS.all - 0.01);
    expect(best.meanCore).toBeLessThan(FLOORS.core);
    expect(best.deltaAll).toBeLessThan(record.baseline.spreadAll / 5);
    expect(best.deltaCore).toBeLessThan(record.baseline.spreadCore / 5);
    // The severest reductions lose the most: a critical-only arm reads 0.0552 / 0.0602 at 22 comments and 15 positives.
    const critical = record.cells.find(
      (cell) => cell.family === 'severityFloor' && cell.param === 4,
    )!;
    expect([critical.comments, critical.truePositives]).toEqual([22, 15]);
    expect([critical.meanAll, critical.meanCore]).toEqual([0.0552, 0.0602]);
    // An 0.8 text threshold removes nothing: the cell is the baseline to the last digit.
    const noop = record.cells.find((cell) => cell.family === 'textDedup' && cell.param === 0.8)!;
    expect([noop.meanAll, noop.meanCore, noop.deltaAll, noop.deltaCore]).toEqual([
      record.baseline.meanAll,
      record.baseline.meanCore,
      0,
      0,
    ]);
    expect(record.verdict.startsWith('scope-closed')).toBe(true);
    expect(record.verdict).toContain('22 scope cells');
    expect(record.verdict).toContain('evidenceGate unhedged');
    expect(record.verdict).toContain('0.3699');
    expect(record.verdict).toContain('0.3728');
    expect(record.verdict).toContain('2.11 / 3.45');
  });

  it('refuses a scope grid with a missing, empty or uncategorised draw', () => {
    const mats = matrices();
    const cats = categories();
    const missing = { ...mats };
    delete missing['R-336'];
    expect(() => scopeCurve({ matrices: missing, categories: cats })).toThrow(
      /no matrix was supplied for draw R-336/,
    );
    const empty = clone(mats);
    empty['R-337'].prs = {};
    expect(() => scopeCurve({ matrices: empty, categories: cats })).toThrow(
      /holds no pull requests/,
    );
    const uncategorised = clone(mats);
    uncategorised['R-348'].prs['owner/unknown'] = { tools: { 'agentix-e': { rows: [] } } };
    expect(() => scopeCurve({ matrices: uncategorised, categories: cats })).toThrow(
      /committed golden corpus does not hold/,
    );
  });

  it('ignores rows the run flagged unemitted: only published rows are the starting set', () => {
    const rows = [
      { arrival: 0, matches: [], text: 'alpha beta gamma delta', path: 'src/a.ts', emitted: false },
      {
        arrival: 1,
        matches: [0],
        text: 'kept finding one two three',
        path: 'src/b.ts',
        emitted: true,
      },
    ];
    const matrix = { prs: { 'owner/repo': { tools: { 'agentix-e': { rows } } } } };
    const record = scopeCurve({
      matrices: { 'R-336': matrix, 'R-337': matrix, 'R-348': matrix },
      categories: { 'owner/repo': ['bug'] },
    });
    expect(record.baseline.reads.map((reading: any) => reading.comments)).toEqual([1, 1, 1]);
    expect(record.baseline.reads.map((reading: any) => reading.truePositives)).toEqual([1, 1, 1]);
    expect(record.baseline.meanAll).toBe(1);
  });

  it('opens the grid when a device clears both floors and beats both spreads (synthetic fixture)', () => {
    // Three rows: one hedged matching row, one unhedged matching row and one unhedged row matching nothing. The
    // baseline publishes all three (F1 0.5); dropping the hedged row publishes two, keeps the match and reads 0.6667.
    const rows = [
      {
        arrival: 0,
        matches: [0],
        text: 'alpha beta gamma delta',
        path: 'src/a.ts',
        score: 0.2,
        evidence: { hedged: true, grounded: true },
      },
      {
        arrival: 1,
        matches: [0],
        text: 'epsilon zeta eta theta',
        path: 'src/b.ts',
        score: 0.9,
        evidence: { hedged: false, grounded: true },
      },
      {
        arrival: 2,
        matches: [],
        text: 'iota kappa lambda mu',
        path: 'src/c.ts',
        score: 0.9,
        evidence: { hedged: false, grounded: true },
      },
    ];
    const matrix = { prs: { 'owner/repo': { tools: { 'agentix-e': { rows } } } } };
    const record = scopeCurve({
      matrices: { 'R-336': matrix, 'R-337': matrix, 'R-348': matrix },
      categories: { 'owner/repo': ['bug'] },
    });
    const opened = record.cells.find((cell: any) => cell.opens)!;
    expect(opened.family).toBe('evidenceGate');
    expect(opened.param).toBe('unhedged');
    expect([opened.meanAll, opened.meanCore]).toEqual([0.6667, 0.6667]);
    expect(record.baseline.meanAll).toBe(0.5);
    expect(record.verdict.startsWith('scope-open: evidenceGate unhedged')).toBe(true);
    expect(() => assertScope(record)).not.toThrow();
  });
});

describe('each scope device selects by its own rule and never reads a match', () => {
  const rows = [
    {
      arrival: 0,
      path: 'src/a/y.ts',
      score: 0.9,
      severityRank: 4,
      text: 'alpha beta gamma epsilon',
      evidence: { grounded: true, hedged: false, namesSymbol: true },
    },
    {
      arrival: 1,
      path: 'src/b/z.ts',
      score: 0.5,
      severityRank: 2,
      text: 'zeta eta theta iota',
      evidence: { grounded: false, hedged: false, namesSymbol: false },
    },
    {
      arrival: 2,
      path: 'src/a/x.ts',
      score: 0.4,
      severityRank: 1,
      text: 'alpha beta gamma delta',
      evidence: { grounded: true, hedged: true, namesSymbol: false },
    },
    {
      arrival: 3,
      path: 'docs/readme.md',
      score: 0.6,
      severityRank: 3,
      text: 'kappa lambda mu nu',
      evidence: { grounded: true, hedged: false, namesSymbol: true },
    },
  ];
  const arrivals = (kept: readonly Record<string, unknown>[]) => kept.map((row) => row['arrival']);

  it('evidence gates keep the rows their flag holds and refuse an unknown gate', () => {
    expect(arrivals(family('evidenceGate').select(rows, 'grounded'))).toEqual([0, 2, 3]);
    expect(arrivals(family('evidenceGate').select(rows, 'unhedged'))).toEqual([0, 1, 3]);
    expect(arrivals(family('evidenceGate').select(rows, 'grounded-unhedged'))).toEqual([0, 3]);
    expect(arrivals(family('evidenceGate').select(rows, 'names-symbol'))).toEqual([0, 3]);
    expect(() => family('evidenceGate').select(rows, 'nope')).toThrow(/unknown evidence gate/);
  });

  it('severity and score floors keep rows at or above their threshold', () => {
    expect(arrivals(family('severityFloor').select(rows, 2))).toEqual([0, 1, 3]);
    expect(arrivals(family('severityFloor').select(rows, 4))).toEqual([0]);
    expect(arrivals(family('scoreFloor').select(rows, 0.5))).toEqual([0, 1, 3]);
    expect(arrivals(family('scoreFloor').select(rows, 0.9))).toEqual([0]);
  });

  it('path scopes drop their named paths and refuse an unknown scope', () => {
    expect(arrivals(family('pathScope').select(rows, 'drop-docs-config'))).toEqual([0, 1, 2]);
    expect(arrivals(family('pathScope').select(rows, 'drop-tests'))).toEqual([0, 1, 2, 3]);
    expect(() => family('pathScope').select(rows, 'nope')).toThrow(/unknown path scope/);
  });

  it('text dedup walks the given order and keeps the first row of a near-duplicate pair', () => {
    // Rows zero and two share three of five words (Jaccard 0.6): at 0.5 the later row is dropped, at 0.8 neither is.
    expect(arrivals(family('textDedup').select(rows, 0.5))).toEqual([0, 1, 3]);
    expect(arrivals(family('textDedup').select(rows, 0.8))).toEqual([0, 1, 2, 3]);
    expect(arrivals(family('textDedup').select([rows[2]!, rows[0]!], 0.6))).toEqual([2]);
    expect(arrivals(family('textDedup').select([rows[2]!, rows[0]!], 0.8))).toEqual([2, 0]);
  });

  it('the directory cap keeps the higher score first and breaks ties by arrival', () => {
    // src/a holds arrival 0 at 0.9 and arrival 2 at 0.4, so a cap of one keeps arrival 0 and drops arrival 2.
    expect(arrivals(family('directoryCap').select(rows, 1)).sort()).toEqual([0, 1, 3]);
    const tied = [
      { arrival: 1, path: 'src/a/y.ts', score: 0.5 },
      { arrival: 0, path: 'src/a/x.ts', score: 0.5 },
    ];
    expect(family('directoryCap').select(tied, 1)).toEqual([tied[1]!]);
    expect(family('directoryCap').select(rows, 2)).toHaveLength(4);
  });

  it('pull-request abstention stops every row when no row clears the threshold and keeps all when one does', () => {
    expect(family('pullRequestAbstain').select(rows, 0.9)).toEqual(rows);
    expect(family('pullRequestAbstain').select(rows, 0.95)).toEqual([]);
    expect(family('pullRequestAbstain').select([], 0.45)).toEqual([]);
  });

  it('no device reads a row match: two sets differing only in matches select identically', () => {
    const withMatches = rows.map((row, at) => ({ ...row, matches: at === 1 ? [0] : [] }));
    for (const known of SCOPE_FAMILIES) {
      for (const param of known.grid) {
        expect(known.select(withMatches, param).map((row) => row['arrival'])).toEqual(
          known.select(rows, param).map((row) => row['arrival']),
        );
      }
    }
  });
});

describe('the scope record refuses arithmetic that disagrees with itself', () => {
  it('passes the committed record and names the grid it checked', () => {
    const line = assertScope(RUN());
    expect(line).toContain('scope green: 22 cells');
    expect(line).toContain('7 families');
    expect(line).toContain('baseline 0.3675 / 0.3702');
    expect(line).toContain('best evidenceGate unhedged 0.3699 / 0.3728');
    expect(line).toContain('opens=false');
  });

  it.each([
    ['version', (record: TamperRecord) => (record.version = 'other'), /unknown scope version/],
    ['devices', (record: TamperRecord) => record.devices.pop(), /does not hold every scope device/],
    [
      'device key',
      (record: TamperRecord) => (record.devices[0].key = 'nope'),
      /is not the grid's device/,
    ],
    [
      'device grid',
      (record: TamperRecord) => record.devices[0].grid.pop(),
      /is not the grid's device/,
    ],
    [
      'draws count',
      (record: TamperRecord) => record.source.draws.pop(),
      /three committed budget-7 draws/,
    ],
    [
      'unknown draw',
      (record: TamperRecord) => (record.source.draws[0].key = 'R-999'),
      /not a committed budget-7 draw/,
    ],
    [
      'draw matrix',
      (record: TamperRecord) => (record.source.draws[0].matrix = 'other.json'),
      /does not name its matrix/,
    ],
    [
      'draw rows',
      (record: TamperRecord) => (record.source.draws[0].rows = -1),
      /does not name its matrix/,
    ],
    ['goldens', (record: TamperRecord) => (record.source.goldens = 0), /all-173 denominator/],
    [
      'core goldens',
      (record: TamperRecord) => (record.source.coreGoldens = 1.5),
      /Core-158 denominator/,
    ],
    [
      'baseline reads',
      (record: TamperRecord) => record.baseline.reads.pop(),
      /baseline does not read every draw/,
    ],
    [
      'baseline order',
      (record: TamperRecord) => (record.baseline.reads[0].key = 'R-999'),
      /different order/,
    ],
    [
      'baseline comments type',
      (record: TamperRecord) => (record.baseline.reads[0].comments = 1.5),
      /non-integer comments/,
    ],
    [
      'baseline empty draw',
      (record: TamperRecord) => (record.baseline.reads[0].comments = 0),
      /emitted no rows/,
    ],
    [
      'baseline positives above rows',
      (record: TamperRecord) => (record.baseline.reads[0].truePositives = 9999),
      /more positives than rows/,
    ],
    [
      'baseline core above all',
      (record: TamperRecord) => (record.baseline.reads[0].coreTruePositives = 9999),
      /more Core positives/,
    ],
    [
      'baseline f1',
      (record: TamperRecord) => (record.baseline.reads[0].f1 = 0.9999),
      /F1 is not its own two counts/,
    ],
    [
      'baseline core f1',
      (record: TamperRecord) => (record.baseline.reads[0].coreF1 = 0.9999),
      /Core F1 is not its own two counts/,
    ],
    [
      'baseline block',
      (record: TamperRecord) => (record.baseline.spreadAll = 0.5),
      /baseline block is not/,
    ],
    [
      'cell count',
      (record: TamperRecord) => record.cells.pop(),
      /one cell per named device and parameter/,
    ],
    [
      'unknown family',
      (record: TamperRecord) => (record.cells[0].family = 'nope'),
      /unknown scope family/,
    ],
    [
      'unknown param',
      (record: TamperRecord) => (record.cells[0].param = 'nope'),
      /has no parameter/,
    ],
    [
      'duplicate cell',
      (record: TamperRecord) => (record.cells[1] = clone(record.cells[0])),
      /two cells for/,
    ],
    [
      'missing read',
      (record: TamperRecord) => record.cells[0].reads.pop(),
      /does not read every draw/,
    ],
    [
      'read order',
      (record: TamperRecord) => (record.cells[0].reads[0].key = 'R-999'),
      /different order/,
    ],
    [
      'non-integer comments',
      (record: TamperRecord) => (record.cells[0].reads[0].comments = 1.5),
      /non-integer comments/,
    ],
    [
      'positives above rows',
      (record: TamperRecord) => (record.cells[0].reads[0].truePositives = 9999),
      /more positives than rows/,
    ],
    [
      'core above all',
      (record: TamperRecord) => (record.cells[0].reads[0].coreTruePositives = 9999),
      /more Core positives/,
    ],
    [
      'f1 formula',
      (record: TamperRecord) => (record.cells[0].reads[0].f1 = 0.9999),
      /F1 is not its own two counts/,
    ],
    [
      'core f1 formula',
      (record: TamperRecord) => (record.cells[0].reads[0].coreF1 = 0.9999),
      /Core F1 is not its own two counts/,
    ],
    [
      'comments sum',
      (record: TamperRecord) => (record.cells[0].comments += 1),
      /comments are not its draws/,
    ],
    [
      'positives sum',
      (record: TamperRecord) => (record.cells[0].truePositives += 1),
      /positives are not its draws/,
    ],
    [
      'cell mean',
      (record: TamperRecord) => (record.cells[0].meanAll = 0.9999),
      /mean is not its draws/,
    ],
    [
      'all delta',
      (record: TamperRecord) => (record.cells[0].deltaAll = 0.5),
      /all delta is not from the baseline/,
    ],
    [
      'core delta',
      (record: TamperRecord) => (record.cells[0].deltaCore = 0.5),
      /Core delta is not from the baseline/,
    ],
    [
      'floor claim',
      (record: TamperRecord) => (record.cells[0].clearsBothFloors = true),
      /floor claim is not its own mean/,
    ],
    [
      'spread claim',
      (record: TamperRecord) => (record.cells[0].beatsSpread = true),
      /spread claim is not its own delta/,
    ],
    [
      'open claim',
      (record: TamperRecord) => (record.cells[0].opens = true),
      /open claim is not its own two clauses/,
    ],
    [
      'best cell',
      (record: TamperRecord) => (record.best.family = 'severityFloor'),
      /best cell is not the highest/,
    ],
    [
      'best param',
      (record: TamperRecord) => (record.best.param = 'grounded'),
      /best cell is not the highest/,
    ],
    [
      'verdict',
      (record: TamperRecord) => (record.verdict = 'scope-open: nope'),
      /verdict claims an opening/,
    ],
  ])('refuses a tampered record: %s', (_name, tamper, pattern) => {
    const record = clone(RUN());
    tamper(record);
    expect(() => assertScope(record)).toThrow(pattern);
  });

  it('refuses a non-object record as an unknown version rather than throwing a type error', () => {
    expect(() => assertScope(null)).toThrow(/unknown scope version/);
    expect(() => assertScope({ version: SCOPE_VERSION })).toThrow(
      /does not hold every scope device/,
    );
  });
});
