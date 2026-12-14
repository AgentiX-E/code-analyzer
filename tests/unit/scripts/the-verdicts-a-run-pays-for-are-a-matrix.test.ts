/**
 * **A score is a maximum matching, and the board that scored without one was reporting a lower bound.**
 *
 * `scripts/lib/judge-matrix.mjs` turns the verdicts a judge returned into the number the metric asks for: how many
 * *distinct* goldens the emitted comments cover between them. The Martian lane used to answer that with a first-match
 * walk, which is order-dependent and can under-count, and §285 records the correction. **So the tests below are about two
 * properties and not one**: the matching credits what a walk cannot, and the ceiling is a bound rather than a search.
 *
 * **Why a property test on permutations.** The claim under test is *"the figure does not depend on the order the
 * comments are listed in"*, and a single example can only show that it does not for that example. Three rows over three
 * goldens have six orderings; the test walks all six and asserts one number, which is the whole content of the claim.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import type { JudgeMatrix } from '../../../scripts/lib/judge-matrix.mjs';

import {
  MATRIX_VERSION,
  armOf,
  auditMatrix,
  ceilingOf,
  curveOf,
  greedyCount,
  laneBreakdown,
  matchingOf,
  shippedOf,
} from '../../../scripts/lib/judge-matrix.mjs';

const ROOT = join(import.meta.dirname, '..', '..', '..');

/**
 * **One entry of a hand-written fixture, with the question the compiler asks answered once.**
 *
 * Every list below is written by this file, so an index that does not exist is a mistake in the fixture rather than a
 * case the code under test has to survive - and `noUncheckedIndexedAccess` is right to ask. Answering it in one helper
 * keeps the cases readable and turns a missing entry into a sentence rather than a `TypeError` five lines later.
 */
function pick<T>(list: readonly T[], at: number): T {
  const value = list[at];
  if (value === undefined) throw new Error(`the fixture has no entry ${String(at)}`);
  return value;
}
const row = (i: number, matches: number[]) => ({
  i,
  text: `comment ${String(i)}`,
  path: 'a.ts',
  line: i + 1,
  lane: 'correctness',
  severity: 'Minor',
  matches,
  unanswered: 0,
});

/** One pull request with a known answer at every budget, used by the curve and ceiling cases. */
const armOf3 = {
  tool: 'ours',
  goldens: 3,
  pullRequests: [
    { pr: 'p1', goldens: 3, ranked: true, rows: [row(0, [0]), row(1, [0]), row(2, [1])] },
  ],
};

describe('how many goldens a set of comments covers', () => {
  it('credits a golden the first-match walk has to give up on', () => {
    // A claims both goldens and B claims only the first. **A walk in this order gives A the first golden, then finds B's
    // claim taken and stops at one**; the matching gives B the first and A the second, which is two.
    const rows = [row(0, [0, 1]), row(1, [0])];
    expect(greedyCount(rows)).toBe(1);
    expect(matchingOf(rows).truePositives).toBe(2);
  });

  it('does not move when the same rows are listed in another order', () => {
    const rows = [row(0, [0]), row(1, [0, 1]), row(2, [1, 2])];
    const credit = matchingOf(rows).truePositives;
    const orderings = [
      [0, 1, 2],
      [0, 2, 1],
      [1, 0, 2],
      [1, 2, 0],
      [2, 0, 1],
      [2, 1, 0],
    ];
    for (const ordering of orderings) {
      expect(matchingOf(ordering.map((at) => pick(rows, at))).truePositives).toBe(credit);
    }
    // **And the walk is the thing that moves**, which is why it is recorded beside the matching rather than instead of it.
    const walked = new Set(
      orderings.map((ordering) => greedyCount(ordering.map((at) => pick(rows, at)))),
    );
    expect(walked.size).toBeGreaterThan(1);
  });

  it('gives one golden to one comment, so two comments on one golden are one credit', () => {
    expect(matchingOf([row(0, [0]), row(1, [0])]).truePositives).toBe(1);
  });
});

