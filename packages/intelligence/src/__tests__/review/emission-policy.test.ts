// @code-analyzer/intelligence — the operating point the product ships, as a policy over findings a run already has
//
// **Why this file exists.** `docs/EVAL-CONTRACT.md` §54 prices twenty-three cuts of one run's verdicts and finds that
// the point this repository *published* (the actionability gate and the category floor) scores F1 0.1823 while a
// different cut of the same findings scores 0.2121 - **the same run, the same goldens, the same judge, and 148 fewer
// comments for a higher score.** An artifact that reports a cut the product does not apply is an artifact that prices a
// reviewer nobody can run, so the cut moved here: one function, applied by the command that posts comments and by the
// harness that measures them, and priced by the table that chose it.
//
// **What a policy is allowed to be.** Four steps — drop a category, keep a category, drop a class of path, keep at most
// k per pull request — because each of them is a row in a published table. **A rule language with more expressive power
// than the campaign has hypotheses is a rule language that can fit the corpus**, which is why there is no predicate seam
// here: §106's step takes a class list and the classifier that answers it is this module's, not the caller's.
//
// **What it is not.** It never adds a finding, never rewrites one, and never looks at a golden: it chooses which of the
// comments a reviewer already wrote reach a reader. That is the difference between a cut, which is arithmetic a run's
// own artifact can replay, and a device, which needs a dispatch.

import { describe, expect, it } from 'vitest';

import {
  LOCAL_EMISSION_STEPS,
  PREVIOUS_EMISSION_STEPS,
  REVIEW_PATH_CLASSES,
  SHIPPED_EMISSION_STEPS,
  applyEmissionPolicy,
  describeEmissionSteps,
  emissionStepsWithBudget,
  reviewPathClass,
} from '../../review/emission-policy.js';

interface Subject {
  readonly id: string;
  readonly category?: string;
  readonly score?: number;
  readonly pr?: string;
  readonly path?: string;
  /** `weighFinding`'s range intersection, which only a `require-grounded` step reads. */
  readonly grounded?: boolean;
  /** **The producer's own filing**, which a `require-grounded` step with `exceptLanes` reads. */
  readonly lane?: string;
}

/** `n` findings on one pull request, all `bug`, scored in descending order. */
function bullets(n: number, pr = 'p1'): Subject[] {
  return Array.from({ length: n }, (_, at) => ({
    id: `${pr}-${String(at)}`,
    category: 'bug',
    score: n - at,
    pr,
  }));
}

