// @code-analyzer — a re-cut is the corpus's own arithmetic over fewer rows, and it must say which rows it cannot see
//
// **The problem this file pins.** `docs/EVAL-CONTRACT.md` §230.4 promised that the next selection device would be
// priced from one artifact plus a script, at ¥0, instead of from a paid run. For that promise to be worth anything the
// arithmetic has to be *the same arithmetic*: the corpus's file-level protocol, walking the verdicts the run already
// bought, over a subset of rows chosen by a rule. **A re-cut that re-implemented the score would be a second
// implementation of the thing being measured**, which is the defect this repository has paid for most often.
//
// **And the honest half: a rule is a function of row facts, so a rule whose fact the artifact never recorded must be
// refused, not silently scored as if the fact were absent.** A `drop-path-class` rule over an artifact without row
// labels would keep every row and report a cut that changed nothing - a plausible number about a question the artifact
// could not answer, which is exactly the class of error §229 was written to stop.

import { describe, expect, it } from 'vitest';

import { encodeVerdictLedger } from '../../../.github/scripts/aacr-verdict-ledger.mjs';
import {
  RECUT_REFUSALS,
  RetableRefusal,
  recut,
  retable,
} from '../../../.github/scripts/lib/recut.mjs';

/** One pull request's paid verdicts, built the way the harness builds them: a ledger row with its pull request. */
function pullWith(
  pr: string,
  findings: number,
  goldens: number,
  verdicts: (true | false | null)[],
) {
  return {
    pr,
    ...encodeVerdictLedger({ findings, goldens, verdicts }),
  };
}

/** A two-pull artifact: two findings against two goldens, then one finding against one golden. */
function artifact(options: { emission?: unknown } = {}) {
  const first = pullWith('pr-1', 2, 2, [true, false, false, null]);
  const second = pullWith('pr-2', 1, 1, [true]);
  return {
    scoring: {
      verdictLedger: { version: 1, order: 'golden-major', pairs: 5, file: [first, second] },
      ...(options.emission === undefined ? {} : { emission: options.emission }),
    },
  };
}

describe('the table a re-cut walks', () => {
  it('is rebuilt from the ledger the run already paid for, one entry per pull request', () => {
    const table = retable(artifact());
    expect(table.map((pull) => pull.pr)).toEqual(['pr-1', 'pr-2']);
    expect(table.map((pull) => pull.findings.length)).toEqual([2, 1]);
    expect(table.map((pull) => pull.goldens.length)).toEqual([2, 1]);
    // **The matches come back in `judgeMatrix`'s shape**, because the corpus's walk reads `matches[finding]` and a
    // re-cut that returned a different shape would need its own copy of the score.
    expect(table[0]?.matches).toEqual([[0], []]);
    expect(table[1]?.matches).toEqual([[0]]);
  });

  it('refuses an artifact with no ledger rather than scoring an empty corpus as zero', () => {
    // **Zero and "not recorded" are different sentences**, and a harness that reported F1 0 because it read the wrong
    // key would be indistinguishable from a run that found nothing.
    let refusal: unknown;
    try {
      retable({ scoring: {} });
    } catch (error) {
      refusal = error;
    }
    expect(refusal).toBeInstanceOf(RetableRefusal);
    expect((refusal as RetableRefusal).code).toBe(RECUT_REFUSALS.NO_LEDGER);
  });

  it('refuses a ledger written by another version, because position carries the coordinates', () => {
    const foreign = artifact();
    const row = foreign.scoring.verdictLedger.file[0]!;
    const bumped = { ...row, version: 99 };
    let refusal: unknown;
    try {
      retable({
        scoring: { verdictLedger: { ...foreign.scoring.verdictLedger, file: [bumped] } },
      });
    } catch (error) {
      refusal = error;
    }
    expect((refusal as RetableRefusal).code).toBe(RECUT_REFUSALS.UNREADABLE_LEDGER);
  });
});

describe('a rule over rows the artifact labelled', () => {
  it('keeps every emission when the rule asks for nothing', () => {
    const score = recut(artifact(), { id: 'all-emission' });
    // Two findings on pr-1, one on pr-2; the only match is pr-1's first finding and pr-2's only finding.
    expect(score.findings).toBe(3);
    expect(score.goldens).toBe(3);
    expect(score.hitNewGt).toBe(2);
    expect(score.coveredGoldens).toBe(2);
    // **The corpus's arithmetic, not a mean of per-pull rates**: 2/3 precision over three emissions.
    expect(score.precision).toBeCloseTo(2 / 3, 10);
    expect(score.recall).toBeCloseTo(2 / 3, 10);
  });

  it('selects a prefix of each pull request when the rule is a cap, and moves the verdicts with the rows', () => {
    const score = recut(artifact(), { id: 'cap', k: 1 });
    // pr-1 keeps its first finding (which matched), pr-2 keeps its only one.
    expect(score.findings).toBe(2);
    expect(score.hitNewGt).toBe(2);
    expect(score.coveredGoldens).toBe(2);
    expect(score.f1).toBeCloseTo(0.8, 10);
  });

  it('caps nothing when the cap is larger than every list, so the rule cannot invent a cut', () => {
    const score = recut(artifact(), { id: 'cap', k: 12 });
    expect(score.findings).toBe(3);
    expect(score.f1).toBeCloseTo(2 / 3, 10);
  });

  it('is order-preserving, because the precision walk is defined over the order the reviewer emitted', () => {
    // **pr-2's single finding is the match.** A rule that applied the cap globally - take the first k across the corpus
    // instead of the first k of each pull request - would cut it and report a different reviewer.
    const score = recut(artifact(), { id: 'cap', k: 1 });
    expect(score.coveredGoldens).toBe(2);
  });

  it('is deterministic: two calls over one artifact return the same numbers', () => {
    const first = recut(artifact(), { id: 'all-emission' });
    const second = recut(artifact(), { id: 'all-emission' });
    expect(second).toEqual(first);
  });

  it('names its own protocol, so a re-cut cannot be mistaken for an official score', () => {
    const score = recut(artifact(), { id: 'all-emission' });
    expect(score.protocol).toBe('file-level-semantic-v1');
    expect(score.judge).toBe('pairwise-over-numbered-list');
  });
});

