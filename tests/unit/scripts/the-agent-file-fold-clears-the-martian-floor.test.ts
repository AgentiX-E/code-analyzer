/**
 * **The reading agent's per-file fold clears both Martian floors on the paid confirmation.** (R-328, §375)
 *
 * The §374 pre-registration predicted all 0.4244 / Core 0.4316 from the folded verdict table. Run 51382718230 judged
 * the folded comments themselves and read all 0.4138 / Core 0.4204 on 175 comments: 3.28 / 3.52 points over the
 *R-320 arm and 2.80 / 4.69 over the floors. This file holds the committed artifact to its own arithmetic: the record
 * names its fold, the counters show it ran, the matrix recomputes both denominators, and the prediction is quoted beside
 * the measurement rather than replaced by it.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { matchingOf } from '../../../scripts/lib/judge-matrix.mjs';
import { profileIndex } from '../../../scripts/lib/corpus-profile.mjs';
import { goldenCategoriesOf } from '../../../scripts/martian-pooled-price.mjs';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const read = (path: string) => JSON.parse(readFileSync(join(ROOT, 'benchmarks', path), 'utf8'));

const HARNESS = read('martian-harness-agent-fold.json');
const FIELD = read('martian-field-agent-fold.json');
const COMPARISON = read('martian-pool-comparison-agent-fold.json');
const MATRIX = read('martian-pool-matrix-agent-fold.json');
const PREDICTION = read('martian-agent-fold.json');
const CATEGORIES = goldenCategoriesOf(join(ROOT, 'benchmarks', 'martian', 'golden_comments'));

const rate = (value: number) => Math.round(value * 10_000) / 10_000;

function reading(profile: 'all' | 'core') {
  let comments = 0;
  let truePositives = 0;
  let goldens = 0;
  for (const [url, pr] of Object.entries<{
    tools: Record<string, { rows: Array<{ emitted?: boolean; matches?: number[] }> }>;
  }>(MATRIX.prs)) {
    const categories = CATEGORIES[url] as Array<string | null | undefined> | undefined;
    if (!Array.isArray(categories)) throw new Error(`no golden categories for ${url}`);
    const index = profileIndex(categories, profile);
    const rows = (pr.tools['agentix-e']!.rows ?? []).filter((row) => row?.emitted !== false);
    const edges = rows.map((row) => {
      const matched = new Set<number>();
      for (const golden of row.matches ?? []) {
        const remapped = profile === 'all' ? golden : index.get(golden);
        if (remapped !== undefined) matched.add(remapped);
      }
      return { matches: [...matched] };
    });
    comments += edges.length;
    truePositives += matchingOf(edges as unknown as Parameters<typeof matchingOf>[0]).truePositives;
    goldens += profile === 'all' ? categories.length : index.size;
  }
  const precision = truePositives / comments;
  const recall = truePositives / goldens;
  return {
    comments,
    truePositives,
    falsePositives: comments - truePositives,
    falseNegatives: goldens - truePositives,
    goldens,
    precision: rate(precision),
    recall: rate(recall),
    f1: rate((2 * precision * recall) / (precision + recall)),
  };
}

describe('the fold confirmation is accepted on its pre-registered conditions', () => {
  it('records the fold arm, fifty scored pull requests and no fallback or unanswered pair', () => {
    expect(FIELD.run.id).toBe('51382718230');
    expect(FIELD.configuration.agent).toBe('on');
    expect(FIELD.configuration.agentFold).toBe('file');
    expect(FIELD.corpus).toMatchObject({ pullRequests: 50, goldens: 173 });
    expect(FIELD.judge.unanswered).toBe(0);
    expect(HARNESS.prsScored).toBe(50);
    expect(HARNESS.totalFindings).toBe(175);
    expect(HARNESS.configuration.agent).toBe('on');
    expect(HARNESS.configuration.agentFold).toBe('file');
    expect(HARNESS.configuration.preCap).toEqual({ candidates: 176, emitted: 175 });
    expect(HARNESS.agentArm.options.fold).toBe('file');
    expect(HARNESS.agentArm.counters).toMatchObject({
      noRepository: 0,
      checkoutFailures: 0,
      foldedSites: 53,
      foldedConcerns: 131,
      foldedRemoved: 78,
    });
    expect(COMPARISON.prsScored).toBe(50);
    expect(COMPARISON.judgeUnanswered).toBe(0);
    expect(HARNESS.generationSpend).toMatchObject({
      calls: 1826,
      failures: 0,
      retries: 0,
      unpricedCalls: 0,
    });
  });

  it('recomputes the all-173 reading from the matrix: 175 comments, 72 TP, F1 0.4138', () => {
    const all = reading('all');
    expect(all).toEqual({
      comments: 175,
      truePositives: 72,
      falsePositives: 103,
      falseNegatives: 101,
      goldens: 173,
      precision: 0.4114,
      recall: 0.4162,
      f1: 0.4138,
    });
    expect(FIELD.rows[0]).toMatchObject({
      candidates: 175,
      tp: 72,
      fp: 103,
      fn: 101,
      goldens: 173,
      precision: 0.4114,
      recall: 0.4162,
      f1: 0.4138,
    });
    expect(COMPARISON.rows[0]).toMatchObject({
      candidates: 175,
      tp: 72,
      fp: 103,
      fn: 101,
      precision: 0.4114,
      recall: 0.4162,
      f1: 0.4138,
    });
  });

  it('recomputes the Core-158 reading from the same matrix: 70 TP, F1 0.4204', () => {
    expect(reading('core')).toEqual({
      comments: 175,
      truePositives: 70,
      falsePositives: 105,
      falseNegatives: 88,
      goldens: 158,
      precision: 0.4,
      recall: 0.443,
      f1: 0.4204,
    });
  });

  it('clears both floors and quotes the prediction it landed 1.06 / 1.12 points below', () => {
    const all = reading('all');
    const core = reading('core');
    expect(all.f1).toBeGreaterThanOrEqual(0.3858);
    expect(core.f1).toBeGreaterThanOrEqual(0.3735);
    expect(rate(all.f1 - 0.3858)).toBe(0.028);
    expect(rate(core.f1 - 0.3735)).toBe(0.0469);
    expect(rate(all.f1 - 0.381)).toBe(0.0328);
    expect(rate(core.f1 - 0.3852)).toBe(0.0352);
    expect(PREDICTION.arm).toMatchObject({
      window: 'file',
      comments: 171,
      truePositives: 73,
      f1: 0.4244,
      coreF1: 0.4316,
      clearsBothFloors: true,
    });
    expect(rate(PREDICTION.arm.f1 - all.f1)).toBe(0.0106);
    expect(rate(PREDICTION.arm.coreF1 - core.f1)).toBe(0.0112);
  });
});
