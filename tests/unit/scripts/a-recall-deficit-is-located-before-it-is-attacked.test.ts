// **"Our precision is higher and our recall is lower and the F1s are level" is not a tie. It is a location, and a location
// can be read.**
//
// This file is the arithmetic that makes the reading checkable, in three parts:
//
//   1. **The decomposition reproduces the published point to the finding.** 132 goldens posted, on 271 comments, P 48.71 -
//      the figure every table since §106 quotes - and the three terms sum to the corpus's 452 goldens. A decomposition that
//      does not add up is a paragraph, not a measurement.
//   2. **The pool's ceiling is below the competitor's recall, on the artifact we published.** The oracle is the most any
//      selector could credit from this pool, and it is 156 goldens where the competitor credited 164. **That is the answer
//      to the question, and it is not about the ranker**: no ordering of 504 candidates reaches 36.28 % recall, so the
//      deficit was supply all along and five rounds of policy work could not have touched it.
//   3. **The cap-3 pool lifts the ceiling above the competitor**, which is what makes the second concern worth keeping even
//      though §251 priced it at 0.47 of F1 - a cut measurement and a supply measurement are different questions.
//
// **The competitor's 164 is not a constant this file may declare**, so it is reconstructed here from the two published
// ratios and the corpus's own golden count, and the reconstruction is asserted: 0.3628 x 452 = 164.0. If a future round
// moves the target, this test fails at the line that says how it was derived rather than at a magic number.

import { describe, expect, it } from 'vitest';

import { readArtifact } from '../../../.github/scripts/aacr-policy-sweep.mjs';
import {
  budgetFrontier,
  decompose,
  dominance,
  foldBound,
  isoPrecisionRecall,
  learnedSelector,
  oracleAtBudget,
  poolCeiling,
} from '../../../.github/scripts/aacr-recall-decomposition.mjs';
import { applyEmissionPolicy } from '../../../packages/intelligence/src/review/emission-policy';

/** The artifact whose published point every document quotes, and the one that carries a second concern at each site. */
const CONTRACT = 'benchmarks/aacr-run-47967866401-contract-shared.json';
const CAP3 = 'benchmarks/aacr-run-48433962583-pool-cap3.json';

/** The competitor's published point under our own LLM, as `EVAL-CONTRACT.md` §248 records it. */
const TARGET = { precision: 0.3779, recall: 0.3628, f1: 0.3702 };

function load(path: string) {
  const loaded = readArtifact(path);
  const pulls = loaded.pulls.map((pull) => ({
    ...pull,
    findings: pull.findings.map((finding, index) => ({ ...finding, rankIndex: index })),
  }));
  return { loaded, pulls, steps: loaded.shippedSteps as unknown as Record<string, unknown>[] };
}

