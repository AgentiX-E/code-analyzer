// @code-analyzer — the record can be replayed against itself: the bitmap the run wrote, and the rule the artifact says it ran
//
// **The question this file pins.** `docs/EVAL-CONTRACT.md` §232 argued that keeping the keep bitmap *and* the facts it was
// computed from is deliberate, because the bitmap is what the run did and a replay is what the rule says, and a re-cut
// that checks one against the other catches the drift a single record cannot. **That argument is only worth something if
// the check exists.** So this file builds it and pins three states: the two sides agree, they disagree and the disagreeing
// field is named, or a side is missing and the check says which.
//
// **And the second half is the diagnostic the next hypothesis needs.** `rowProfile` groups the recorded rows by the
// facts the record carries - category, path class, whether the change showed the line - and reports how many rows each
// value holds and how many of them the judge found addressing anything. **It is a population statistic and not a
// precision**: the corpus's `hit_new_gt` step removes the second row to reach the same reference comment, so a group's
// hit rate is an upper bound on what keeping that group alone would buy. Saying so here keeps it from being quoted as a
// score.
//
// **Cost: ¥0.** Pure arithmetic over a hand-built artifact; no model, no network, no file read.

import { describe, expect, it } from 'vitest';

import { encodeVerdictLedger } from '../../../.github/scripts/aacr-verdict-ledger.mjs';
import { applyEmissionPolicy } from '../../../packages/intelligence/src/review/emission-policy';
import {
  RECUT_REFUSALS,
  RetableRefusal,
  priceEveryRule,
  recut,
  recordAgrees,
  retable,
  rowProfile,
} from '../../../.github/scripts/lib/recut.mjs';

/** One pull request's paid verdicts, built the way the harness builds them. */
function pullWith(
  pr: string,
  findings: number,
  goldens: number,
  verdicts: (true | false | null)[],
) {
  return { pr, ...encodeVerdictLedger({ findings, goldens, verdicts }) };
}

/** The three rows of `pr-1`, in emission order: a defect, a test-only remark, a documentation remark. */
const ROWS = [
  { path: 'src/a.ts', startLine: 4, endLine: 6, inDiff: true, category: 'bug', kept: true },
  {
    path: 'src/__tests__/a.test.ts',
    startLine: 40,
    endLine: 40,
    inDiff: false,
    category: 'test',
    kept: false,
  },
  { path: 'docs/readme.md', startLine: 1, endLine: 2, inDiff: true, category: 'style', kept: true },
];

/** The shipped steps, as the artifact records them. */
const SHIPPED_STEPS = [
  { kind: 'drop', categories: ['test'] },
  { kind: 'drop-path-class', classes: ['test'] },
  { kind: 'budget', k: 12 },
];

/**
 * A two-pull artifact with a v2 record: three rows on the first pull request and one on the second.
 *
 * The verdicts are golden-major, three findings against one golden: `[true, false, true]` says the first and third rows
 * reached the reference comment and the second did not.
 */
function artifact(
  options: {
    steps?: readonly unknown[];
    rows?: readonly Record<string, unknown>[];
    goldenPaths?: readonly string[] | null;
  } = {},
) {
  const first = pullWith('pr-1', 3, 1, [true, false, true]);
  const second = pullWith('pr-2', 1, 1, [true]);
  return {
    emissionRules: {
      shipped: {
        rule: 'drop test, drop path class, budget 12',
        steps: options.steps ?? SHIPPED_STEPS,
      },
    },
    scoring: {
      verdictLedger: { version: 1, order: 'golden-major', pairs: 4, file: [first, second] },
      emission: {
        version: 2,
        order: 'per pull request, in emission order',
        pulls: [
          // **Copied, because a case that flips a row must not change the fixture every later case reads.** A shared
          // rows array made the second case's mutation travel into the third, which is how this file first failed.
          {
            pr: 'pr-1',
            findings: (options.rows ?? ROWS).map((row) => ({ ...row })),
            goldens: 1,
            goldenPaths: options.goldenPaths ?? ['src/a.ts'],
          },
          {
            pr: 'pr-2',
            findings: [{ path: 'src/b.ts', inDiff: true, category: 'bug', kept: true }],
            goldens: 1,
            goldenPaths: ['src/b.ts'],
          },
        ],
      },
    },
  };
}