describe('the shipped emission policy', () => {
  it('is the cut the table prices, and says so in the same words', () => {
    // **The label is the join between the policy and the artifact.** §106's table has a row called
    // `drop test, drop path test, budget 12`; since §277 the shipped cut is one step longer, and the table registers that
    // row too (`registeredCuts`), so the shipped point is still a row rather than the price of something else.
    expect(describeEmissionSteps(SHIPPED_EMISSION_STEPS)).toBe(
      'drop test, drop path test, require grounded except architecture, budget 12',
    );
    expect(SHIPPED_EMISSION_STEPS).toEqual([
      { kind: 'drop', categories: ['test'] },
      { kind: 'drop-path-class', classes: ['test'] },
      { kind: 'require-grounded', except: ['architecture'] },
      { kind: 'budget', k: 12 },
    ]);
  });

  it('keeps the point before §106 as a value, so a row can be re-priced without reading a changelog', () => {
    // The two policies differ in exactly one step, and **a run prints both from one pool** - which is what makes the
    // difference between the rows the step rather than the day.
    expect(describeEmissionSteps(PREVIOUS_EMISSION_STEPS)).toBe('drop test, budget 12');
    expect(PREVIOUS_EMISSION_STEPS).toEqual([
      { kind: 'drop', categories: ['test'] },
      { kind: 'budget', k: 12 },
    ]);
  });

  it('is frozen, because a policy that can be edited at runtime is a figure that moves without a run', () => {
    expect(Object.isFrozen(SHIPPED_EMISSION_STEPS)).toBe(true);
    expect(Object.isFrozen(SHIPPED_EMISSION_STEPS[0])).toBe(true);
    expect(Object.isFrozen(PREVIOUS_EMISSION_STEPS)).toBe(true);
  });

  it('drops the test category and nothing else', () => {
    const items: Subject[] = [
      { id: 'a', category: 'bug' },
      { id: 'b', category: 'test' },
      { id: 'c', category: 'architecture' },
      { id: 'd', category: 'test' },
    ];
    const outcome = applyEmissionPolicy(items, [{ kind: 'drop', categories: ['test'] }]);
    expect(outcome.kept.map((item) => item.id)).toEqual(['a', 'c']);
    expect(outcome.droppedByCategory).toEqual([{ category: 'test', count: 2 }]);
  });

  it('keeps the highest scores and, on a tie, the order the caller already had', () => {
    // **A tie-break read from a sort's internal order is a tie-break that moves between runs**, and the two arms of a
    // pair would then differ in which comment survived rather than in the device.
    const items: Subject[] = [
      { id: 'first', category: 'bug', score: 5, pr: 'p1' },
      { id: 'second', category: 'bug', score: 9, pr: 'p1' },
      { id: 'third', category: 'bug', score: 5, pr: 'p1' },
      { id: 'fourth', category: 'bug', score: 7, pr: 'p1' },
    ];
    const kept = applyEmissionPolicy(items, [{ kind: 'budget', k: 3 }]).kept;
    expect(kept.map((item) => item.id)).toEqual(['second', 'fourth', 'first']);
  });

  it('budgets per pull request rather than across the run', () => {
    // **The corpus keys a golden by pull request plus its index**, so a budget applied across the run would spend one
    // pull request's slots on another's findings - a different rule, and a better score for it.
    const items = [...bullets(20, 'p1'), ...bullets(20, 'p2')];
    const kept = applyEmissionPolicy(items, [{ kind: 'budget', k: 12 }]).kept;
    expect(kept.filter((item) => item.pr === 'p1')).toHaveLength(12);
    expect(kept.filter((item) => item.pr === 'p2')).toHaveLength(12);
  });

  it('treats a caller with no pull-request key as one pull request', () => {
    // The command reviews one pull request at a time and its findings carry no key; the same twelve must reach a
    // reader whether or not the caller had to invent one.
    const items = Array.from({ length: 20 }, (_, at) => ({
      id: String(at),
      category: 'bug',
      score: at,
    }));
    expect(applyEmissionPolicy(items, [{ kind: 'budget', k: 12 }]).kept).toHaveLength(12);
  });

  it('reads a score that is an object as well as one that is a number', () => {
    // The harness ranks findings into `{ score: { score, actionable } }` and the artifact writes the number; a policy
    // that read only one shape would order the other as all-zero and keep whatever arrived first.
    const items = [
      { id: 'low', category: 'bug', score: { score: 1 } },
      { id: 'high', category: 'bug', score: { score: 3 } },
    ];
    expect(
      applyEmissionPolicy(items, [{ kind: 'budget', k: 1 }]).kept.map((item) => item.id),
    ).toEqual(['high']);
  });

  it('orders a caller with no scores by the order it was given', () => {
    // The command sorts by severity before it gets here, and a policy that re-sorted zeroes would silently replace the
    // command's order with the engine's.
    const items = ['critical', 'medium', 'low'].map((id) => ({ id, category: 'bug' }));
    expect(
      applyEmissionPolicy(items, [{ kind: 'budget', k: 2 }]).kept.map((item) => item.id),
    ).toEqual(['critical', 'medium']);
  });

  it('applies the steps in order, so a drop frees the slots the budget would have spent', () => {
    const items: Subject[] = [
      { id: 't1', category: 'test', score: 9, pr: 'p1' },
      { id: 't2', category: 'test', score: 8, pr: 'p1' },
      { id: 'b1', category: 'bug', score: 7, pr: 'p1' },
      { id: 'b2', category: 'bug', score: 6, pr: 'p1' },
    ];
    const both = applyEmissionPolicy(items, [
      { kind: 'drop', categories: ['test'] },
      { kind: 'budget', k: 2 },
    ]);
    expect(both.kept.map((item) => item.id)).toEqual(['b1', 'b2']);
    // The same steps reversed keep the two test findings and drop both bugs - which is the measurement §54 already
    // priced as the worse point, and the reason the order is a field rather than a convention.
    const reversed = applyEmissionPolicy(items, [
      { kind: 'budget', k: 2 },
      { kind: 'drop', categories: ['test'] },
    ]);
    expect(reversed.kept).toEqual([]);
  });

  it('counts what the budget removed, so a report can say why a comment is missing', () => {
    const outcome = applyEmissionPolicy(bullets(20), [{ kind: 'budget', k: 12 }]);
    expect(outcome.truncated).toBe(8);
    expect(outcome.droppedByCategory).toEqual([]);
  });

  it('passes the findings through untouched rather than rebuilding them', () => {
    // The command's findings carry twenty fields, and a policy that rebuilt them would be a second definition of the
    // report's shape - the kind of copy that goes stale one field at a time.
    const items = bullets(3);
    const outcome = applyEmissionPolicy(items, []);
    expect(outcome.kept).toEqual(items);
    expect(outcome.kept[0]).toBe(items[0]);
  });

  it('keeps a category when the policy says to, for a run that narrows rather than drops', () => {
    const items: Subject[] = [
      { id: 'a', category: 'security' },
      { id: 'b', category: 'bug' },
    ];
    const outcome = applyEmissionPolicy(items, [
      { kind: 'keep-category', categories: ['security'] },
    ]);
    expect(outcome.kept.map((item) => item.id)).toEqual(['a']);
  });

  it('names every step it implements, including the ones no shipped policy uses', () => {
    // **A label function that can only describe the shipped steps is a label function that fails the day a run varies
    // something else** - and the failure would be `budget undefined` in a table row, which reads as a cut.
    expect(
      describeEmissionSteps([
        { kind: 'keep-category', categories: ['security', 'bug'] },
        { kind: 'drop', categories: ['test', 'style'] },
        { kind: 'budget', k: 4 },
      ]),
    ).toBe('keep security+bug, drop test+style, budget 4');
  });

  it('counts nothing as dropped when the step keeps rather than drops, and says they were outside the profile', () => {
    // `keep-category` removes findings too, and **they are not findings the policy refused on a category's account** -
    // they are findings the run never asked for. Reporting them under `droppedByCategory` would tell a reader that the
    // test lane was suppressed on a run that only ever asked for security findings. **And they are not beyond the
    // budget either**: R-310 counts them in `outsideProfile` so the report sentence names the profile rather than a
    // budget that never bound.
    const items: Subject[] = [
      { id: 'a', category: 'security' },
      { id: 'b', category: 'bug' },
    ];
    const outcome = applyEmissionPolicy(items, [
      { kind: 'keep-category', categories: ['security'] },
    ]);
    expect(outcome.droppedByCategory).toEqual([]);
    expect(outcome.outsideProfile).toBe(1);
    expect(outcome.truncated).toBe(0);
  });

  it('keeps a finding whose category or score is absent, instead of treating absence as a match', () => {
    // **Two absences the pipeline really produces**: a lens finding the swarm never categorised, and a caller that
    // passes `{ score: {} }` because the ranker had no diff facts to score against. Reading either as a value would drop
    // an uncategorised finding under `drop test` (nothing equals the empty string) or sort it above every real score.
    const items = [
      { id: 'uncategorised', score: { score: 1 }, pullRequest: 'p9' },
      { id: 'also-uncategorised', score: {}, pullRequest: 'p9' },
      { id: 'scored', category: 'bug', score: 2, pullRequest: 'p9' },
    ];
    const outcome = applyEmissionPolicy(items, [
      { kind: 'drop', categories: ['test'] },
      { kind: 'budget', k: 2 },
    ]);
    // The uncategorised pair survives the drop, and the budget keeps the one real score plus the first of the ties -
    // **which is the order the caller gave**, not the order the scores happened to sort into.
    expect(outcome.kept.map((item) => item.id)).toEqual(['scored', 'uncategorised']);
  });

  it('refuses a step it does not implement instead of ignoring it', () => {
    // A typo in a policy is a shipped point that is not the priced one; silence would publish the difference.
    expect(() => applyEmissionPolicy(bullets(3), [{ kind: 'rank' } as never])).toThrow(
      /unknown emission step/u,
    );
  });

  it('prices an empty run as empty rather than throwing', () => {
    const outcome = applyEmissionPolicy([], SHIPPED_EMISSION_STEPS);
    expect(outcome.kept).toEqual([]);
    expect(outcome.truncated).toBe(0);
  });
});

