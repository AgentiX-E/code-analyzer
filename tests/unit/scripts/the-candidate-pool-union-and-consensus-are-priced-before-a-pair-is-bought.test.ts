/**
 * **The candidate-pool union and consensus are priced before a device or a pair is bought.** (R-353, §419)
 *
 * §416 and §417 closed how a pull request's slots are spent; §418 closed every device that removes rows before
 * scoring. This file prices the other direction — more candidates: the union of the five committed folded draws'
 * emitted rows, the cross-draw consensus over a Jaccard x support grid, and the perfect-selector ceiling the pool
 * would reach if a selector knew which rows matched. It pins the committed anchors, the baseline, the rule that
 * closes every cell, the way rows are clustered, and the refusal paths that keep a tampered record from printing as
 * a measurement.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  assertEnsemble,
  CONSENSUS_CELLS,
  CONSENSUS_GRID,
  dedupeKeyOf,
  emittedRowsOf,
  ENSEMBLE_BASELINE_DRAWS,
  ENSEMBLE_DRAWS,
  ENSEMBLE_GROUPS,
  ENSEMBLE_VERSION,
  ensembleCurve,
  overlapOf,
  renderEnsemble,
  wordsOf,
} from '../../../scripts/martian-agent-ensemble.mjs';
import { CAP_BUDGET, FLOORS } from '../../../scripts/martian-agent-order.mjs';
import { goldenCategoriesOf } from '../../../scripts/martian-pooled-price.mjs';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const read = (path: string) => JSON.parse(readFileSync(join(ROOT, path), 'utf8'));
const categories = () => goldenCategoriesOf(join(ROOT, 'benchmarks', 'martian', 'golden_comments'));
const matrices = () =>
  Object.fromEntries(ENSEMBLE_DRAWS.map((draw) => [draw.key, read(draw.matrix)]));
const RUN = () => ensembleCurve({ matrices: matrices(), categories: categories() });
const r4 = (value: number) => Math.round(value * 10_000) / 10_000;

interface TamperRecord {
  [key: string]: any;
  version: string;
  source: any;
  baseline: any;
  groups: any[];
  union: any;
  consensus: any;
  ceilings: any;
  best: any;
  verdict: string;
}
const clone = (value: unknown): TamperRecord => JSON.parse(JSON.stringify(value)) as TamperRecord;

describe('the candidate-pool curve is read from the committed folded draws', () => {
  it('is deterministic and its committed record rebuilds byte for byte', () => {
    const first = renderEnsemble(RUN());
    expect(renderEnsemble(RUN())).toBe(first);
    expect(readFileSync(join(ROOT, 'benchmarks', 'martian-agent-ensemble.json'), 'utf8')).toBe(
      first,
    );
  });

  it('anchors the baseline on the three budget-7 draws and repeats the §416 baseline exactly', () => {
    const record = RUN();
    expect(record.version).toBe(ENSEMBLE_VERSION);
    expect(record.floors).toEqual(FLOORS);
    expect(record.baselineBudget).toBe(CAP_BUDGET);
    expect(record.source.goldens).toBe(173);
    expect(record.source.coreGoldens).toBe(158);
    expect(record.source.pullRequests).toBe(50);
    expect(record.source.draws.map((draw) => draw.key)).toEqual([
      'R-328',
      'R-329',
      'R-336',
      'R-337',
      'R-348',
    ]);
    expect(record.source.draws.map((draw) => draw.budget)).toEqual([12, 12, 7, 7, 7]);
    expect(record.source.draws.map((draw) => draw.rows)).toEqual([175, 190, 160, 165, 174]);
    expect(ENSEMBLE_BASELINE_DRAWS.map((draw) => draw.key)).toEqual(['R-336', 'R-337', 'R-348']);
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

  it('reads the union pools: 499 rows / 96 positives at budget 7 and 864 / 101 over all five', () => {
    const record = RUN();
    expect(record.union.pooled).toEqual([
      {
        key: 'budget-7',
        comments: 499,
        truePositives: 96,
        f1: 0.2857,
        coreTruePositives: 91,
        coreF1: 0.277,
      },
      {
        key: 'all-five',
        comments: 864,
        truePositives: 101,
        f1: 0.1948,
        coreTruePositives: 96,
        coreF1: 0.1879,
      },
    ]);
    expect(record.union.deduped).toEqual([
      {
        key: 'budget-7',
        comments: 499,
        truePositives: 96,
        f1: 0.2857,
        coreTruePositives: 91,
        coreF1: 0.277,
      },
      {
        key: 'all-five',
        comments: 862,
        truePositives: 101,
        f1: 0.1952,
        coreTruePositives: 96,
        coreF1: 0.1882,
      },
    ]);
    for (const [at, pooled] of record.union.pooled.entries()) {
      const deduped = record.union.deduped[at]!;
      expect(deduped.comments).toBeLessThanOrEqual(pooled.comments);
      expect(pooled.comments).toBe(
        ENSEMBLE_GROUPS[at]!.draws.reduce(
          (sum, draw) => sum + record.source.draws.find((known) => known.key === draw.key)!.rows,
          0,
        ),
      );
      // The pool is far below the floor even before any selection: 0.2857 / 0.1948 against 0.3858.
      expect(pooled.f1).toBeLessThan(FLOORS.all);
      expect(deduped.comments).toBeLessThanOrEqual(pooled.comments);
    }
  });

  it('holds the two groups, the consensus grid and all twenty cells in grid order, and closes them', () => {
    const record = RUN();
    expect(record.groups).toEqual(
      ENSEMBLE_GROUPS.map((group) => ({
        key: group.key,
        rule: group.rule,
        draws: group.draws.map((draw) => draw.key),
      })),
    );
    expect(record.consensus.grid).toEqual({
      jaccard: [...CONSENSUS_GRID.jaccard],
      minSupport: [...CONSENSUS_GRID.minSupport],
    });
    expect(record.consensus.cells).toHaveLength(20);
    expect(
      ENSEMBLE_GROUPS.flatMap((group) =>
        CONSENSUS_GRID.jaccard.flatMap((jaccard) =>
          CONSENSUS_GRID.minSupport.map(
            (minSupport) => `${group.key}/${String(jaccard)}/${String(minSupport)}`,
          ),
        ),
      ),
    ).toEqual(
      record.consensus.cells.map(
        (cell) => `${cell.group}/${String(cell.jaccard)}/${String(cell.minSupport)}`,
      ),
    );
    expect(CONSENSUS_CELLS).toHaveLength(20);
    for (const [at, cell] of record.consensus.cells.entries()) {
      expect(cell.clearsBothFloors).toBe(false);
      expect(cell.opens).toBe(false);
      expect(cell.beatsSpread).toBe(false);
      expect(cell.reads).toHaveLength(ENSEMBLE_GROUPS[at < 10 ? 0 : 1]!.draws.length);
      expect(cell.truePositives).toBeLessThanOrEqual(cell.comments);
      expect(cell.meanAll).toBeLessThan(FLOORS.all);
    }
  });

  it('names the best consensus cell and closes the whole curve on the pre-registered rule', () => {
    const record = RUN();
    expect(record.best).toEqual({
      group: 'all-five',
      jaccard: 0.5,
      minSupport: 2,
      meanAll: 0.2832,
      meanCore: 0.2934,
      deltaAll: -0.0843,
      deltaCore: -0.0768,
    });
    const best = record.consensus.cells.find(
      (cell) => cell.group === 'all-five' && cell.jaccard === 0.5 && cell.minSupport === 2,
    )!;
    expect(best.comments).toBe(312);
    expect(best.truePositives).toBe(167);
    expect(best.reads.every((reading) => reading.key.length > 0)).toBe(true);
    expect(record.verdict.startsWith('ensemble-closed')).toBe(true);
    expect(record.verdict).toContain('20 candidate-pool cells');
    expect(record.verdict).toContain('all-five jaccard 0.5 minSupport 2');
    expect(record.verdict).toContain('0.2832');
    expect(record.verdict).toContain('-8.43 / -7.68');
    expect(record.verdict).toContain('2.11 / 3.45');
    expect(record.verdict).toContain('deployable selection signal');
  });

  it('records the perfect-selector ceiling of every draw and of both pools, and keeps it above the floor', () => {
    const record = RUN();
    expect(record.ceilings.draws).toEqual([
      {
        key: 'R-328',
        emitted: 175,
        truePositives: 72,
        f1: 0.5878,
        coreTruePositives: 70,
        coreF1: 0.614,
      },
      {
        key: 'R-329',
        emitted: 190,
        truePositives: 68,
        f1: 0.5643,
        coreTruePositives: 64,
        coreF1: 0.5766,
      },
      {
        key: 'R-336',
        emitted: 160,
        truePositives: 63,
        f1: 0.5339,
        coreTruePositives: 62,
        coreF1: 0.5636,
      },
      {
        key: 'R-337',
        emitted: 165,
        truePositives: 62,
        f1: 0.5277,
        coreTruePositives: 59,
        coreF1: 0.5438,
      },
      {
        key: 'R-348',
        emitted: 174,
        truePositives: 62,
        f1: 0.5277,
        coreTruePositives: 59,
        coreF1: 0.5438,
      },
    ]);
    expect(record.ceilings.pools).toEqual([
      { key: 'budget-7', truePositives: 96, f1: 0.7138, coreTruePositives: 91, coreF1: 0.7309 },
      { key: 'all-five', truePositives: 101, f1: 0.7372, coreTruePositives: 96, coreF1: 0.7559 },
    ]);
    for (const [at, ceiling] of record.ceilings.draws.entries()) {
      expect(ceiling.f1).toBe(r4((2 * ceiling.truePositives) / (ceiling.truePositives + 173)));
      expect(at).toBeLessThan(5);
      if (ceiling.key === 'R-336' || ceiling.key === 'R-337' || ceiling.key === 'R-348')
        expect(ceiling.truePositives).toBe(
          record.baseline.reads.find((reading) => reading.key === ceiling.key)!.truePositives,
        );
    }
    for (const [at, ceiling] of record.ceilings.pools.entries()) {
      expect(ceiling.truePositives).toBe(record.union.pooled[at]!.truePositives);
      expect(ceiling.f1).toBeGreaterThan(FLOORS.all);
      expect(ceiling.coreF1).toBeGreaterThan(FLOORS.core);
    }
  });

  it('refuses a curve with a missing, empty or uncategorised draw', () => {
    const mats = matrices();
    const cats = categories();
    const missing = { ...mats };
    delete missing['R-328'];
    expect(() => ensembleCurve({ matrices: missing, categories: cats })).toThrow(
      /no matrix was supplied for draw R-328/,
    );
    const empty = clone(mats);
    empty['R-337'].prs = {};
    expect(() => ensembleCurve({ matrices: empty, categories: cats })).toThrow(
      /holds no pull requests/,
    );
    const uncategorised = clone(mats);
    uncategorised['R-348'].prs['owner/unknown'] = { tools: { 'agentix-e': { rows: [] } } };
    expect(() => ensembleCurve({ matrices: uncategorised, categories: cats })).toThrow(
      /committed golden corpus does not hold/,
    );
  });

  it('ignores rows the run flagged unemitted for the baseline as well as for the pool', () => {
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
    const matricesAll = Object.fromEntries(ENSEMBLE_DRAWS.map((draw) => [draw.key, clone(matrix)]));
    const record = ensembleCurve({
      matrices: matricesAll,
      categories: { 'owner/repo': ['bug'] },
    });
    expect(record.baseline.reads.map((reading) => reading.comments)).toEqual([1, 1, 1]);
    expect(record.baseline.reads.map((reading) => reading.truePositives)).toEqual([1, 1, 1]);
    expect(record.union.pooled[0]!.comments).toBe(3);
    expect(record.union.deduped[0]!.comments).toBe(1);
  });

  it('opens the curve when a consensus cell clears both floors and beats both spreads (synthetic fixture)', () => {
    // Five draws, one pull request, one golden. Every draw carries the same matching row (A) and its own
    // non-matching row (B, all words disjoint across draws). The baseline publishes both (F1 0.6667); keeping only
    // the row that at least two draws agree on keeps A and drops B, reading 1.0000.
    const shared = {
      arrival: 0,
      matches: [0],
      text: 'shared finding alpha beta gamma',
      path: 'src/a.ts',
    };
    const noise = [
      'lion tiger bear wolf',
      'apple orange melon pear',
      'river ocean lake pond',
      'violin cello flute harp',
      'copper silver nickel zinc',
    ];
    const matricesAll = Object.fromEntries(
      ENSEMBLE_DRAWS.map((draw, at) => [
        draw.key,
        {
          prs: {
            'owner/repo': {
              tools: {
                'agentix-e': {
                  rows: [
                    shared,
                    { arrival: 1, matches: [], text: noise[at]!, path: `src/b${String(at)}.ts` },
                  ],
                },
              },
            },
          },
        },
      ]),
    );
    const record = ensembleCurve({
      matrices: matricesAll,
      categories: { 'owner/repo': ['bug'] },
    });
    expect(record.baseline.meanAll).toBe(0.6667);
    expect(record.baseline.spreadAll).toBe(0);
    const opened = record.consensus.cells.find((cell) => cell.opens)!;
    expect(opened.group).toBe('budget-7');
    expect(opened.jaccard).toBe(0.5);
    expect(opened.minSupport).toBe(2);
    expect([opened.meanAll, opened.meanCore]).toEqual([1, 1]);
    expect(record.verdict.startsWith('ensemble-open: budget-7 jaccard 0.5 minSupport 2')).toBe(
      true,
    );
    expect(() => assertEnsemble(record)).not.toThrow();
  });
});

describe('the candidate-pool devices read only the row text and path', () => {
  it('builds word sets from lower-cased words longer than three characters and scores Jaccard overlap', () => {
    expect([...wordsOf('The Quick brown FOX! a be to')].sort()).toEqual(['brown', 'quick']);
    expect(wordsOf('').size).toBe(0);
    expect(wordsOf(null).size).toBe(0);
    expect(overlapOf(wordsOf(''), wordsOf(''))).toBe(0);
    expect(overlapOf(wordsOf('alpha beta gamma'), wordsOf('alpha beta gamma'))).toBe(1);
    expect(
      overlapOf(wordsOf('alpha beta gamma delta'), wordsOf('alpha beta epsilon zeta')),
    ).toBeCloseTo(2 / 6, 10);
    expect(overlapOf(wordsOf('alpha beta'), wordsOf('gamma delta'))).toBe(0);
  });

  it('emits rows in arrival order and drops only rows flagged unemitted', () => {
    const rows = [
      { arrival: 2, text: 'c' },
      { arrival: 0, text: 'a', emitted: true },
      { arrival: 1, text: 'b', emitted: false },
      { arrival: 1, text: 'd' },
    ];
    expect(emittedRowsOf({ tools: { 'agentix-e': { rows } } }).map((row) => row['text'])).toEqual([
      'a',
      'd',
      'c',
    ]);
    expect(emittedRowsOf(undefined)).toEqual([]);
    expect(emittedRowsOf({ tools: { 'agentix-e': { rows: [] } } })).toEqual([]);
  });

  it('keys an exact duplicate by path, line and whitespace-normalised text', () => {
    expect(dedupeKeyOf({ path: 'src/a.ts', line: 4, text: 'Alpha   Beta\nGamma' })).toBe(
      'src/a.ts|4|alpha beta gamma',
    );
    expect(dedupeKeyOf(undefined)).toBe('||');
    expect(dedupeKeyOf({ path: 'src/a.ts', line: 4, text: 'alpha beta gamma' })).not.toBe(
      dedupeKeyOf({ path: 'src/a.ts', line: 5, text: 'alpha beta gamma' }),
    );
  });

  it('never reads a match: two matrices differing only in matches select the same rows', () => {
    const base = matrices();
    const blinded = clone(base);
    for (const matrix of Object.values(blinded) as { prs: Record<string, any> }[])
      for (const pr of Object.values(matrix.prs))
        for (const row of pr.tools?.['agentix-e']?.rows ?? []) row.matches = [];
    const cats = categories();
    const first = ensembleCurve({ matrices: base, categories: cats });
    const second = ensembleCurve({ matrices: blinded, categories: cats });
    expect(second.consensus.cells.map((cell) => cell.reads.map((read) => read.comments))).toEqual(
      first.consensus.cells.map((cell) => cell.reads.map((read) => read.comments)),
    );
    expect(second.union.pooled.map((entry) => entry.comments)).toEqual(
      first.union.pooled.map((entry) => entry.comments),
    );
    expect(second.union.deduped.map((entry) => entry.comments)).toEqual(
      first.union.deduped.map((entry) => entry.comments),
    );
  });
});

describe('the ensemble record refuses arithmetic that disagrees with itself', () => {
  it('passes the committed record and names the curve it checked', () => {
    const line = assertEnsemble(RUN());
    expect(line).toContain('ensemble green: 20 cells');
    expect(line).toContain('2 groups');
    expect(line).toContain('baseline 0.3675 / 0.3702');
    expect(line).toContain('best all-five 0.5/2 0.2832 / 0.2934');
    expect(line).toContain('opens=false');
  });

  it.each([
    ['version', (record: TamperRecord) => (record.version = 'other'), /unknown ensemble version/],
    [
      'draws count',
      (record: TamperRecord) => record.source.draws.pop(),
      /five committed folded draws/,
    ],
    [
      'draw key',
      (record: TamperRecord) => (record.source.draws[0].key = 'R-999'),
      /does not name its run, matrix, budget and rows/,
    ],
    [
      'draw run',
      (record: TamperRecord) => (record.source.draws[0].run = '0'),
      /does not name its run, matrix, budget and rows/,
    ],
    [
      'draw matrix',
      (record: TamperRecord) => (record.source.draws[0].matrix = 'other.json'),
      /does not name its run, matrix, budget and rows/,
    ],
    [
      'draw budget',
      (record: TamperRecord) => (record.source.draws[0].budget = 99),
      /does not name its run, matrix, budget and rows/,
    ],
    [
      'draw rows',
      (record: TamperRecord) => (record.source.draws[0].rows = -1),
      /does not name its run, matrix, budget and rows/,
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
      /baseline does not read the three committed budget-7 draws/,
    ],
    [
      'baseline order',
      (record: TamperRecord) => (record.baseline.reads[0].key = 'R-999'),
      /reads its draws in a different order/,
    ],
    [
      'baseline comments type',
      (record: TamperRecord) => (record.baseline.reads[0].comments = 1.5),
      /non-integer comments/,
    ],
    [
      'baseline empty draw',
      (record: TamperRecord) => {
        const read = record.baseline.reads[0];
        read.comments = 0;
        read.truePositives = 0;
        read.coreTruePositives = 0;
        read.f1 = 0;
        read.coreF1 = 0;
      },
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
    ['groups count', (record: TamperRecord) => record.groups.pop(), /every candidate-pool group/],
    [
      'group key',
      (record: TamperRecord) => (record.groups[0].key = 'nope'),
      /does not name its draws/,
    ],
    [
      'group draws',
      (record: TamperRecord) => record.groups[0].draws.pop(),
      /does not name its draws/,
    ],
    [
      'union pooled count',
      (record: TamperRecord) => record.union.pooled.pop(),
      /does not pool every group/,
    ],
    [
      'union deduped count',
      (record: TamperRecord) => record.union.deduped.pop(),
      /does not dedupe every pool/,
    ],
    [
      'union pooled key',
      (record: TamperRecord) => (record.union.pooled[0].key = 'other'),
      /reads a different group/,
    ],
    [
      'union pooled comments',
      (record: TamperRecord) => {
        const cell = record.union.pooled[0];
        cell.comments += 1;
        cell.f1 = r4((2 * cell.truePositives) / (cell.comments + 173));
        cell.coreF1 = r4((2 * cell.coreTruePositives) / (cell.comments + 158));
      },
      /does not pool every emitted row/,
    ],
    [
      'union deduped larger than pool',
      (record: TamperRecord) => {
        const cell = record.union.deduped[0];
        cell.comments = record.union.pooled[0].comments + 1;
        cell.f1 = r4((2 * cell.truePositives) / (cell.comments + 173));
        cell.coreF1 = r4((2 * cell.coreTruePositives) / (cell.comments + 158));
      },
      /deduped pool is larger than its pool/,
    ],
    [
      'union deduped more positives',
      (record: TamperRecord) => {
        const cell = record.union.deduped[1];
        cell.truePositives += 1;
        cell.f1 = r4((2 * cell.truePositives) / (cell.comments + 173));
      },
      /deduped pool claims more positives than its pool/,
    ],
    [
      'consensus grid jaccard',
      (record: TamperRecord) => (record.consensus.grid.jaccard[0] = 0.4),
      /does not hold the consensus grid/,
    ],
    [
      'consensus grid support',
      (record: TamperRecord) => (record.consensus.grid.minSupport = [2]),
      /does not hold the consensus grid/,
    ],
    [
      'cells count',
      (record: TamperRecord) => record.consensus.cells.pop(),
      /one consensus cell per named threshold and support/,
    ],
    [
      'unknown cell group',
      (record: TamperRecord) => (record.consensus.cells[0].group = 'nope'),
      /unknown consensus cell/,
    ],
    [
      'unknown cell jaccard',
      (record: TamperRecord) => (record.consensus.cells[0].jaccard = 0.55),
      /unknown consensus cell/,
    ],
    [
      'duplicate cell',
      (record: TamperRecord) => (record.consensus.cells[1] = clone(record.consensus.cells[0])),
      /two cells for/,
    ],
    [
      'missing read',
      (record: TamperRecord) => record.consensus.cells[0].reads.pop(),
      /does not read every draw of its group/,
    ],
    [
      'read order',
      (record: TamperRecord) => (record.consensus.cells[0].reads[0].key = 'R-999'),
      /different order/,
    ],
    [
      'non-integer comments',
      (record: TamperRecord) => (record.consensus.cells[0].reads[0].comments = 1.5),
      /non-integer comments/,
    ],
    [
      'positives above rows',
      (record: TamperRecord) => (record.consensus.cells[0].reads[0].truePositives = 9999),
      /more positives than rows/,
    ],
    [
      'core above all',
      (record: TamperRecord) => (record.consensus.cells[0].reads[0].coreTruePositives = 9999),
      /more Core positives/,
    ],
    [
      'f1 formula',
      (record: TamperRecord) => (record.consensus.cells[0].reads[0].f1 = 0.9999),
      /F1 is not its own two counts/,
    ],
    [
      'core f1 formula',
      (record: TamperRecord) => (record.consensus.cells[0].reads[0].coreF1 = 0.9999),
      /Core F1 is not its own two counts/,
    ],
    [
      'comments sum',
      (record: TamperRecord) => (record.consensus.cells[0].comments += 1),
      /comments are not its draws' sum/,
    ],
    [
      'positives sum',
      (record: TamperRecord) => (record.consensus.cells[0].truePositives += 1),
      /positives are not its draws' sum/,
    ],
    [
      'cell mean all',
      (record: TamperRecord) => (record.consensus.cells[0].meanAll = 0.9999),
      /mean is not its draws' mean/,
    ],
    [
      'cell mean core',
      (record: TamperRecord) => (record.consensus.cells[0].meanCore = 0.9999),
      /mean is not its draws' mean/,
    ],
    [
      'all delta',
      (record: TamperRecord) => (record.consensus.cells[0].deltaAll = 0.5),
      /all delta is not from the baseline/,
    ],
    [
      'core delta',
      (record: TamperRecord) => (record.consensus.cells[0].deltaCore = 0.5),
      /Core delta is not from the baseline/,
    ],
    [
      'floor claim',
      (record: TamperRecord) => (record.consensus.cells[0].clearsBothFloors = true),
      /floor claim is not its own mean/,
    ],
    [
      'spread claim',
      (record: TamperRecord) => (record.consensus.cells[0].beatsSpread = true),
      /spread claim is not its own delta/,
    ],
    [
      'open claim',
      (record: TamperRecord) => (record.consensus.cells[0].opens = true),
      /open claim is not its own two clauses/,
    ],
    [
      'ceiling draws count',
      (record: TamperRecord) => record.ceilings.draws.pop(),
      /ceiling for every committed draw/,
    ],
    [
      'ceiling draw key',
      (record: TamperRecord) => (record.ceilings.draws[0].key = 'R-999'),
      /reads a different draw/,
    ],
    [
      'ceiling emitted',
      (record: TamperRecord) => (record.ceilings.draws[0].emitted = 0),
      /does not name its emitted rows/,
    ],
    [
      'ceiling positives above rows',
      (record: TamperRecord) => (record.ceilings.draws[0].truePositives = 9999),
      /ceiling F1 is not its own positives/,
    ],
    [
      'ceiling core above all',
      (record: TamperRecord) => (record.ceilings.draws[0].coreTruePositives = 9999),
      /more Core positives than all positives/,
    ],
    [
      'ceiling non-integer',
      (record: TamperRecord) => (record.ceilings.draws[0].coreTruePositives = 1.5),
      /non-integer coreTruePositives/,
    ],
    [
      'ceiling core f1',
      (record: TamperRecord) => (record.ceilings.draws[0].coreF1 = 0.9999),
      /ceiling Core F1 is not its own positives/,
    ],
    [
      'pool ceilings count',
      (record: TamperRecord) => record.ceilings.pools.pop(),
      /ceiling for every pool/,
    ],
    [
      'pool ceiling key',
      (record: TamperRecord) => (record.ceilings.pools[0].key = 'other'),
      /reads a different group/,
    ],
    [
      'pool ceiling positives',
      (record: TamperRecord) => {
        const ceiling = record.ceilings.pools[0];
        ceiling.truePositives = record.union.pooled[0].truePositives - 1;
        ceiling.f1 = r4((2 * ceiling.truePositives) / (ceiling.truePositives + 173));
      },
      /is not its own pool's positives/,
    ],
    [
      'pool ceiling core positives',
      (record: TamperRecord) => {
        const ceiling = record.ceilings.pools[1];
        ceiling.coreTruePositives = record.union.pooled[1].coreTruePositives - 1;
        ceiling.coreF1 = r4((2 * ceiling.coreTruePositives) / (ceiling.coreTruePositives + 158));
      },
      /is not its own pool's Core positives/,
    ],
    [
      'best group',
      (record: TamperRecord) => (record.best.group = 'budget-7'),
      /best cell is not the highest/,
    ],
    [
      'best jaccard',
      (record: TamperRecord) => (record.best.jaccard = 0.6),
      /best cell is not the highest/,
    ],
    [
      'best minSupport',
      (record: TamperRecord) => (record.best.minSupport = 3),
      /best cell is not the highest/,
    ],
    [
      'best meanAll',
      (record: TamperRecord) => (record.best.meanAll = 0.9999),
      /best cell is not the highest/,
    ],
    [
      'best meanCore',
      (record: TamperRecord) => (record.best.meanCore = 0.9999),
      /best cell is not the highest/,
    ],
    [
      'best deltaAll',
      (record: TamperRecord) => (record.best.deltaAll = 0.5),
      /best cell is not the highest/,
    ],
    [
      'best deltaCore',
      (record: TamperRecord) => (record.best.deltaCore = 0.5),
      /best cell is not the highest/,
    ],
    [
      'verdict',
      (record: TamperRecord) => (record.verdict = 'ensemble-open: nope'),
      /verdict claims an opening/,
    ],
  ])('refuses a tampered record: %s', (_name, tamper, pattern) => {
    const record = clone(RUN());
    tamper(record);
    expect(() => assertEnsemble(record)).toThrow(pattern);
  });

  it('refuses a non-object record as an unknown version rather than throwing a type error', () => {
    expect(() => assertEnsemble(null)).toThrow(/unknown ensemble version/);
    expect(() => assertEnsemble({ version: ENSEMBLE_VERSION })).toThrow(
      /does not hold the five committed folded draws/,
    );
  });
});