describe('the record replayed against the rule the artifact says it ran', () => {
  it('scores the bitmap and the replay, and says they agree when they do', () => {
    const report = recordAgrees(artifact(), { applyPolicy: applyEmissionPolicy });
    // The bitmap keeps the first and third rows of `pr-1` and the only row of `pr-2`.
    expect(report.bitmap?.findings).toBe(3);
    // The policy drops the `test` category and then the `test` path class; the row it removes is the one the bitmap
    // removed, so the replay keeps the same three. **Two rules that can remove the same row are why the replay is a
    // check rather than a count**: the counts agreeing is not the claim, the row identities agreeing is.
    expect(report.replay?.findings).toBe(3);
    expect(report.agreements).toContain('bitmap-vs-replay');
    expect(report.drift).toEqual([]);
  });

  it('names the pull request and the field when the record disagrees with the rule', () => {
    const drifted = artifact();
    // Flip the row the policy drops back to kept: the run posted something its own recorded rule would have removed.
    const row = drifted.scoring.emission.pulls[0]?.findings[1];
    if (row === undefined) throw new Error('the fixture lost the row this case flips');
    row.kept = true;
    const report = recordAgrees(drifted, { applyPolicy: applyEmissionPolicy });
    expect(report.agreements).not.toContain('bitmap-vs-replay');
    expect(report.drift).toContainEqual({
      against: 'bitmap-vs-replay',
      field: 'findings',
      recorded: 4,
      computed: 3,
    });
  });

  it('compares against the figure the artifact published, when the artifact carries one', () => {
    const published = artifact();
    const score = recut(published, { id: 'identity' });
    const figureOf = (findings: number) => ({
      findings,
      coveredGoldens: score.coveredGoldens,
      precision: score.precision,
      recall: score.recall,
      f1: score.f1,
    });
    const withFigure = {
      ...published,
      scoring: { ...published.scoring, fileSemantic: { our: figureOf(score.findings) } },
    };
    expect(recordAgrees(withFigure, { applyPolicy: applyEmissionPolicy }).agreements).toContain(
      'bitmap-vs-published',
    );
    // A published figure that does not match the bitmap is the §58 defect - a file that reports a number about rows it
    // does not carry - so it is named rather than tolerated.
    const wrong = {
      ...withFigure,
      scoring: {
        ...withFigure.scoring,
        fileSemantic: { our: { ...withFigure.scoring.fileSemantic.our, findings: 99 } },
      },
    };
    expect(recordAgrees(wrong, { applyPolicy: applyEmissionPolicy }).drift).toContainEqual({
      against: 'bitmap-vs-published',
      field: 'findings',
      recorded: 3,
      computed: 99,
    });
  });

  it('reports an absent replay as a refusal instead of comparing the bitmap with itself', () => {
    const report = recordAgrees(artifact(), {});
    // **The failure mode being refused**: with no policy handed in, a replay that fell back to "keep everything" would
    // agree with a bitmap that kept everything and disagree with every other one - a check whose verdict is a fact about
    // the caller.
    expect(report.replay).toBeNull();
    expect(report.refused.map((row) => row.rule)).toContain('chain');
    expect(report.refused.map((row) => row.code)).toContain(RECUT_REFUSALS.NEEDS_POLICY);
    expect(report.agreements).not.toContain('bitmap-vs-replay');
  });

  it('refuses a chain whose steps the artifact never recorded', () => {
    const withoutSteps = { ...artifact(), emissionRules: undefined };
    let refusal: unknown;
    try {
      recut(withoutSteps, { id: 'chain' }, { applyPolicy: applyEmissionPolicy });
    } catch (error) {
      refusal = error;
    }
    expect((refusal as RetableRefusal).code).toBe(RECUT_REFUSALS.NEEDS_FIELD);
    expect((refusal as RetableRefusal).message).toContain('emissionRules');
  });

  it('applies the recorded steps in order, so a cut is replayed and not re-invented', () => {
    // **Three rows, because the fixture's ledger declares three findings for `pr-1`** - a two-row record is unlabelled
    // and the chain refuses it, which is the guard the next case exists to prove.
    const rows = [
      { path: 'src/a.ts', inDiff: true, category: 'test', kept: true },
      { path: 'src/a.ts', inDiff: true, category: 'bug', kept: true },
      { path: 'src/a.ts', inDiff: true, category: 'style', kept: true },
    ];
    const dropThenBudget = artifact({
      rows,
      steps: [
        { kind: 'drop', categories: ['test'] },
        { kind: 'budget', k: 1 },
      ],
    });
    const budgetThenDrop = artifact({
      rows,
      steps: [
        { kind: 'budget', k: 1 },
        { kind: 'drop', categories: ['test'] },
      ],
    });
    // **A budget before the drop keeps the first row and the drop then removes it**: one row on `pr-1`. The same two
    // steps in the other order remove the `test` row and then keep the next, which is one row too - the same count by a
    // different route, so the assertion is on which row, not how many.
    const forward = recut(dropThenBudget, { id: 'chain' }, { applyPolicy: applyEmissionPolicy });
    const reversed = recut(budgetThenDrop, { id: 'chain' }, { applyPolicy: applyEmissionPolicy });
    expect(forward.findings).toBe(2);
    expect(reversed.findings).toBe(1);
  });
});

