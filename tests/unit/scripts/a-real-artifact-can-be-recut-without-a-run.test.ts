// @code-analyzer — the artifact on disk can be re-scored, and the numbers are pinned so a drift is a failure
//
// **What this case is for.** `aacr-recut.mjs` claims a selection device can be priced from one artifact at ¥0. A claim
// like that is only worth something if it is reproducible by someone who was not in the room - so the numbers below are
// read from a committed artifact (`benchmarks/aacr-file-replay-47649765884.json`, the 50-pull replay of run
// 47649765884) and asserted against the values the re-cut produces. A change to the arithmetic, the ledger reader or the
// corpus protocol fails here before it reaches a document.
//
// **And the honest half is pinned too.** The same artifact does not carry the keep bitmap, the row coordinate or the
// category, so `identity`, `only-in-diff` and `drop-path-class` are refused by name. That refusal is the finding: those
// three rules need the v2 record (§232), and the record is what the next run writes.
//
// **Cost: ¥0.** No model, no network - one file read and pure arithmetic.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  RECUT_REFUSALS,
  RetableRefusal,
  priceEveryRule,
  recut,
  retable,
} from '../../../.github/scripts/lib/recut.mjs';

const ARTIFACT = JSON.parse(
  readFileSync(resolve(__dirname, '../../../benchmarks/aacr-file-replay-47649765884.json'), 'utf8'),
);

/** The registered point, as this artifact publishes it: the figure the cut is measured against. */
const REGISTERED = ARTIFACT.scoring.fileSemantic.our as {
  findings: number;
  goldens: number;
  f1: number;
};

describe('the committed replay artifact, re-cut without a run', () => {
  it('rebuilds every row the ledger declared, from the ledger alone', () => {
    const table = retable(ARTIFACT);
    expect(table).toHaveLength(50);
    const findings = table.reduce((sum, pull) => sum + pull.findings.length, 0);
    const goldens = table.reduce((sum, pull) => sum + pull.goldens.length, 0);
    const cells = table.reduce((sum, pull) => sum + pull.findings.length * pull.goldens.length, 0);
    // **The pair count the artifact itself declares**, so the reader agrees with the writer about how big the matrix is.
    expect(findings).toBe(935);
    expect(goldens).toBe(173);
    expect(cells).toBe(ARTIFACT.scoring.verdictLedger.pairs);
  });

  it('prices the whole emission, which is the reviewer with no rule applied', () => {
    const score = recut(ARTIFACT, { id: 'all-emission' });
    expect(score.findings).toBe(935);
    expect(score.coveredGoldens).toBe(101);
    // **Pinned to four decimal places**: a change here is a change to the corpus's arithmetic or to the ledger reader,
    // and both are things this repository wants to hear about before a document quotes them.
    expect(score.precision).toBeCloseTo(0.0995, 4);
    expect(score.recall).toBeCloseTo(0.5838, 4);
    expect(score.f1).toBeCloseTo(0.17, 4);
  });

  it('prices a twelve-per-pull-request cap and finds it below the registered point', () => {
    /**
     * **This is the arithmetic doing its job.** `cap:12` is a cut the campaign never bought: it was one of the three
     * devices waiting for a paired run. Re-scored over the same verdicts it emits 476 findings (down from 935) and
     * reaches F1 0.2527, which is **below** the registered 0.2718. **A hypothesis that loses on arithmetic does not get a
     * run**, and until this case existed the only way to learn that was to buy one.
     */
    const score = recut(ARTIFACT, { id: 'cap', k: 12 });
    expect(score.findings).toBe(476);
    expect(score.coveredGoldens).toBe(88);
    expect(score.f1).toBeCloseTo(0.2527, 4);
    expect(score.f1).toBeLessThan(REGISTERED.f1);
  });

  it('states what the registered cut is worth, since both points are now computable from one file', () => {
    // The published figure is over 408 kept rows; the ledger is over all 935. The difference between the two F1 values
    // is the price of the emission rule itself, and it is a number no run has ever printed.
    const everything = recut(ARTIFACT, { id: 'all-emission' });
    expect(REGISTERED.findings).toBe(408);
    expect(REGISTERED.f1 - everything.f1).toBeCloseTo(0.1018, 4);
  });

  it('refuses the three rules whose facts this artifact never recorded, and names each fact', () => {
    const { scored, refused } = priceEveryRule(ARTIFACT, {
      pathClass: (path: string) => (path.endsWith('.test.ts') ? 'test' : 'source'),
    });
    // Two rules are answerable from a v1 record: the whole emission, and a cap.
    expect(scored.map((row) => row.rule).sort()).toEqual(['all-emission', 'cap']);
    // **Four are not, and the refusal reason is the missing field rather than a generic failure.** The chain is the
    // fourth as of §235: it replays the artifact's own recorded steps, and a v1 artifact has no rows to replay them over.
    expect(refused.map((row) => row.rule).sort()).toEqual([
      'chain',
      'drop-path-class',
      'identity',
      'only-in-diff',
    ]);
    for (const refusal of refused) {
      expect(refusal.code).toBe(RECUT_REFUSALS.NEEDS_FIELD);
    }
  });

  it('refuses a rule over a missing artifact field with a code, not an exception a caller has to parse', () => {
    let refusal: unknown;
    try {
      recut({ scoring: {} }, { id: 'all-emission' });
    } catch (error) {
      refusal = error;
    }
    expect((refusal as RetableRefusal).code).toBe(RECUT_REFUSALS.NO_LEDGER);
  });
});