describe('a rule over a fact the artifact never recorded', () => {
  it('is refused by name, not scored as if the fact were absent', () => {
    // **`identity` needs the keep bitmap and `only-in-diff` needs the row's `inDiff`.** A v1 artifact carries neither,
    // and a re-cut that treated "unknown" as "keep" would report the full emission under the name of a cut.
    for (const rule of [{ id: 'identity' }, { id: 'only-in-diff' }]) {
      let refusal: unknown;
      try {
        recut(artifact(), rule);
      } catch (error) {
        refusal = error;
      }
      expect(refusal, `${rule.id} scored an unlabelled artifact`).toBeInstanceOf(RetableRefusal);
    }
  });

  it('says which field is missing, because "cannot" without a name is not actionable', () => {
    let refusal: unknown;
    try {
      recut(artifact(), { id: 'only-in-diff' });
    } catch (error) {
      refusal = error;
    }
    expect((refusal as RetableRefusal).code).toBe(RECUT_REFUSALS.NEEDS_FIELD);
    expect((refusal as RetableRefusal).message).toContain('inDiff');
  });

  it('refuses a rule it does not implement, rather than returning the identity under another name', () => {
    let refusal: unknown;
    try {
      recut(artifact(), { id: 'vibes' });
    } catch (error) {
      refusal = error;
    }
    expect((refusal as RetableRefusal).code).toBe(RECUT_REFUSALS.UNKNOWN_RULE);
  });

  it('refuses a cap whose argument is not a count, because a cap of NaN keeps nothing and says nothing', () => {
    for (const k of [undefined, -1, 2.5, '3']) {
      let refusal: unknown;
      try {
        recut(artifact(), { id: 'cap', k } as never);
      } catch (error) {
        refusal = error;
      }
      expect((refusal as RetableRefusal).code, `cap ${String(k)} was accepted`).toBe(
        RECUT_REFUSALS.INVALID_ARGUMENT,
      );
    }
  });
});

describe('a rule over rows the artifact did label', () => {
  /** A v2 record: the keep bitmap and the coordinate, as `emissionRecord` writes them. */
  function labelled() {
    return artifact({
      emission: {
        version: 2,
        order: 'per pull request, in emission order',
        pulls: [
          {
            pr: 'pr-1',
            goldens: 2,
            findings: [
              { path: 'src/a.ts', inDiff: true, kept: true },
              { path: 'src/a.test.ts', inDiff: false, kept: false },
            ],
          },
          {
            pr: 'pr-2',
            goldens: 1,
            findings: [{ path: 'src/b.ts', inDiff: true, kept: true }],
          },
        ],
      },
    });
  }

  it('reproduces the registered point from the keep bitmap, so identity is a check and not a rerun', () => {
    const score = recut(labelled(), { id: 'identity' });
    expect(score.findings).toBe(2);
    expect(score.hitNewGt).toBe(2);
    expect(score.f1).toBeCloseTo(0.8, 10);
  });

  it('drops the rows the change never showed when the rule asks for that, using the recorded fact', () => {
    const score = recut(labelled(), { id: 'only-in-diff' });
    expect(score.findings).toBe(2);
    expect(score.f1).toBeCloseTo(0.8, 10);
  });

  it('drops a path class through a classifier it was handed, never through a second copy of the classifier', () => {
    // **The product ships one classifier** (`reviewPathClass`). A re-cut that carried its own regex would price a
    // different rule from the one the command applies, so the classifier is an argument and its absence is a refusal.
    let refusal: unknown;
    try {
      recut(labelled(), { id: 'drop-path-class', pathClass: 'test' });
    } catch (error) {
      refusal = error;
    }
    expect((refusal as RetableRefusal).code).toBe(RECUT_REFUSALS.NEEDS_CLASSIFIER);

    const score = recut(
      labelled(),
      { id: 'drop-path-class', pathClass: 'test' },
      {
        pathClass: (path: string) => (path.endsWith('.test.ts') ? 'test' : 'source'),
      },
    );
    expect(score.findings).toBe(2);
    expect(score.f1).toBeCloseTo(0.8, 10);
  });
});
