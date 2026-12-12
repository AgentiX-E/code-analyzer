// §86.3's test thinned a pool nobody posts, and the error was two points against ourselves
//
// **The registration:** *cut our list to the number they post and re-score; if precision at that volume is at least twice
// precision at ours, the gap is volume.* **The implementation:** every row whose `actionable` flag was set — the emission
// gate, before `OUR_SHIPPED_CUT` drops the `test` category, drops test paths and keeps twelve per pull request.
//
// **The gate is not a list a reader ever sees.** Thinning it spends the competitor's volume on findings this reviewer would
// never have posted, and on run `48708326353` that is the difference between **21.03 %** and **23.29 %** F1 at the same
// volume: a two-point error in the direction that understates our own product. **A correction that raises our number is
// the one to hold to the strictest standard**, which is why the ground here is the registered sentence and not the size of
// the improvement.
//
// **And the corrected reading settles the question the test exists for**: precision 60.00 % at their volume against
// 56.88 % at ours, a ratio of **1.05** against the 2× line — so the lead is not an artefact of how much we say.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { shippedPool } from '../../../scripts/lib/shipped-pool.mjs';

/** A finding as the pool holds one, with only the fields the cut reads. */
const finding = (path: string, score: number, extra: Record<string, unknown> = {}) => ({
  pr: 'o/r#1',
  path,
  startLine: 1,
  score,
  actionable: true,
  category: 'logic',
  matchedGoldens: [1],
  ...extra,
});

const shared = (...rows: Array<{ pr: string; ours: ReturnType<typeof finding>[] }>) => ({ rows });

describe('shippedPool — the list a volume test thins is the list the product posts', () => {
  it('drops a test-path finding even when it is the highest-scoring one in the pool', () => {
    const pool = shippedPool(
      shared({ pr: 'o/r#1', ours: [finding('src/a.test.ts', 0.99), finding('src/a.ts', 0.5)] }),
    );
    expect(pool).toHaveLength(1);
    expect(pool[0]?.path).toBe('src/a.ts');
  });

  /**
   * **The gate is upstream of the artifact, and this selection does not repeat it.** `OUR_SHIPPED_CUT` is drop / drop-path
   * / budget only, because every row an artifact carries already passed the emission gate when the run wrote it - so a
   * finding without `actionable` is not one this module has to judge.
   */
  it('does not re-apply the emission gate, because the artifact rows already passed it', () => {
    const pool = shippedPool(
      shared({ pr: 'o/r#1', ours: [finding('src/a.ts', 0.9, { actionable: false })] }),
    );
    expect(pool).toHaveLength(1);
  });

  it('drops the `test` category, which is the other half of the shipped cut', () => {
    const pool = shippedPool(
      shared({ pr: 'o/r#1', ours: [finding('src/a.ts', 0.9, { category: 'test' })] }),
    );
    expect(pool).toEqual([]);
  });

  it('keeps twelve per pull request and not twelve across the row set', () => {
    const thirteen = Array.from({ length: 13 }, (_, at) => finding('src/a.ts', 1 - at / 100));
    const other = Array.from({ length: 3 }, () => ({
      ...finding('src/b.ts', 0.5),
      pr: 'o/r#2',
    }));
    expect(
      shippedPool(shared({ pr: 'o/r#1', ours: thirteen }, { pr: 'o/r#2', ours: other })),
    ).toHaveLength(15);
  });

  it('is the selection the command uses, asserted in the source rather than by reading the run', () => {
    // **A test that only exercised the module would pass while the command thinned the old pool**, which is exactly the
    // defect: the registration lived in prose and the command had its own copy of the selection.
    const source = readFileSync(
      join(import.meta.dirname, '..', '..', '..', 'scripts', 'aacr-like-for-like.mjs'),
      'utf8',
    );
    expect(source).toContain("from './lib/shipped-pool.mjs'");
    expect(source).toContain('shippedPool(shared)');
    // **The pool that was thinned is gone**, and its absence is the repair.
    expect(source).not.toContain("finding?.['actionable'] === true");
  });
});