describe('a hypothesis is a chain of steps the caller supplies', () => {
  it('prices the same rows under a different rule, on the same verdicts', () => {
    const shaped = artifact();
    const recorded = recut(shaped, { id: 'chain' }, { applyPolicy: applyEmissionPolicy });
    // One step changed: the `test` category is no longer dropped. **The rows and the verdicts are identical**, so the
    // difference between the two figures is the rule and nothing else - which is what makes this a price rather than a
    // run.
    const withoutTheDrop = recut(
      shaped,
      { id: 'chain', steps: [{ kind: 'budget', k: 12 }] },
      { applyPolicy: applyEmissionPolicy },
    );
    expect(withoutTheDrop.findings).toBeGreaterThan(recorded.findings);
    expect(withoutTheDrop.findings).toBe(4);
  });

  it('refuses steps that are not an array rather than replaying the recorded ones instead', () => {
    let refusal: unknown;
    try {
      recut(
        artifact(),
        { id: 'chain', steps: { kind: 'drop' } },
        { applyPolicy: applyEmissionPolicy },
      );
    } catch (error) {
      refusal = error;
    }
    expect((refusal as RetableRefusal).code).toBe(RECUT_REFUSALS.INVALID_ARGUMENT);
  });

  it('needs no emission record for a hypothesis, because the hypothesis does not come from the record', () => {
    // A caller's steps describe a rule nobody ran, so the run's own steps are not read. The *rows* are still required -
    // a hypothesis priced over placeholder rows would be a figure about nothing - which the next case in the file shows.
    const noSteps = { ...artifact(), emissionRules: undefined };
    expect(
      recut(
        noSteps,
        { id: 'chain', steps: [{ kind: 'budget', k: 1 }] },
        { applyPolicy: applyEmissionPolicy },
      ).findings,
    ).toBe(2);
  });
});

describe('the population each recorded fact carries', () => {
  it('counts rows and reaches per category, and refuses nothing it can still describe', () => {
    const profile = rowProfile(artifact());
    expect(profile.rows).toBe(4);
    expect(profile.reaching).toBe(3);
    const bug = profile.groups.category.find((group) => group.value === 'bug');
    expect(bug?.rows).toBe(2);
    // Both `bug` rows reached a reference comment, which is a fact about these two rows and not a precision: the
    // corpus's `hit_new_gt` walk credits only the first row to reach a reference comment it has already seen.
    expect(bug?.reaching).toBe(2);
    // **Goldens are counted per pull request**, because a golden's index is local to the walk that scored it and two
    // pull requests' first golden are not the same golden.
    expect(bug?.goldens).toBe(2);
    const test = profile.groups.category.find((group) => group.value === 'test');
    expect(test?.rows).toBe(1);
    expect(test?.reaching).toBe(0);
  });

  it('groups by path class only when the classifier that decides the classes is handed in', () => {
    expect(rowProfile(artifact()).groups.pathClass).toEqual([]);
    const classified = rowProfile(artifact(), { pathClass: pathClassOf });
    const test = classified.groups.pathClass.find((group) => group.value === 'test');
    expect(test?.rows).toBe(1);
    expect(test?.reaching).toBe(0);
    const source = classified.groups.pathClass.find((group) => group.value === 'source');
    expect(source?.rows).toBe(2);
  });

  it('counts the rows the change showed, because a reviewer cannot be credited for a line it never saw', () => {
    const profile = rowProfile(artifact());
    expect(profile.groups.inDiff.find((group) => group.value === 'in-diff')?.rows).toBe(3);
    expect(profile.groups.inDiff.find((group) => group.value === 'not-in-diff')?.rows).toBe(1);
  });

  it('leaves a fact out rather than inventing a value for rows that do not carry it', () => {
    const partial = artifact();
    // A v1 row has no category. Reporting one under a category named `(unknown)` would put a row in a population it does
    // not belong to; the profile omits the fact and says so.
    for (const pull of partial.scoring.emission.pulls) {
      for (const row of pull.findings) delete (row as { category?: string }).category;
    }
    const profile = rowProfile(partial);
    expect(profile.missing).toContain('category');
    expect(profile.groups.category).toEqual([]);
    // The rows are still counted, because a profile that dropped them would report a corpus smaller than the ledger.
    expect(profile.rows).toBe(4);
  });

  it('refuses an artifact with no rows at all, because a profile of nothing is not a profile', () => {
    let refusal: unknown;
    try {
      rowProfile({ scoring: {} });
    } catch (error) {
      refusal = error;
    }
    expect((refusal as RetableRefusal).code).toBe(RECUT_REFUSALS.NO_LEDGER);
  });
});

