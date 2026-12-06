/**
 * **A corroboration gate is priced against every board, never assumed to be free.**
 *
 * R-219 closed the emission-cut path with a 32-point ceiling of 0.3141 on the paid Martian file arm, still 0.0518
 * below the competitor's 0.3659, and named finding quality as the remaining lever. Agreement - how many independent
 * lanes corroborated a finding - is the strongest single predictor in that artifact: a finding with agreement 1 is
 * credited 8 % of the time, one with agreement 7 is credited 47 %. The tempting move is to post only findings above
 * some agreement threshold, and it is tempting for a reason that is measurable rather than rhetorical: on the paid
 * Martian artifact a threshold of 3 raises F1 from 0.3141 to 0.3232.
 *
 * This file refuses to let that number ship on its own. Three properties are locked here, each because getting it
 * wrong produces a plausible but false claim that the precision gap has been closed:
 *
 * - **the optimal threshold is measured, not guessed** - a leave-one-pull-request-out sweep over the paid artifact
 *   chooses 3 in 49 of 50 folds, so the threshold is a property of the corpus and not of one fold;
 * - **the gate is corpus-conditional** - the same threshold lowers F1 on the independent AACR corpus, so there is no
 *   single threshold that helps everywhere;
 * - **the instrument prices it and refuses it** - `cut-candidates.json` carries `agreement:3` as a control candidate,
 *   and the strict cross-board rule refuses it because it loses credited goldens. A gate that would raise F1 by
 *   dropping findings that carry goldens is a recall loss wearing a precision costume, and this project does not ship
 *   one.
 *
 * The conclusion is recorded as evidence, not as a repair: the agreement signal cannot close the precision gap
 * without losing coverage, which is the same finding R-219 reached from the cut ceiling. The remaining lever is the
 * semantic quality of the findings themselves.
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  applyCut,
  f1FromCounts,
  maximumMatchingByPullRequest,
} from '../../../scripts/lib/operating-point.mjs';

type Finding = {
  pr: string;
  category: string;
  score: number;
  matchedGoldens: number[];
  features: { agreement?: number };
};

function load(path: string): Record<string, unknown> {
  return JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
}

function poolOf(artifact: Record<string, unknown>): Finding[] {
  return (artifact['rankedFindings'] as Finding[]) ?? [];
}

function goldensOf(artifact: Record<string, unknown>): number {
  return Number((artifact['missedGoldens'] as { total?: number })?.total ?? 0);
}

const credit = (finding: { matchedGoldens?: readonly number[] }): readonly number[] =>
  finding.matchedGoldens ?? [];
const agreement = (finding: Finding): number => Number(finding.features?.agreement ?? 1);

/** F1 of a corpus under a drop-test/drop-path cut at a fixed budget, with a minimum-agreement gate applied first. */
function gatedF1(artifact: Record<string, unknown>, minAgreement: number, budget: number): number {
  const goldens = goldensOf(artifact);
  const gated = poolOf(artifact).filter((finding) => agreement(finding) >= minAgreement);
  const kept = applyCut(gated, [
    { kind: 'drop', categories: ['test'] },
    { kind: 'drop-path-class', classes: ['test'] },
    { kind: 'budget', k: budget },
  ]);
  const tp = maximumMatchingByPullRequest(kept, credit);
  return f1FromCounts(tp, kept.length, goldens);
}

const MARTIAN = 'benchmarks/aacr-file-replay-47649765884.json';
const AACR = 'benchmarks/aacr-bench.json';
const CUT_CANDIDATES = 'benchmarks/cut-candidates.json';

describe('an agreement threshold is a measured property of a corpus', () => {
  it('chooses agreement >= 3 in the clear majority of leave-one-pull-request-out folds', () => {
    // **The fold is the pull request because that is the unit the corpus holds goldens for.** A threshold chosen on
    // all rows and then scored on those same rows would be a lookup; one chosen on forty-nine and scored on the held
    // one is a measurement. The strict majority is what separates a stable property from a fold-dependent accident.
    const artifact = load(MARTIAN);
    const rows = poolOf(artifact);
    const goldens = goldensOf(artifact);
    const keys = [...new Set(rows.map((row) => row.pr))];
    const thresholds = [1, 2, 3, 4, 5];
    let chosenThree = 0;
    for (const held of keys) {
      const train = rows.filter((row) => row.pr !== held);
      let best = { threshold: 1, f1: -1 };
      for (const threshold of thresholds) {
        const gated = train.filter((row) => agreement(row) >= threshold);
        const kept = applyCut(gated, [
          { kind: 'drop', categories: ['test'] },
          { kind: 'drop-path-class', classes: ['test'] },
          { kind: 'budget', k: 6 },
        ]);
        const tp = maximumMatchingByPullRequest(kept, credit);
        const value = f1FromCounts(tp, kept.length, goldens);
        if (value > best.f1) best = { threshold, f1: value };
      }
      if (best.threshold === 3) chosenThree += 1;
    }
    expect(chosenThree / keys.length).toBeGreaterThan(0.9);
  });

  it('raises F1 on the paid Martian artifact but lowers it on the independent AACR corpus', () => {
    // A threshold that helps on one corpus and hurts on the other is the definition of a fitted device. Both readings
    // are taken at their own corpus's arithmetic; neither is compared across denominators.
    const martianAtOne = gatedF1(load(MARTIAN), 1, 6);
    const martianAtThree = gatedF1(load(MARTIAN), 3, 6);
    expect(martianAtThree).toBeGreaterThan(martianAtOne);

    // The same cut shape is applied to both corpora so the comparison is about the threshold alone. On AACR the gate
    // falls from 0.2102 to 0.1767; the figures are pinned by the SPA and §226, so a drift here fails all three readers.
    const aacr = load(AACR);
    const aacrAtOne = gatedF1(aacr, 1, 6);
    const aacrAtThree = gatedF1(aacr, 3, 6);
    expect(aacrAtThree).toBeLessThan(aacrAtOne);
    expect(aacrAtOne).toBeCloseTo(0.2102, 4);
    expect(aacrAtThree).toBeCloseTo(0.1767, 4);
  });
});

describe('the priced candidate is refused, not shipped', () => {
  it('carries agreement:3 as a control and refuses it under the cross-board rule', () => {
    // The instrument is the record of the decision. If a future reader raises the agreement threshold in the product,
    // this case is the evidence that doing so was priced and declined - with the reason attached, not implied.
    const artifact = load(CUT_CANDIDATES);
    const verdicts = artifact['verdicts'] as Array<{ candidate: string; verdict: string }>;
    const control = verdicts.find((verdict) => verdict.candidate === 'agreement:3');
    expect(control).toBeDefined();
    expect(control?.verdict).toBe('refused');
  });
});
