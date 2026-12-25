/**
 * **A fused list is a function of both arms, and the reason is arithmetic rather than taste** (R-347, capability #21:
 * an answer survives a checkout the tool may not read).
 *
 * The refused-checkout answer ranks files by fusing the agent's own list with the file-level arm by reciprocal rank.
 * The unit suite holds the fusion's four claims: a path both arms rank can lead although neither put it first; a path
 * one arm never ranked is not penalised; a repeated path inside one arm counts once; and a zero-weighted arm is
 * removed rather than admitted at score zero.
 */
import { describe, expect, it } from 'vitest';

import { RRF_K, reciprocalRankFusion } from '../../packages/intelligence/src/search/fusion.js';

describe('a fused list is a function of both arms', () => {
  it('lets a path both arms rank lead although neither arm put it first', () => {
    const fused = reciprocalRankFusion([
      { name: 'declarations', ranked: ['a.ts', 'b.ts'] },
      { name: 'file-level', ranked: ['c.ts', 'b.ts'] },
    ]);
    expect(fused.k).toBe(RRF_K);
    expect(fused.ranked).toEqual(['b.ts', 'a.ts', 'c.ts']);
    const top = fused.scores[0];
    expect(top?.path).toBe('b.ts');
    expect(top?.score).toBeCloseTo(2 / (RRF_K + 2), 10);
    expect(top?.arms).toEqual({
      declarations: 1 / (RRF_K + 2),
      'file-level': 1 / (RRF_K + 2),
    });
    // **Every arm's contribution is published per path**, so a reader can see which list carried an answer.
    expect(fused.scores).toHaveLength(3);
    expect(fused.scores.every((entry) => Object.keys(entry.arms).length >= 1)).toBe(true);
  });

  it('does not penalise a path one arm never ranked', () => {
    const fused = reciprocalRankFusion([
      { name: 'declarations', ranked: ['a.ts'] },
      { name: 'file-level', ranked: ['b.ts'] },
    ]);
    const b = fused.scores.find((entry) => entry.path === 'b.ts');
    expect(b?.score).toBeCloseTo(1 / (RRF_K + 1), 10);
    expect(b?.arms).toEqual({ 'file-level': 1 / (RRF_K + 1) });
  });

  it('counts a path repeated inside one arm once, at its best position', () => {
    const fused = reciprocalRankFusion([
      { name: 'declarations', ranked: ['a.ts', 'b.ts', 'a.ts'] },
      { name: 'file-level', ranked: [] },
    ]);
    const a = fused.scores.find((entry) => entry.path === 'a.ts');
    expect(a?.arms).toEqual({ declarations: 1 / (RRF_K + 1) });
    expect(a?.score).toBeCloseTo(1 / (RRF_K + 1), 10);
  });

  it('removes a zero-weighted arm, cuts to the limit, and breaks ties by path', () => {
    const arms = [
      { name: 'declarations', ranked: ['b.ts'] },
      { name: 'file-level', ranked: ['a.ts'] },
    ];
    const tie = reciprocalRankFusion(arms);
    expect(tie.ranked).toEqual(['a.ts', 'b.ts']);
    const cut = reciprocalRankFusion(arms, { limit: 1 });
    expect(cut.ranked).toEqual(['a.ts']);
    // **The cut is a view**: the full list is still published in `scores`.
    expect(cut.scores).toHaveLength(2);
    const removed = reciprocalRankFusion(arms, { weights: { 'file-level': 0 } });
    expect(removed.ranked).toEqual(['b.ts']);
    expect(removed.scores).toHaveLength(1);
    const empty = reciprocalRankFusion([]);
    expect(empty.ranked).toEqual([]);
    expect(empty.scores).toEqual([]);
  });
});