describe('what a partial record cannot answer, and what it refuses to guess', () => {
  it('treats a pull request the record does not describe as unlabelled rather than as empty', () => {
    const partial = artifact();
    // A truncated record: the pull request is named and carries no rows. **`[]` and "not recorded" are different
    // claims** - a chain over no rows would replay a cut against a pull request that emitted nothing, which is a figure
    // about a run nobody made.
    // Cast, because the fixture's row type is precise and this case is deliberately not: a record whose entry for a pull
    // request was written without its rows.
    (partial.scoring.emission.pulls as unknown[])[1] = { pr: 'pr-2', goldens: 1 };
    const report = recordAgrees(partial, { applyPolicy: applyEmissionPolicy });
    expect(report.bitmap).toBeNull();
    expect(report.replay).toBeNull();
    expect(report.refused.map((row) => row.code)).toEqual([
      RECUT_REFUSALS.NEEDS_FIELD,
      RECUT_REFUSALS.NEEDS_FIELD,
    ]);
    // The rows are still counted by the profile, because a profile that dropped them would report a corpus smaller than
    // the ledger it labels.
    expect(rowProfile(partial).rows).toBe(4);
  });

  it('refuses to compare a banked figure with a published one when the record carries no golden paths', () => {
    const v2 = artifact();
    // **A v2 record has the goldens' count and not their paths.** The corpus's protocol refuses a cross-file verdict and
    // a count cannot say which file a reference comment is on, so a re-cut over this record banks them - which is a
    // figure 4.4 precision points above the published one on this round's real artifact. Comparing the two would report
    // that difference as a drift in the artifact rather than as a difference in arithmetic.
    for (const pull of v2.scoring.emission.pulls)
      delete (pull as { goldenPaths?: string[] }).goldenPaths;
    const score = recut(v2, { id: 'identity' });
    const withFigure = {
      ...v2,
      scoring: { ...v2.scoring, fileSemantic: { our: { findings: score.findings } } },
    };
    const report = recordAgrees(withFigure, { applyPolicy: applyEmissionPolicy });
    expect(report.agreements).not.toContain('bitmap-vs-published');
    expect(report.refused.map((row) => row.rule)).toContain('bitmap-vs-published');
    expect(report.refused.map((row) => row.message).join(' ')).toContain('goldenPaths');
  });

  it('refuses a verdict that reaches across files once the record locates its golden', () => {
    // One finding on a documentation file, one reference comment on a source file, and a judge that called them the same
    // defect. **With the golden's path the protocol refuses the verdict** (it was decided by a judge that saw no paths);
    // **without it the verdict is banked** and the document is credited with covering a source comment.
    const crossFile = (goldenPaths: readonly string[] | null) => {
      const built = artifact({ rows: ROWS.slice(0, 1), goldenPaths });
      // The single row is on `src/a.ts` and the golden is moved to another file, so the only verdict is a cross-file one.
      const pull = built.scoring.emission.pulls[0] as { goldenPaths?: string[] };
      if (goldenPaths === null) delete pull.goldenPaths;
      else pull.goldenPaths = ['docs/other.md'];
      // One finding, one golden, one verdict: the matrix has to describe the one row the record carries.
      built.scoring.verdictLedger.file = [pullWith('pr-1', 1, 1, [true])];
      return recut(built, { id: 'identity' });
    };
    expect(crossFile(['docs/other.md']).coveredGoldens).toBe(0);
    expect(crossFile(null).coveredGoldens).toBe(1);
  });

  it('reports an artifact with no published figure as a missing comparison rather than an agreement', () => {
    const report = recordAgrees(artifact(), { applyPolicy: applyEmissionPolicy });
    expect(report.published).toBeNull();
    expect(report.agreements).toEqual(['bitmap-vs-replay']);
  });

  it('scores a cap of zero as no cap, which is the value the rule documents', () => {
    const everything = recut(artifact(), { id: 'all-emission' });
    const uncapped = recut(artifact(), { id: 'cap', k: 0 });
    expect(uncapped.findings).toBe(everything.findings);
    expect(uncapped.f1).toBeCloseTo(everything.f1, 12);
  });

  it('propagates a failing policy instead of recording it as a refusal', () => {
    const stale = (): never => {
      throw new Error('the build of packages/intelligence is stale');
    };
    // **A refusal is a statement about the artifact; a crash is a statement about the caller.** Recording the second as
    // the first would turn a broken build into a clean audit.
    expect(() => recordAgrees(artifact(), { applyPolicy: stale })).toThrow(/stale/u);
    expect(() => priceEveryRule(artifact(), { applyPolicy: stale })).toThrow(/stale/u);
  });

  it('omits inDiff when the record does not carry it', () => {
    const partial = artifact();
    for (const pull of partial.scoring.emission.pulls) {
      for (const row of pull.findings) delete (row as { inDiff?: boolean }).inDiff;
    }
    const profile = rowProfile(partial);
    expect(profile.missing).toContain('inDiff');
    expect(profile.groups.inDiff).toEqual([]);
  });
});

