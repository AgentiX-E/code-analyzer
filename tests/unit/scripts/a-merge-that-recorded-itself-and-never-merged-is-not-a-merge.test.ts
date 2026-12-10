// @code-analyzer/scripts — a merge that recorded itself and never merged is not a merge
//
// **`secondConcern` was the last knob whose proof was the switch.** Its `applied` test was
// `typeof value === 'boolean'`, so an artifact that said `secondConcern: true` passed whether the merge ran or not -
// the R-67 shape (§128) that `KNOB_EVIDENCE` exists to refuse, sitting inside `KNOB_EVIDENCE`. R-235's fold got the
// treatment first and its test file ends by naming this one; R-239 is the round that paid for it.
//
// **Two vacuous shapes, and only one of them is arithmetic.**
//
//   1. **A merge over a cap of one.** At `sameSiteConcerns: 1` a site keeps one finding, so the pass that keeps a second
//      concern at a site cannot keep anything, and the arm is the reviewer that ships under the merge's name. This is
//      §255.3 one device over, and it is why the evidence reads the cap rather than trusting the flag.
//   2. **A merge that merged nowhere.** `keptAsSecondConcern: 0` is what an honest run with nothing to merge reports
//      *and* what a run whose pass never executed reports. Accepting that field is accepting the ambiguity, so the
//      evidence reads the comments instead.
//
// **And the proof has two shapes because the product writes two.** A site that kept three concerns publishes them as
// three rows carrying `sameSiteRank` 0, 1 and 2 - or, with the fold on, as **one** comment naming all three, and the two
// rows above zero are gone with the fold's whole point. A test that asked only for `sameSiteRank > 0` would therefore
// refuse the arm that proves the merge most completely: **the fold removes exactly the evidence the naive check reads.**
// `foldedConcerns` above one is the same sentence in the other shape, and both fields are written by the pass being
// proved rather than by the harness.

import { describe, expect, it } from 'vitest';

import { KNOB_EVIDENCE, knobsOf } from '../../../.github/scripts/aacr-promote.mjs';

type Row = { sameSiteRank?: number; foldedConcerns?: number };

type Options = {
  secondConcern?: boolean;
  sameSiteConcerns?: number;
  rows?: Row[];
};

/** An artifact with the configuration block the harness writes, and only the rows a test asks for. */
function artifact({ secondConcern = true, sameSiteConcerns = 3, rows = [] }: Options = {}) {
  return {
    configuration: {
      languageChecklist: false,
      codeContext: false,
      adjudicate: false,
      remarks: { enabled: false },
      foldSameSite: false,
      pullRequestArmBudget: 12,
      secondConcern,
      sameSiteConcerns,
    },
    pullRequestArm: {
      f1: 0.3,
      precision: 0.5,
      recall: 0.5,
      budgetPerPullRequest: 12,
      perPullRequest: [{ pr: 'p#1', goldens: 400, covered: 12, coveredGoldens: [0, 1, 2] }],
    },
    rankedFindings: rows,
    corpusSlice: { skip: 0, requested: 50 },
    prsReviewed: 50,
    datasetRows: 400,
    spend: { totalCacheNeutralUsd: 1 },
  };
}

const applied = (options: Options) =>
  KNOB_EVIDENCE['secondConcern']!.applied(artifact(options), options.secondConcern ?? true);

describe('the merge proves itself by merging, not by saying so', () => {
  it('accepts an arm whose published comments include one kept as a second concern', () => {
    expect(applied({ rows: [{ sameSiteRank: 0 }, { sameSiteRank: 1 }] })).toBe(true);
    expect(applied({ rows: [{ sameSiteRank: 2 }] })).toBe(true);
  });

  it('refuses an arm that recorded the switch and published nothing above rank zero', () => {
    expect(applied({ rows: [{ sameSiteRank: 0 }, { sameSiteRank: 0 }, { sameSiteRank: 0 }] })).toBe(
      false,
    );
  });

  it('refuses an arm with no ranked findings to inspect at all', () => {
    // The shape a run that emitted nothing produces. It is a refusal rather than a pass, because the alternative is a
    // boolean standing in for a merge.
    expect(applied({ rows: [] })).toBe(false);
  });

  it('refuses a merge over a cap of one, because a site that keeps one finding cannot keep a second', () => {
    // §255.3's shape one device over: the flag is on, the cap makes it inert, and the arm is the shipped reviewer.
    expect(applied({ sameSiteConcerns: 1, rows: [{ sameSiteRank: 0 }] })).toBe(false);
    expect(applied({ sameSiteConcerns: 1, rows: [{ sameSiteRank: 1 }] })).toBe(false);
  });

  it('accepts a folded arm, whose ranked rows are the folded comments and not the ranks they folded', () => {
    // **The trap this test exists for.** A fold keeps the site's rank-0 comment and deletes the rest, so every surviving
    // row reads `sameSiteRank: 0` and the only witness left is the count the fold wrote onto the comment it kept.
    const folded = { sameSiteRank: 0, foldedConcerns: 3 };
    expect(applied({ rows: [{ sameSiteRank: 0 }, folded] })).toBe(true);
    // And a fold of one is not a merge: a comment naming one concern says nothing about a second having been kept.
    expect(applied({ rows: [{ sameSiteRank: 0, foldedConcerns: 1 }] })).toBe(false);
  });

  it('does not ask a reviewer with the merge off to prove it merged', () => {
    // **Every figure this repository has published was measured at `secondConcern: false`**, and a promoter that
    // demanded a merge from those arms would refuse its own history.
    expect(applied({ secondConcern: false, sameSiteConcerns: 1, rows: [] })).toBe(true);
    expect(applied({ secondConcern: false, sameSiteConcerns: 3, rows: [] })).toBe(true);
  });

  it('reports a missing field as missing rather than as unproven', () => {
    const absent = artifact();
    delete (absent.configuration as { secondConcern?: boolean }).secondConcern;
    const { missing, unproven } = knobsOf(absent);
    expect(missing).toContain('secondConcern');
    expect(unproven).not.toContain('secondConcern');
  });

  it('states in the refusal what a reader has to look at', () => {
    const where = KNOB_EVIDENCE['secondConcern']!.where;
    expect(where).toContain('sameSiteConcerns');
    expect(where).toContain('sameSiteRank');
    // The detail is what a hold report prints, so it has to name the field that would have proved the knob.
    expect(KNOB_EVIDENCE['secondConcern']!.applied(artifact({ sameSiteConcerns: 1 }), true)).toBe(
      false,
    );
  });
});