describe('the curve a recorded order produces', () => {
  it('emits the first k rows of each pull request and nothing else', () => {
    const curve = curveOf(armOf3, [1, 2, 3]);
    expect(curve.map((point) => point.emitted)).toEqual([1, 2, 3]);
    // At k=2 the two comments are both about golden 0, so the second one buys nothing: a fact about the ranking, and the
    // reason the ceiling below is worth computing.
    expect(curve.map((point) => point.truePositives)).toEqual([1, 1, 2]);
  });

  it('reports a budget larger than the arm as the arm, not as an error', () => {
    const point = pick(curveOf(armOf3, [12]), 0);
    expect(point.emitted).toBe(3);
    expect(point.truePositives).toBe(2);
  });

  it('carries all three weightings, because one F1 hides which trade a tool is making', () => {
    const point = pick(curveOf(armOf3, [1]), 0);
    expect(point.f05).toBeGreaterThan(point.f1);
    expect(point.f1).toBeGreaterThan(point.f2);
  });

  it('rebuilds the shipped point from every row the arm emitted', () => {
    const shipped = shippedOf(armOf3);
    expect(shipped.emitted).toBe(3);
    expect(shipped.truePositives).toBe(2);
    expect(shipped.f1).toBeCloseTo((2 * 2) / (3 + 3), 4);
  });
});

describe('the ceiling no ordering can beat', () => {
  it('reaches a golden the recorded order spends two comments on', () => {
    // Three goldens, three comments: two about the first. The full matching is two, so at k=2 a perfect ordering could
    // already hold both - and the recorded order holds one.
    const curve = pick(curveOf(armOf3, [2]), 0);
    const ceiling = pick(ceilingOf(armOf3, [2]), 0);
    expect(curve.truePositives).toBe(1);
    expect(ceiling.truePositives).toBe(2);
    expect(ceiling.f1).toBeGreaterThan(curve.f1);
  });

  it('is the sum of min(k, the pull request’s own reach), not a greedy choice', () => {
    const two = {
      tool: 'ours',
      goldens: 4,
      pullRequests: [
        { pr: 'p1', goldens: 3, ranked: true, rows: [row(0, [0]), row(1, [1]), row(2, [2])] },
        { pr: 'p2', goldens: 1, ranked: true, rows: [row(0, [0]), row(1, []), row(2, [])] },
      ],
    };
    // p1 can reach 3 at k=3; p2 can reach 1 at k=1 and never more.
    expect(pick(ceilingOf(two, [1]), 0).truePositives).toBe(1 + 1);
    expect(pick(ceilingOf(two, [2]), 0).truePositives).toBe(2 + 1);
    expect(pick(ceilingOf(two, [3]), 0).truePositives).toBe(3 + 1);
    expect(pick(ceilingOf(two, [4]), 0).truePositives).toBe(3 + 1);
  });

  it('dominates every permutation of the same rows', () => {
    const rows = [row(0, [0]), row(1, [0, 1]), row(2, [2])];
    const permutations = [
      [0, 1, 2],
      [0, 2, 1],
      [1, 0, 2],
      [1, 2, 0],
      [2, 0, 1],
      [2, 1, 0],
    ];
    for (const permutation of permutations) {
      const arm = {
        tool: 'ours',
        goldens: 3,
        pullRequests: [
          { pr: 'p1', goldens: 3, ranked: true, rows: permutation.map((at) => pick(rows, at)) },
        ],
      };
      for (const budget of [1, 2, 3]) {
        const point = pick(curveOf(arm, [budget]), 0);
        const ceiling = pick(ceilingOf(arm, [budget]), 0);
        expect(point.truePositives).toBeLessThanOrEqual(ceiling.truePositives);
      }
    }
  });
});