describe('the path-class step §106 ships', () => {
  it('classifies the four populations the corpus prices, from the path alone', () => {
    // **Every path here is a real one from run `44693503049`**, because a classifier tested on invented paths is a
    // classifier tested on the shape its author imagined. The three `fixture` paths are golden outputs committed as
    // text; reading them as `test` would price them at the wrong class.
    const cases: readonly (readonly [string, string])[] = [
      ['src/Mod/TechDraw/App/DrawProjGroup.cpp', 'source'],
      ['src/gpu/vulkan/SDL_gpu_vulkan.c', 'source'],
      ['packages/intelligence/src/review/emission-policy.ts', 'source'],
      ['src/others/xml/parsers/lv_xml_obj_parser.c', 'source'],
      ['testdata/baselines/reference/submodule/conformance/importTag1.errors.txt', 'fixture'],
      ['src/Mod/TechDraw/__snapshots__/x.snap', 'fixture'],
      ['src/Mod/Part/App/Tests/FeaturePartCommon.cpp', 'test'],
      ['tests/unit/scripts/a-figure-names-every-row.test.ts', 'test'],
      ['src/3rdparty/salomesmesh/src/DriverSTL.cpp', 'vendored'],
      ['node_modules/left-pad/index.js', 'vendored'],
      ['docs/EVAL-CONTRACT.md', 'docs'],
      ['CHANGELOG.md', 'docs'],
      ['README.txt', 'docs'],
      ['LICENSE', 'other'],
      ['', 'other'],
    ];
    for (const [path, expected] of cases)
      expect([path, reviewPathClass(path)]).toEqual([path, expected]);
  });

  it('answers a class the list names for every path it is given, so the two cannot drift apart', () => {
    // **A classifier that returned a seventh class would make `classes: ['test']` a filter that silently misses.** The
    // property is checked over the paths above plus the degenerate ones a caller really produces.
    const paths = [
      'a/b.c',
      'A\\B\\C.PY',
      '.github/workflows/aacr-bench.yml',
      'src/',
      '/',
      'x',
      'packages/cli/src/commands/pr-review.ts',
      undefined,
    ];
    for (const path of paths) expect(REVIEW_PATH_CLASSES).toContain(reviewPathClass(path));
  });

  it('reads the file key when a report calls it that, because the command does', () => {
    // The harness's ranked rows call the field `path`, a report's findings call it `file`, and a lens finding - the shape
    // `review pr` passes - calls it `filePath`. **A step that read one of them would drop nothing on the callers that used
    // the others**, and the artifact would price a step the command does not apply - §54's defect one level down. The
    // third key was added because this test was written with the command's real shape and failed.
    const items = [
      { id: 'ranked', category: 'bug', path: 'tests/a.test.ts' },
      { id: 'reported', category: 'bug', file: 'tests/b.test.ts' },
      { id: 'lens', category: 'bug', filePath: 'tests/c.test.ts' },
      { id: 'source', category: 'bug', filePath: 'src/a.ts' },
    ];
    const kept = applyEmissionPolicy(items, [{ kind: 'drop-path-class', classes: ['test'] }]).kept;
    expect(kept.map((item) => item.id)).toEqual(['source']);
  });

  it('drops only the classes it names, and counts what it dropped', () => {
    const items: Subject[] = [
      { id: 't', category: 'bug', path: 'tests/a.test.ts' },
      { id: 'f', category: 'bug', path: 'testdata/goldens/a.txt' },
      { id: 's', category: 'bug', path: 'src/a.ts' },
    ];
    const outcome = applyEmissionPolicy(items, [{ kind: 'drop-path-class', classes: ['test'] }]);
    expect(outcome.kept.map((item) => item.id)).toEqual(['f', 's']);
    expect(outcome.droppedByPathClass).toEqual([{ pathClass: 'test', count: 1 }]);
    // **The drop is not a truncation**, and a report that counted it as one would tell a reader the budget refused a
    // comment the policy had already refused on the file's account.
    expect(outcome.truncated).toBe(0);
  });

  it('keeps a finding whose path is absent rather than reading absence as a test', () => {
    // A caller assembling findings by hand has no path to give, and **nothing equals `test`**, so the step must pass it
    // through - the same rule `drop test` follows for an uncategorised finding.
    const outcome = applyEmissionPolicy(
      [{ id: 'no-path', category: 'bug' }],
      [{ kind: 'drop-path-class', classes: ['test'] }],
    );
    expect(outcome.kept.map((item) => item.id)).toEqual(['no-path']);
    expect(outcome.droppedByPathClass).toEqual([]);
  });

  it('runs before the budget, so the slots it frees are spent on findings that can carry goldens', () => {
    // This is the arithmetic §106 priced: on the run above, the step raises the *score* because the twelve slots a pull
    // request has go to other files. A step applied after the budget would remove comments and buy nothing - which the
    // reversed order shows, keeping the test finding and dropping the source one.
    const items: Subject[] = [
      { id: 't1', category: 'bug', score: 9, pr: 'p1', path: 'tests/a.test.ts' },
      { id: 't2', category: 'bug', score: 8, pr: 'p1', path: 'tests/b.test.ts' },
      { id: 's1', category: 'bug', score: 7, pr: 'p1', path: 'src/a.ts' },
    ];
    const ordered = applyEmissionPolicy(items, [
      { kind: 'drop-path-class', classes: ['test'] },
      { kind: 'budget', k: 1 },
    ]);
    expect(ordered.kept.map((item) => item.id)).toEqual(['s1']);
    expect(ordered.droppedByPathClass).toEqual([{ pathClass: 'test', count: 2 }]);
    expect(ordered.truncated).toBe(0);
    const reversed = applyEmissionPolicy(items, [
      { kind: 'budget', k: 1 },
      { kind: 'drop-path-class', classes: ['test'] },
    ]);
    expect(reversed.kept).toEqual([]);
  });

  it('names the step in the label a table row prints', () => {
    expect(describeEmissionSteps([{ kind: 'drop-path-class', classes: ['test', 'fixture'] }])).toBe(
      'drop path test+fixture',
    );
    // **And an empty policy has a name too**, because a table row for "we applied nothing" has to print something and
    // the alternative is a row whose cut column is empty.
    expect(describeEmissionSteps([])).toBe('no rule');
  });
});

