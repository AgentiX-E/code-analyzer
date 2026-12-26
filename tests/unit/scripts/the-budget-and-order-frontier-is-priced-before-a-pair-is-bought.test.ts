/**
 * **The joint budget-and-order frontier is priced before a slot or a pair is bought.** (R-351, §417)
 *
 * §416 showed that re-spending seven slots on a named evidence order gains inside the draw spread and misses the
 * floor. That left the ceiling itself unpriced: budgets four through twelve, crossed with the shipped order and the
 * two evidence orders, over the three committed budget-7 folded draws. This file pins the grid's anchors, its
 * baseline, the pre-registered rule that closes it, and the refusal paths that keep a tampered record from printing
 * as a measurement.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  ALL_ORDERS,
  assertFrontier,
  BUDGETS,
  FRONTIER_DRAWS,
  FRONTIER_VERSION,
  frontierCurve,
  renderFrontier,
} from '../../../scripts/martian-agent-frontier.mjs';
import { CAP_BUDGET, FLOORS } from '../../../scripts/martian-agent-order.mjs';
import { goldenCategoriesOf } from '../../../scripts/martian-pooled-price.mjs';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const read = (path: string) => JSON.parse(readFileSync(join(ROOT, path), 'utf8'));
const categories = () => goldenCategoriesOf(join(ROOT, 'benchmarks', 'martian', 'golden_comments'));
const matrices = () =>
  Object.fromEntries(FRONTIER_DRAWS.map((draw) => [draw.key, read(draw.matrix)]));
const RUN = () => frontierCurve({ matrices: matrices(), categories: categories() });

interface TamperRecord {
  [key: string]: any;
  version: string;
  cells: any[];
  draws: any[];
  budgets: any[];
  best: any;
  baseline: any;
  verdict: string;
}
const clone = (value: unknown): TamperRecord => JSON.parse(JSON.stringify(value)) as TamperRecord;

describe('the budget-and-order frontier is read from the committed budget-7 draws', () => {
  it('is deterministic and its committed record rebuilds byte for byte', () => {
    const first = renderFrontier(RUN());
    expect(renderFrontier(RUN())).toBe(first);
    expect(readFileSync(join(ROOT, 'benchmarks', 'martian-agent-frontier.json'), 'utf8')).toBe(
      first,
    );
  });

  it('anchors the baseline on the three budget-7 runs and the slice at budget seven equals what they emitted', () => {
    const record = RUN();
    expect(record.version).toBe(FRONTIER_VERSION);
    expect(record.floors).toEqual(FLOORS);
    expect(record.baselineBudget).toBe(CAP_BUDGET);
    expect(record.budgets).toEqual([...BUDGETS]);
    expect(record.orders.map((order) => order.key)).toEqual(ALL_ORDERS.map((order) => order.key));
    expect(record.source.draws.map((draw) => draw.key)).toEqual(
      FRONTIER_DRAWS.map((draw) => draw.key),
    );
    expect(record.source.goldens).toBe(173);
    expect(record.source.coreGoldens).toBe(158);
    expect(record.draws.map((draw) => draw.rows)).toEqual([174, 177, 188]);
    const baseline = record.cells.find((cell) => cell.budget === 7 && cell.order === 'shipped')!;
    expect(
      baseline.reads.map((reading) => ({
        key: reading.key,
        comments: reading.comments,
        tp: reading.truePositives,
        f1: reading.f1,
        coreTp: reading.coreTruePositives,
        coreF1: reading.coreF1,
      })),
    ).toEqual([
      { key: 'R-336', comments: 160, tp: 63, f1: 0.3784, coreTp: 62, coreF1: 0.3899 },
      { key: 'R-337', comments: 165, tp: 62, f1: 0.3669, coreTp: 59, coreF1: 0.3653 },
      { key: 'R-348', comments: 174, tp: 62, f1: 0.3573, coreTp: 59, coreF1: 0.3554 },
    ]);
    expect(record.baseline).toEqual({
      meanAll: 0.3675,
      meanCore: 0.3702,
      spreadAll: 0.0211,
      spreadCore: 0.0345,
    });
  });

  it('holds twenty-seven cells, closes every one, and names budget 8 proposal-weighted as the best all-173 mean', () => {
    const record = RUN();
    expect(record.cells).toHaveLength(27);
    expect(
      record.budgets.flatMap((budget) => ALL_ORDERS.map((order) => `${budget}/${order.key}`)),
    ).toEqual(record.cells.map((cell) => `${cell.budget}/${cell.order}`));
    for (const cell of record.cells) {
      expect(cell.clearsBothFloors).toBe(false);
      expect(cell.opens).toBe(false);
      expect(cell.reads.reduce((sum, reading) => sum + reading.comments, 0)).toBeLessThanOrEqual(
        3 * 50 * cell.budget,
      );
    }
    expect(record.best).toEqual({
      budget: 8,
      order: 'proposal-weighted',
      meanAll: 0.3838,
      meanCore: 0.3872,
      deltaAll: 0.0163,
      deltaCore: 0.017,
    });
    // The best cell clears the Core floor and misses the all-173 floor by 0.0020; its gain sits inside the spread.
    const best = record.cells.find(
      (cell) => cell.budget === 8 && cell.order === 'proposal-weighted',
    )!;
    expect(best.meanAll).toBeLessThan(FLOORS.all);
    expect(best.meanCore).toBeGreaterThanOrEqual(FLOORS.core);
    expect(best.deltaAll).toBeLessThan(record.baseline.spreadAll);
    expect(best.deltaCore).toBeLessThan(record.baseline.spreadCore);
    expect(record.verdict.startsWith('frontier-closed')).toBe(true);
    expect(record.verdict).toContain('0.3838');
    expect(record.verdict).toContain('0.3872');
    expect(record.verdict).toContain('2.11 / 3.45');
  });

  it('refuses a frontier with a missing, empty or uncategorised draw', () => {
    const mats = matrices();
    const cats = categories();
    const missing = { ...mats };
    delete missing['R-336'];
    expect(() => frontierCurve({ matrices: missing, categories: cats })).toThrow(
      /no matrix was supplied for draw R-336/,
    );
    const empty = clone(mats);
    empty['R-337'].prs = {};
    expect(() => frontierCurve({ matrices: empty, categories: cats })).toThrow(
      /holds no pull requests/,
    );
    const uncategorised = clone(mats);
    uncategorised['R-348'].prs['owner/unknown'] = {
      tools: { 'agentix-e': { rows: [] } },
    };
    expect(() => frontierCurve({ matrices: uncategorised, categories: cats })).toThrow(
      /committed golden corpus does not hold/,
    );
  });

  it('opens a grid when a cell clears both floors and beats both spreads (synthetic fixture)', () => {
    // One golden and eight rows per draw: seven no-match rows arrive first, the matching proposal arrives last.
    // The budget-7 arrival baseline misses it (F1 0); budget 4 in proposal-first keeps it with three rows, reading
    // all 0.4000 / Core 0.4000. Both floors and both zero spreads are cleared, so the grid opens on that cell.
    const rows = Array.from({ length: 8 }, (_, arrival) => ({
      arrival,
      matches: arrival === 7 ? [0] : [],
      evidence: { proposesChange: arrival === 7 },
    }));
    const matrix = {
      prs: {
        'owner/repo': { tools: { 'agentix-e': { rows } } },
      },
    };
    const fixture = {
      'R-336': matrix,
      'R-337': matrix,
      'R-348': matrix,
    };
    const record = frontierCurve({
      matrices: fixture,
      categories: { 'owner/repo': ['bug'] },
    });
    const opened = record.cells.find((cell) => cell.opens)!;
    expect(opened.budget).toBe(4);
    expect(opened.order).toBe('proposal-first');
    expect(opened.meanAll).toBe(0.4);
    expect(opened.meanCore).toBe(0.4);
    expect(record.baseline.meanAll).toBe(0);
    expect(record.verdict.startsWith('frontier-open: budget 4 proposal-first')).toBe(true);
    expect(() => assertFrontier(record)).not.toThrow();
  });
});

describe('the frontier record refuses arithmetic that disagrees with itself', () => {
  it('passes the committed record and names the grid it checked', () => {
    const record = RUN();
    const line = assertFrontier(record);
    expect(line).toContain('frontier green: 27 cells');
    expect(line).toContain('9 budgets x 3 orders');
    expect(line).toContain('baseline 0.3675 / 0.3702');
    expect(line).toContain('best budget 8 proposal-weighted 0.3838 / 0.3872');
    expect(line).toContain('opens=false');
  });

  it.each([
    ['version', (record: TamperRecord) => (record.version = 'other'), /unknown frontier version/],
    ['budgets', (record: TamperRecord) => record.budgets.pop(), /budgets four through twelve/],
    ['draws count', (record: TamperRecord) => record.draws.pop(), /three committed budget-7 draws/],
    [
      'draw budget',
      (record: TamperRecord) => (record.draws[0].budget = 12),
      /not taken at budget 7/,
    ],
    ['cell count', (record: TamperRecord) => record.cells.pop(), /one cell per budget and order/],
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
      'cell mean',
      (record: TamperRecord) => (record.cells[0].meanAll = 0.9999),
      /mean is not its draws/,
    ],
    [
      'baseline missing',
      (record: TamperRecord) => (record.cells[9].budget = 99),
      /no baseline cell/,
    ],
    [
      'baseline block',
      (record: TamperRecord) => (record.baseline.spreadAll = 0.5),
      /baseline block is not/,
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
      (record: TamperRecord) => (record.best.budget = 7),
      /best cell is not the highest/,
    ],
    [
      'verdict',
      (record: TamperRecord) => (record.verdict = `frontier-open: nope`),
      /verdict claims an opening/,
    ],
  ])('refuses a tampered record: %s', (_name, tamper, pattern) => {
    const record = clone(RUN());
    tamper(record);
    expect(() => assertFrontier(record)).toThrow(pattern);
  });

  it('refuses a non-object record as an unknown version rather than throwing a type error', () => {
    expect(() => assertFrontier(null)).toThrow(/unknown frontier version/);
    expect(() => assertFrontier({ version: FRONTIER_VERSION })).toThrow(
      /budgets four through twelve/,
    );
  });
});