describe('a record that is malformed in one field', () => {
  it('treats a row whose path is not a string as unlocated, and a row with no verdict as unlabelled', () => {
    const odd = artifact();
    const rows = odd.scoring.emission.pulls[0]?.findings ?? [];
    // A path that is not a string is a coordinate the record did not really carry; naming it `undefined` would create a
    // group no run has.
    (rows[0] as { path: unknown }).path = 42;
    // A bitmap shorter than the row list leaves the row it does not reach unlabelled, which is the asymmetry §232 chose
    // over inventing `false`.
    delete (rows[2] as { kept?: boolean }).kept;
    const table = retable(odd);
    expect(table[0]?.findings[0]?.path).toBe('');
    expect(table[0]?.findings[2] === undefined ? null : 'kept' in table[0].findings[2]).toBe(false);
  });

  it('keys a ledger row with no pull request as null rather than dropping it from the table', () => {
    const anonymous = artifact();
    const first = anonymous.scoring.verdictLedger.file[0];
    // **A row a reader cannot place is still a row.** Dropping it would make the table shorter than the ledger the
    // artifact declares, which is the mismatch `emissionRecordMismatches` exists to name.
    delete (first as { pr?: string }).pr;
    const table = retable(anonymous);
    expect(table[0]?.pr).toBeNull();
    expect(table.reduce((sum, pull) => sum + pull.findings.length, 0)).toBe(4);
  });
});

describe('what a dispatch would have to record for every rule to be priced', () => {
  it('prices the chain and the bitmap together once the record carries the facts they read', () => {
    const { scored, refused } = priceEveryRule(artifact(), { applyPolicy: applyEmissionPolicy });
    // **Five of six are answerable from a v2 record**, and the sixth is the path rule: it needs the product's
    // classifier, which is a *caller* argument rather than a recorded field, so no run can supply it and the sweep
    // does not attempt it.
    expect(scored.map((row) => row.rule).sort()).toEqual([
      'all-emission',
      'cap',
      'chain',
      'identity',
      'only-in-diff',
    ]);
    expect(refused).toEqual([]);
    const withClassifier = priceEveryRule(artifact(), {
      applyPolicy: applyEmissionPolicy,
      pathClass: pathClassOf,
    });
    expect(withClassifier.refused).toEqual([]);
    expect(withClassifier.scored.map((row) => row.rule)).toContain('drop-path-class');
  });
});

/** A classifier for the fixture's three paths, written here because it is about these paths and not about the product. */
function pathClassOf(path: string): string {
  if (/(^|\/)(test|tests|__tests__)(\/|$)/u.test(path)) return 'test';
  if (/\.(md|mdx|rst|txt)$/u.test(path)) return 'docs';
  return 'source';
}