describe('the same policy at a budget a dispatch asked for', () => {
  it('moves the budget and nothing else, and leaves the shipped table alone', () => {
    const atTwenty = emissionStepsWithBudget(20);
    // **The steps that are not the budget are the same objects**, so a run at twenty cannot differ from the shipped
    // policy in a way nobody asked for.
    expect(atTwenty.slice(0, -1)).toEqual(SHIPPED_EMISSION_STEPS.slice(0, -1));
    expect(atTwenty.at(-1)).toEqual({ kind: 'budget', k: 20 });
    // **And the constant is still twelve**, because it is the product's default and a caller's request is not an edit.
    expect(SHIPPED_EMISSION_STEPS.at(-1)).toEqual({ kind: 'budget', k: 12 });
    expect(Object.isFrozen(atTwenty)).toBe(true);
  });

  it('refuses a budget that is not one', () => {
    for (const value of [0, 65, 2.5, Number.NaN]) {
      expect(() => emissionStepsWithBudget(value)).toThrow(/integer in 1\.\.64/u);
    }
  });

  it('spends more slots at twenty than at twelve on a pool that has twenty to spend', () => {
    // **The point of the whole function**: a pool with twenty findings on one pull request keeps twenty under the
    // derived steps and twelve under the shipped ones, so an artifact that claims the former and shows the latter is
    // visibly wrong rather than quietly wrong.
    const pool = bullets(20);
    expect(applyEmissionPolicy(pool, emissionStepsWithBudget(20)).kept).toHaveLength(20);
    expect(applyEmissionPolicy(pool, SHIPPED_EMISSION_STEPS).kept).toHaveLength(12);
  });
});