describe('a record is checked before it is believed', () => {
  const base = (
    tools: Record<string, { ranked: boolean; rows: ReturnType<typeof row>[] }>,
  ): JudgeMatrix => ({
    version: MATRIX_VERSION,
    prs: { p1: { goldens: 2, tools } },
  });

  it('accepts a matrix whose rows are inside their pull request', () => {
    const audited = auditMatrix(base({ ours: { ranked: true, rows: [row(0, [0, 1])] } }));
    expect(audited).toMatchObject({
      prs: 1,
      tools: 1,
      rows: 1,
      judgedPairs: 2,
      matchedPairs: 2,
      unanswered: 0,
    });
  });

  it('refuses a golden index the pull request does not have', () => {
    // **The defect this catches is a merge across pull requests**: two pull requests both number their goldens from zero,
    // so an index of 2 on a pull request with two goldens is a row from somewhere else wearing this one's name.
    expect(() => auditMatrix(base({ ours: { ranked: true, rows: [row(0, [2])] } }))).toThrow(
      /matches golden 2 of 2/,
    );
  });

  it('refuses the same golden credited twice in one row', () => {
    expect(() => auditMatrix(base({ ours: { ranked: true, rows: [row(0, [1, 1])] } }))).toThrow(
      /twice/,
    );
  });

  it('refuses a version it does not know rather than reading it optimistically', () => {
    expect(() =>
      auditMatrix({ version: 'judge-matrix-v0', prs: { p1: { goldens: 1, tools: {} } } }),
    ).toThrow(/knows judge-matrix-v1/);
  });

  it('separates the pairs that were asked from the ones that came back true', () => {
    // **Two quantities, and reading one as the other is how a 4 241-pair bill was published as 262.** Every candidate is
    // asked about every golden, so what a run paid for is `Σ rows × goldens` - the number the ceiling and the bill are
    // both priced against. What came back true is the share of them that matched, and it is smaller by construction. A
    // record that reported the second under the first's name would under-price every future dispatch.
    const audited = auditMatrix(
      base({ ours: { ranked: true, rows: [row(0, [0]), row(1, [1]), row(2, [])] } }),
    );
    expect(audited).toMatchObject({ rows: 3, judgedPairs: 6, matchedPairs: 2 });
  });
});

describe('which lane’s comments carry the goldens', () => {
  it('counts what a lane emitted beside what it carried', () => {
    const arm = {
      tool: 'ours',
      goldens: 2,
      pullRequests: [
        {
          pr: 'p1',
          goldens: 2,
          ranked: true,
          rows: [
            { ...row(0, [0]), lane: 'correctness' },
            { ...row(1, []), lane: 'correctness' },
            { ...row(2, [1]), lane: 'security' },
          ],
        },
      ],
    };
    expect(laneBreakdown(arm)).toEqual([
      { lane: 'correctness', emitted: 2, carrying: 1 },
      { lane: 'security', emitted: 1, carrying: 1 },
    ]);
  });
});

describe('the committed record', () => {
  const matrixPath = join(ROOT, 'benchmarks', 'martian-judge-matrix.json');
  const fieldPath = join(ROOT, 'benchmarks', 'field-comparison.json');

  it.skipIf(!existsSync(matrixPath))('passes its own audit', () => {
    const matrix = JSON.parse(readFileSync(matrixPath, 'utf8'));
    const audited = auditMatrix(matrix);
    expect(audited.prs).toBeGreaterThan(0);
    expect(audited.rows).toBeGreaterThan(audited.prs);
  });

  it.skipIf(!existsSync(matrixPath) || !existsSync(fieldPath))(
    'reproduces every published row it claims to describe',
    () => {
      // **The guard the curve script applies, applied here too**: a matrix whose rebuilt point is not the published
      // point is a record of a different emission, and every cut derived from it would be a table beside a figure rather
      // than about one.
      const matrix = JSON.parse(readFileSync(matrixPath, 'utf8'));
      const field = JSON.parse(readFileSync(fieldPath, 'utf8'));
      for (const published of (field as { rows?: { tool: string; tp: number }[] }).rows ?? []) {
        const arm = armOf(matrix, published.tool);
        if (arm === null) continue;
        expect(shippedOf(arm).truePositives).toBe(published.tp);
      }
    },
  );

  it.skipIf(!existsSync(matrixPath) || !existsSync(fieldPath))(
    'says the same number of pairs the table said it paid for',
    () => {
      // **Two files describe one dispatch, so they must agree about its bill.** The curve recomputes the pairs from the
      // rows (`Σ rows × goldens`) while the table carries the count its judge loop spent, and a disagreement means one of
      // the two is pricing a different run - the defect that stood on this board as `262` beside `4 241`.
      const matrix = JSON.parse(readFileSync(matrixPath, 'utf8'));
      const field = JSON.parse(readFileSync(fieldPath, 'utf8')) as {
        matrix?: { pairs?: number };
      };
      if (field.matrix?.pairs === undefined) return;
      expect(auditMatrix(matrix).judgedPairs).toBe(field.matrix.pairs);
    },
  );
});
