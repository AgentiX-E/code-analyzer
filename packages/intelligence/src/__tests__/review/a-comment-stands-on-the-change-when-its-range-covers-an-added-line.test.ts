// One predicate, two callers: the harness that priced the grounding requirement and the command that has to apply it.
//
// §277 confirmed `require-grounded except architecture` as the shipped default on a third held-out dispatch. The step
// reads one fact - *does this finding's range cover a line the change added* - and until now only the harness computed it
// (`weighFinding`), inline, where no product path could reach it. The command therefore handed the policy a list with no
// `grounded` flag on any finding, the step declared itself **inapplicable**, and the rule that ships removed nothing from
// the comments a user receives.
//
// **Two implementations of the same predicate is the defect this file prevents.** The harness's figure is a price for one
// definition; a second definition in the command would make the report and the figure disagree about which comments a
// reader sees, and neither would be wrong on its own terms. So the intersection moves into `coversAddedLine` and both
// callers read it.
//
// The cases below are the ones the boundary is made of: an added line inside the range, a range that only touches context,
// a range written backwards (the fields come from two producers and neither promises an order), a path the diff never
// shows, and a line the engine could not resolve at all - which is *unknown*, not *false by measurement*, and is answered
// the way the ranking has always answered it.

import { describe, expect, it } from 'vitest';

import { collectDiffFacts, coversAddedLine } from '../../review/actionability.js';

const PATCH = [
  'diff --git a/src/lookup.ts b/src/lookup.ts',
  '--- a/src/lookup.ts',
  '+++ b/src/lookup.ts',
  '@@ -10,4 +10,6 @@ export function find(id) {',
  '   const row = rows.get(id);',
  '+  if (row === undefined) return null;',
  '+  log(row);',
  '   return row.value;',
  ' }',
].join('\n');

const facts = collectDiffFacts(PATCH);

describe('a comment stands on the change when its range covers an added line', () => {
  it('reads an added line inside the range as grounded', () => {
    expect(coversAddedLine(facts, 'src/lookup.ts', 11, 11)).toBe(true);
    expect(coversAddedLine(facts, 'src/lookup.ts', 11, 12)).toBe(true);
  });

  it('reads a range that only touches context lines as ungrounded', () => {
    // The hunk shows lines 10, 13 and 14 - a comment there is postable on the pull request, and it is not about code this
    // change added. **That is the population the requirement removes**, and reading it as grounded would price a step
    // that never fires.
    expect(coversAddedLine(facts, 'src/lookup.ts', 10, 10)).toBe(false);
    expect(coversAddedLine(facts, 'src/lookup.ts', 13, 14)).toBe(false);
  });

  it('normalises a range written backwards', () => {
    // `startLine` and `endLine` come from two producers and neither promises an order; the ranking has always read the
    // interval rather than the pair, and a predicate that did not would silently answer *no* to a real intersection.
    expect(coversAddedLine(facts, 'src/lookup.ts', 12, 11)).toBe(true);
  });

  it('reads a path the diff never shows as ungrounded', () => {
    expect(coversAddedLine(facts, 'src/other.ts', 11, 11)).toBe(false);
    expect(coversAddedLine(facts, 'src/lookup.ts', 900, 900)).toBe(false);
  });

  it('reads a line the engine could not resolve as ungrounded rather than crashing', () => {
    // **Unknown is answered no, not thrown**, because the caller is a filter over a report and one unresolvable finding
    // may not take the report down with it.
    expect(coversAddedLine(facts, 'src/lookup.ts', undefined, 11)).toBe(false);
    expect(coversAddedLine(facts, 'src/lookup.ts', 11, undefined)).toBe(false);
    expect(coversAddedLine(facts, 'src/lookup.ts', Number.NaN, 11)).toBe(false);
    expect(coversAddedLine(facts, 'src/lookup.ts', 11.5, 11.5)).toBe(false);
  });

  it('reads a diff of one file with no `diff --git` header, which is what a single-hunk paste looks like', () => {
    const bare = collectDiffFacts(
      ['+++ b/src/only.ts', '@@ -1,1 +1,2 @@', ' const a = 1;', '+const b = 2;'].join('\n'),
    );
    expect(coversAddedLine(bare, 'src/only.ts', 2, 2)).toBe(true);
    expect(coversAddedLine(bare, 'src/only.ts', 1, 1)).toBe(false);
  });
});