describe('the step that asks where a comment sits', () => {
  /** `n` findings on one pull request, the first `ungrounded` of them about lines the change did not touch. */
  function mix(n: number, ungrounded: number): Subject[] {
    return bullets(n).map((finding, at) => ({ ...finding, grounded: at >= ungrounded }));
  }

  it('keeps the grounded and counts what it removed, without calling it a truncation', () => {
    const outcome = applyEmissionPolicy(mix(6, 2), [{ kind: 'require-grounded' }]);
    expect(outcome.kept).toHaveLength(4);
    expect(outcome.droppedUngrounded).toBe(2);
    // **A filter is not a cap.** A reader told "two were truncated" would think the budget did it, and the two removals
    // would then be invisible in the one report that is meant to explain why a comment is not in front of them.
    expect(outcome.truncated).toBe(0);
    expect(outcome.kept.every((finding) => finding.grounded === true)).toBe(true);
  });

  it('treats a finding whose position nobody recorded as not grounded', () => {
    // **Absent is false**, because a comment that cannot be located cannot be promised to sit on the change - and a step
    // that read absence as true would be a no-op on every caller that did not supply the field. **One grounded finding is
    // in the pool** so the corpus is one that answers the question: §277 makes the step inapplicable on a corpus that
    // answers nothing, and that case is `a-requirement-no-corpus-records-is-not-a-requirement.test.ts`.
    const outcome = applyEmissionPolicy(
      [...bullets(3), { ...bullets(1, 'p2')[0], grounded: true }],
      [{ kind: 'require-grounded' }],
    );
    expect(outcome.kept).toHaveLength(1);
    expect(outcome.droppedUngrounded).toBe(3);
    expect(outcome.inapplicable).toEqual([]);
  });

  it('frees the slot an ungrounded comment would have spent when it runs before the budget', () => {
    // Fourteen findings, the top three ungrounded. Gate first, eleven grounded comments survive and the budget has
    // nothing to cap; budget first, three of the twelve slots go to comments the gate then drops, and nine reach a reader.
    const pool = mix(14, 3);
    const gated = applyEmissionPolicy(pool, [
      { kind: 'require-grounded' },
      { kind: 'budget', k: 12 },
    ]);
    const capped = applyEmissionPolicy(pool, [
      { kind: 'budget', k: 12 },
      { kind: 'require-grounded' },
    ]);
    expect(gated.kept).toHaveLength(11);
    expect(capped.kept).toHaveLength(9);
  });

  it("takes the caller's sentence for a step that could not run, and nothing else", () => {
    // **A reason is prose, not a verdict.** A caller that knows *why* the step has nothing to read - §280's deletion-only
    // change - says so; the step is still inapplicable and still keeps every comment, so a reason can never become the way
    // a rule stops applying. And a caller with nothing to add gets the default sentence rather than an empty one.
    const named = applyEmissionPolicy(bullets(4), [{ kind: 'require-grounded' }], {
      absentReason: () => 'the change adds no line, so no comment can stand on one',
    });
    expect(named.kept).toHaveLength(4);
    expect(named.droppedUngrounded).toBe(0);
    expect(named.inapplicable).toEqual([
      {
        step: 'require-grounded',
        reason: 'the change adds no line, so no comment can stand on one',
      },
    ]);
    const silent = applyEmissionPolicy(bullets(4), [{ kind: 'require-grounded' }], {
      absentReason: () => undefined,
    });
    expect(silent.inapplicable).toEqual([
      {
        step: 'require-grounded',
        reason: 'no finding in this report records whether it stands on a changed line',
      },
    ]);
  });

  it('leaves a corpus that records no grounding alone, and cuts one that does', () => {
    // **What §277 had to prove before the flip, in one assertion.** The shipped policy now asks a question, and the
    // command's own findings cannot answer it - so on that shape the answer is *keep everything* and say the step did not
    // run, rather than the empty report a literal reading of "absent is not true" would produce. On a corpus that answers,
    // the same constant cuts exactly as the dispatch priced it.
    const unanswered = applyEmissionPolicy(bullets(6), SHIPPED_EMISSION_STEPS);
    expect(unanswered.kept).toHaveLength(6);
    expect(unanswered.droppedUngrounded).toBe(0);
    expect(unanswered.inapplicable.map((entry) => entry.step)).toEqual(['require-grounded']);
    expect(SHIPPED_EMISSION_STEPS.some((step) => step.kind === 'require-grounded')).toBe(true);
    const answered = applyEmissionPolicy(mix(6, 2), SHIPPED_EMISSION_STEPS);
    expect(answered.kept).toHaveLength(4);
    expect(answered.droppedUngrounded).toBe(2);
  });

  it('accounts for every finding it was given', () => {
    // **The identity a report depends on**: what came in is what was kept plus each named reason it did not.
    const pool: Subject[] = [
      ...bullets(3, 'p1'),
      { id: 'test-1', category: 'test', score: 1, pr: 'p1', grounded: true },
      { id: 'path-1', category: 'bug', score: 1, pr: 'p1', path: 'src/a.test.ts', grounded: true },
      { id: 'loose', category: 'bug', score: 9, pr: 'p2', grounded: false },
    ];
    const outcome = applyEmissionPolicy(pool, LOCAL_EMISSION_STEPS);
    const accounted =
      outcome.kept.length +
      outcome.droppedUngrounded +
      outcome.droppedByCategory.reduce((sum, entry) => sum + entry.count, 0) +
      outcome.droppedByPathClass.reduce((sum, entry) => sum + entry.count, 0) +
      outcome.truncated;
    expect(accounted).toBe(pool.length);
  });

  it('names the preset in the words a table row would print', () => {
    expect(describeEmissionSteps(LOCAL_EMISSION_STEPS)).toBe(
      'drop test, drop path test, require grounded, budget 12',
    );
    // **And the row is derived from the steps**, so a preset edited without its label is a test failure rather than a
    // report that quotes a policy nobody runs.
    expect(LOCAL_EMISSION_STEPS.map((step) => step.kind)).toEqual([
      'drop',
      'drop-path-class',
      'require-grounded',
      'budget',
    ]);
    expect(Object.isFrozen(LOCAL_EMISSION_STEPS)).toBe(true);
  });
});