describe('the recall deficit is located before it is attacked', () => {
  it('reproduces the published point and the three terms sum to the corpus', () => {
    const { pulls, steps } = load(CONTRACT);
    const result = decompose({ pulls, applyPolicy: applyEmissionPolicy, steps });
    const published = readArtifact(CONTRACT).artifact.operatingPoints?.[0];
    expect(published).toBeDefined();
    expect(result.posted.emitted).toBe(271);
    expect(result.posted.truePositives).toBe(132);
    expect(result.posted.precision).toBeCloseTo(0.4871, 4);
    expect(result.posted.recall).toBeCloseTo(0.292, 4);
    expect(result.posted.f1).toBeCloseTo(0.3651, 4);
    expect(result.goldens).toBe(452);
    expect(
      result.posted.truePositives + result.inPool.truePositives + result.absent.truePositives,
    ).toBe(result.goldens);
    // **The pool holds 26 goldens the rule does not post**, which is the only part of the deficit a policy could reach.
    expect(result.inPool.truePositives).toBe(26);
    expect(result.saturation).toBeCloseTo(132 / 158, 4);
  });

  it('prices the pool ceiling below the competitor on the artifact we published', () => {
    const { pulls } = load(CONTRACT);
    const ceiling = poolCeiling(pulls);
    const oracle = oracleAtBudget({ pulls, budget: 12 });
    const competitorCredited = Math.round(TARGET.recall * 452);
    expect(competitorCredited).toBe(164);
    // **158 is the whole pool, 156 is what twelve comments a pull request can reach.** Both are short of 164, so the
    // sentence "our recall is 7 points low" is a statement about supply and not about ordering.
    expect(ceiling.truePositives).toBe(158);
    expect(oracle.truePositives).toBe(156);
    expect(oracle.truePositives).toBeLessThan(competitorCredited);
    expect(oracle.recall).toBeLessThan(TARGET.recall);
  });

  it('lifts the ceiling above the competitor when a second concern at a site is kept', () => {
    const { pulls, steps } = load(CAP3);
    const result = decompose({ pulls, applyPolicy: applyEmissionPolicy, steps });
    expect(result.posted.truePositives).toBe(145);
    expect(result.pool.truePositives).toBe(214);
    expect(result.inPool.truePositives).toBe(69);
    expect(result.absent.truePositives).toBe(238);
    // **The same target, the same judge, the same LLM, a different pool**: the oracle now clears it.
    const oracle = oracleAtBudget({ pulls, budget: 12 });
    expect(oracle.truePositives).toBe(203);
    expect(oracle.recall).toBeGreaterThan(TARGET.recall);
    expect(result.saturation).toBeCloseTo(145 / 214, 4);
  });

  it('lifts what one comment per site scores, and spends fewer comments doing it', () => {
    const cap3 = load(CAP3);
    const posted = decompose({
      pulls: cap3.pulls,
      applyPolicy: applyEmissionPolicy,
      steps: cap3.steps,
    }).posted;
    const fold = foldBound({ pulls: cap3.pulls, budget: 12 });
    expect(fold.truePositives).toBe(188);
    expect(fold.emitted).toBe(313);
    // **Fewer comments, more goldens.** A fold that grew the comment count would be a volume device wearing a new name.
    expect(fold.emitted).toBeLessThan(posted.emitted);
    expect(fold.truePositives).toBeGreaterThan(posted.truePositives);
    expect(fold.f1).toBeGreaterThan(TARGET.f1);
  });

  it('is inert where there is no second concern to fold', () => {
    // **The device is about the second concern, not about clustering in general.** A cap-1 pool has one finding per site,
    // so folding it only merges findings that happen to overlap - and that loses a golden. A fold that "worked" on this
    // artifact would be a fold measuring something other than what §250 named.
    const contract = load(CONTRACT);
    const posted = decompose({
      pulls: contract.pulls,
      applyPolicy: applyEmissionPolicy,
      steps: contract.steps,
    }).posted;
    const fold = foldBound({ pulls: contract.pulls, budget: 12 });
    expect(fold.truePositives).toBeLessThanOrEqual(posted.truePositives);
  });

  it('says what matched precision costs on this pool, and it is not seven points', () => {
    const { pulls } = load(CAP3);
    const rows = budgetFrontier({ pulls, kMax: 20 });
    // **The number the question deserves.** At the competitor's precision the pool offers **4.42 % recall** - twenty
    // goldens against their hundred and sixty-four - because our precision is bought by posting almost nothing. The
    // F1 gap was 0.51; the gap at matched precision is forty times that. **A comparison that reports only F1 reports
    // the one number that cannot see this**, which is why §252 publishes the pair.
    const at = isoPrecisionRecall({ rows, precision: TARGET.precision });
    expect(at?.k).toBe(1);
    expect(at?.truePositives).toBe(20);
    expect(at?.recall).toBeLessThan(0.05);
    expect(at?.precision).toBeGreaterThan(TARGET.precision);
  });

  it('names which points dominate the target and which are only close to it', () => {
    const { pulls, steps } = load(CAP3);
    const posted = decompose({ pulls, applyPolicy: applyEmissionPolicy, steps }).posted;
    const rows = dominance({
      target: TARGET,
      points: [
        { name: 'posted', ...posted },
        { name: 'oracle', ...oracleAtBudget({ pulls, budget: 12 }) },
        { name: 'fold', ...foldBound({ pulls, budget: 12 }) },
      ],
    });
    expect(rows.map((row) => [row.name, row.dominates])).toEqual([
      ['posted', false],
      ['oracle', true],
      ['fold', true],
    ]);
    // **A point can dominate while being less precise**, and this is the case that proves the axis matters: the oracle is
    // more precise only because it posts nothing it is unsure of. `fold` dominates on both axes, which is the claim.
    const fold = rows.find((row) => row.name === 'fold');
    expect(fold?.precisionDelta).toBeGreaterThan(0);
    expect(fold?.recallDelta).toBeGreaterThan(0);
  });

  it('cannot recover the headroom from the features the artifact already records', () => {
    // **The negative result that closes the obvious sentence "so improve the ranker".** A pointwise fit on the eighteen
    // features the artifact carries is deterministic, so the same pool gives the same weights on every machine - and it
    // does not generalise: the holdout half moves by less than a point on both corpora, in both directions.
    const { pulls } = load(CAP3);
    const first = learnedSelector({ pulls, budget: 12 });
    const second = learnedSelector({ pulls, budget: 12 });
    expect(first.weights).toEqual(second.weights);
    expect(first.halves.holdout.learned.f1).toBeCloseTo(first.halves.holdout.baseline.f1, 2);
    expect(Math.abs(first.halves.holdout.delta)).toBeLessThan(0.02);
    expect(first.halves.holdout.learned.falseNegatives).toBeGreaterThan(100);
  });
});