describe('the same step, scoped to the lanes a line can settle', () => {
  /** One grounded `bug`, one ungrounded `architecture`, and one ungrounded `bug`, in that order. */
  function mixed(): Subject[] {
    return [
      { id: 'bug-grounded', category: 'bug', score: 9, pr: 'p1', grounded: true },
      { id: 'design', category: 'architecture', score: 8, pr: 'p1', grounded: false },
      { id: 'bug-loose', category: 'bug', score: 7, pr: 'p1', grounded: false },
    ];
  }

  it('keeps an ungrounded comment whose category names a claim about the whole change', () => {
    // **The refusal §270 records, as a parameter.** A design remark is about the shape of the change rather than one of its
    // lines, so `grounded` is not a question it can answer; exempting it keeps the requirement where the requirement
    // means something and leaves the lane where it does not.
    const outcome = applyEmissionPolicy(mixed(), [
      { kind: 'require-grounded', except: ['architecture'] },
    ]);
    expect(outcome.kept.map((finding) => finding.id)).toEqual(['bug-grounded', 'design']);
    expect(outcome.droppedUngrounded).toBe(1);
    expect(outcome.truncated).toBe(0);
  });

  it('still accounts for every finding, with the exemption named as a keep rather than a drop', () => {
    const pool = mixed();
    const outcome = applyEmissionPolicy(pool, [
      { kind: 'require-grounded', except: ['architecture'] },
    ]);
    const accounted =
      outcome.kept.length +
      outcome.droppedUngrounded +
      outcome.droppedByCategory.reduce((sum, entry) => sum + entry.count, 0) +
      outcome.droppedByPathClass.reduce((sum, entry) => sum + entry.count, 0) +
      outcome.truncated;
    expect(accounted).toBe(pool.length);
  });

  it('exempts by the category it was given and by nothing else', () => {
    // **A prefix match would exempt a lane nobody named**, and a case-insensitive one would exempt a lane nobody named in
    // lower case; the step is a list of names, so the comparison is exact.
    for (const except of [['arch'], ['Architecture']]) {
      const outcome = applyEmissionPolicy(mixed(), [{ kind: 'require-grounded', except }]);
      expect(outcome.droppedUngrounded).toBe(2);
    }
    // And exempting a category keeps exactly the ungrounded members of it, not the lane beside it.
    const bug = applyEmissionPolicy(mixed(), [{ kind: 'require-grounded', except: ['bug'] }]);
    expect(bug.kept.map((finding) => finding.id)).toEqual(['bug-grounded', 'bug-loose']);
    expect(bug.droppedUngrounded).toBe(1);
  });

  it('reads an empty list as the unscoped step, not as an exemption for everything', () => {
    // **The failure mode this rules out**: `except: []` reaching `Array.prototype.includes('')` and a category-less
    // finding being kept by a step whose whole meaning is that it is grounded.
    const unscoped = applyEmissionPolicy(mixed(), [{ kind: 'require-grounded' }]);
    const empty = applyEmissionPolicy(mixed(), [{ kind: 'require-grounded', except: [] }]);
    expect(empty).toEqual(unscoped);
    expect(unscoped.kept).toHaveLength(1);
  });

  it('does not exempt a finding whose category nobody recorded', () => {
    const outcome = applyEmissionPolicy(
      [{ id: 'anonymous', score: 1, pr: 'p1', grounded: false }],
      [{ kind: 'require-grounded', except: ['architecture'] }],
    );
    expect(outcome.kept).toHaveLength(0);
    expect(outcome.droppedUngrounded).toBe(1);
  });

  it('says which lanes it exempted, and the shipped label is unchanged', () => {
    expect(
      describeEmissionSteps([
        { kind: 'require-grounded', except: ['architecture', 'documentation'] },
        { kind: 'budget', k: 12 },
      ]),
    ).toBe('require grounded except architecture+documentation, budget 12');
    // **`LOCAL_EMISSION_STEPS` keeps the unscoped step**: this iteration prices the scoped one and §271 records whether it
    // earns a preset of its own, so a default changed here would be a verdict written before the measurement.
    expect(describeEmissionSteps(LOCAL_EMISSION_STEPS)).toBe(
      'drop test, drop path test, require grounded, budget 12',
    );
  });
});

describe('the two taxonomies label the same comment differently', () => {
  /**
   * **The corpus §271's exemption could not see**: a finding the architecture lane filed and the report calls `bug`.
   *
   * The exemption was written in categories because a caller can name one, and the population it was *about* is the lane
   * - on run `48485564269` fifteen of the twenty-two comments the scoped step still removed were `architecture`-lane
   * findings filed as `bug`. A list of names cannot settle which list it is, so each list has its own field.
   */
  function disagreeing(): Subject[] {
    return [
      { id: 'grounded', category: 'bug', score: 9, pr: 'p1', grounded: true },
      // Category says bug, the producer says architecture. **This is the comment the category list could not exempt.**
      {
        id: 'filed-bug',
        category: 'bug',
        score: 8,
        pr: 'p1',
        grounded: false,
        lane: 'architecture',
      },
      // Category says architecture, the producer says bug. The mirror image, which the lane list cannot exempt.
      {
        id: 'called-design',
        category: 'architecture',
        score: 7,
        pr: 'p1',
        grounded: false,
        lane: 'bug',
      },
      { id: 'loose', category: 'bug', score: 6, pr: 'p1', grounded: false, lane: 'testing' },
    ];
  }

  it('exempts by the field the exemption names, and the two fields keep different comments', () => {
    // **The measurement, as a test**: the category list keeps one comment the lane list removes and removes one the lane
    // list keeps. That is why §271's retention figure is a claim about one list and not about "design remarks".
    const byCategory = applyEmissionPolicy(disagreeing(), [
      { kind: 'require-grounded', except: ['architecture'] },
    ]);
    const byLane = applyEmissionPolicy(disagreeing(), [
      { kind: 'require-grounded', exceptLanes: ['architecture'] },
    ]);
    expect(byCategory.kept.map((finding) => finding.id)).toEqual(['grounded', 'called-design']);
    expect(byLane.kept.map((finding) => finding.id)).toEqual(['grounded', 'filed-bug']);
    expect(byCategory.droppedUngrounded).toBe(2);
    expect(byLane.droppedUngrounded).toBe(2);
  });

  it('keeps a comment either list names, because two lists are one exemption in two taxonomies', () => {
    const both = applyEmissionPolicy(disagreeing(), [
      { kind: 'require-grounded', except: ['architecture'], exceptLanes: ['architecture'] },
    ]);
    expect(both.kept.map((finding) => finding.id)).toEqual([
      'grounded',
      'filed-bug',
      'called-design',
    ]);
    // **One count for one reason**: the step asks one question, and a report that printed two removals would invite the
    // reading that a comment was removed twice.
    expect(both.droppedUngrounded).toBe(1);
  });

  it('reads the lane from the key the command writes, because the product calls it a lens', () => {
    // `joinLensFindings` files the producer under `lens`; the artifact's ranked rows file it under `lane`. **A step that
    // read one of them would exempt nothing on the callers that used the other** - §54's defect, one field over.
    const lensFinding = {
      id: 'lens',
      category: 'bug',
      score: 1,
      pr: 'p1',
      grounded: false,
      lens: 'architecture',
    };
    expect(
      applyEmissionPolicy(
        [lensFinding],
        [{ kind: 'require-grounded', exceptLanes: ['architecture'] }],
      ).kept,
    ).toEqual([lensFinding]);
    // And a finding with neither key is exempted by neither list.
    expect(
      applyEmissionPolicy(
        [{ id: 'anon', category: 'bug', score: 1, pr: 'p1', grounded: false }],
        [{ kind: 'require-grounded', exceptLanes: ['architecture'] }],
      ).kept,
    ).toHaveLength(0);
  });

  it('reads an empty lane list as the unscoped step, and does not let a blank name exempt anything', () => {
    const unscoped = applyEmissionPolicy(disagreeing(), [{ kind: 'require-grounded' }]);
    expect(
      applyEmissionPolicy(disagreeing(), [{ kind: 'require-grounded', exceptLanes: [] }]),
    ).toEqual(unscoped);
    // **The one value that must never reach a comparison**: a category-less finding and an exemption written `['']`.
    const blank = applyEmissionPolicy(
      [{ id: 'anonymous', score: 1, pr: 'p1', grounded: false }],
      [{ kind: 'require-grounded', except: [''], exceptLanes: [''] }],
    );
    expect(blank.kept).toHaveLength(0);
    expect(blank.droppedUngrounded).toBe(1);
  });

  it('says which taxonomy each exemption was written in', () => {
    expect(
      describeEmissionSteps([{ kind: 'require-grounded', exceptLanes: ['architecture'] }]),
    ).toBe('require grounded except lane architecture');
    expect(
      describeEmissionSteps([
        { kind: 'require-grounded', except: ['architecture'], exceptLanes: ['architecture'] },
      ]),
    ).toBe('require grounded except architecture and lane architecture');
    // **The category label is unchanged**, because §271's table rows were printed with it and a label that moved would
    // detach four published figures from the row that prices them.
    expect(describeEmissionSteps([{ kind: 'require-grounded', except: ['architecture'] }])).toBe(
      'require grounded except architecture',
    );
  });
});
