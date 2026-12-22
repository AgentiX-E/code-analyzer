// The rule that ships has to act on the report the command writes, or the confirmation bought a paragraph.
//
// §277 flipped the default to `drop test, drop path test, require grounded except architecture, budget 12` after a third
// held-out dispatch at a third of the budget. The flip was made safe by an **inapplicable** rule: a report that records
// grounding for no finding keeps everything and says the step did not run - which is what the command's own report did,
// because the findings it built carried `inDiff` and not `grounded`. **The step therefore removed nothing from any
// comment a user received, while the contract said it was the default.**
//
// **The command was not actually unable to answer.** It has the patch - `collectDiffFacts` already reads it for the
// ranking and `groundFindings` already reads it for the file checks - so the fact the step asks for is one call away, and
// the difference between *this corpus cannot answer* and *this caller did not ask* is the difference between a rule that
// ships and a rule that is filed. `applyShippedPolicy` asks.
//
// **What is still inapplicable, and why that is not a gap.** A caller with no diff at all - a JSON report replayed from
// records that carry no line - still gets the old sentence, and `applyEmissionPolicy`'s own suite pins it. This file pins
// the other half: a caller that has the diff does not get it.

import { CORROBORATED_EMISSION_STEPS, DEFECT_EMISSION_STEPS } from '@code-analyzer/intelligence';
import { describe, expect, it } from 'vitest';

import { applyShippedPolicy } from '../commands/pr-review.js';

import type { PrReviewFinding } from '../commands/pr-review.js';

/** One finding, spelled the way the command spells it after the lenses have run. */
function finding(over: Partial<PrReviewFinding> & { id: string }): PrReviewFinding {
  return {
    file: 'src/lookup.ts',
    line: 11,
    endLine: 11,
    severity: 'high',
    category: 'bug',
    lens: 'logic',
    source: 'lens',
    title: '`find` dereferences a missing row',
    description: 'The lookup returns `undefined` and the caller reads `.value` from it.',
    snippet: 'return row.value;',
    confidence: 'rule',
    autoFixable: false,
    inDiff: true,
    ...over,
  };
}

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

/**
 * **A change whose every line is a removal.** The hunk has context and `-` lines and not one `+` line, which is what a
 * pull request that deletes dead code looks like - and the input on which a grounding requirement has no answer to give.
 */
const DELETION = [
  'diff --git a/src/lookup.ts b/src/lookup.ts',
  '--- a/src/lookup.ts',
  '+++ b/src/lookup.ts',
  '@@ -10,6 +10,4 @@ export function find(id) {',
  '   const row = rows.get(id);',
  '-  log(row);',
  '-  audit(row);',
  '   return row.value;',
  ' }',
].join('\n');

describe('the shipped policy, on a report the command has the diff for', () => {
  it('keeps the comment that stands on an added line and removes the one that does not', () => {
    const grounded = finding({ id: 'on-added', line: 11, endLine: 12 });
    const contextOnly = finding({ id: 'on-context', line: 14, endLine: 14 });
    const run = applyShippedPolicy([grounded, contextOnly], PATCH);
    expect(run.kept.map((entry) => entry.id)).toEqual(['on-added']);
    expect(run.outcome.droppedUngrounded).toBe(1);
  });

  it('does not declare the step inapplicable, because this caller answered it', () => {
    // **The sentence §277.4 wrote about the command is the sentence this call retires.** A report that said the rule did
    // not run, on a report whose every finding carries the flag, would send a reader looking for a rule that is in force.
    const run = applyShippedPolicy([finding({ id: 'on-added' })], PATCH);
    expect(run.outcome.inapplicable).toEqual([]);
  });

  it('exempts an architecture finding the change did not touch, which is the measured exemption', () => {
    // §277 bought this exemption with a dispatch: the unscoped device won on a remark-shaped key by deleting design
    // review, and 32 of the 40 comments it removed were architecture findings. **The exemption is the shipped list**, and
    // a test that let the plain step through here would ship the device the campaign refused.
    const design = finding({ id: 'design', line: 14, endLine: 14, category: 'architecture' });
    const run = applyShippedPolicy([design], PATCH);
    expect(run.kept.map((entry) => entry.id)).toEqual(['design']);
    expect(run.outcome.droppedUngrounded).toBe(0);
  });

  it('still drops the categories and the path classes the rule names before it asks about grounding', () => {
    const test = finding({ id: 'test', category: 'test' });
    const pathTest = finding({ id: 'path-test', file: 'src/lookup.spec.ts' });
    const run = applyShippedPolicy([test, pathTest, finding({ id: 'kept' })], PATCH);
    expect(run.kept.map((entry) => entry.id)).toEqual(['kept']);
    expect(run.outcome.droppedByCategory).toEqual([{ category: 'test', count: 1 }]);
    expect(run.outcome.droppedByPathClass).toEqual([{ pathClass: 'test', count: 1 }]);
  });

  it('keeps the order the severity sort gave, so the report does not reorder itself', () => {
    const first = finding({ id: 'first', line: 11 });
    const second = finding({ id: 'second', line: 12 });
    expect(applyShippedPolicy([first, second], PATCH).kept.map((entry) => entry.id)).toEqual([
      'first',
      'second',
    ]);
  });

  it('at the budget, keeps the findings with the strongest evidence rather than the first twelve in file order', () => {
    // **R-296.** The budget step orders by `score`; the command supplies its actionability score (`weighFinding`), so a
    // finding that quotes an added line, names what to change and is not hedged outranks a vague low finding even when
    // it arrives last. Twelve weak candidates plus one strong one exercise the cap with the strong one at the end.
    const weak = Array.from({ length: 12 }, (_, at) =>
      finding({
        id: `weak-${String(at)}`,
        line: 11,
        severity: 'low',
        title: `might be wrong in place ${String(at)}`,
        description: 'This might be a problem somewhere in the function.',
      }),
    );
    const strong = finding({
      id: 'strong',
      line: 12,
      severity: 'critical',
      title: '`log(row)` runs after the early return was meant to skip it',
      description: 'The added line calls `log` for a row that is present.',
      snippet: '  log(row);',
      suggestion: 'Remove the log call.',
    });
    const run = applyShippedPolicy([...weak, strong], PATCH);
    expect(run.kept).toHaveLength(12);
    expect(run.kept.map((entry) => entry.id)).toContain('strong');
    expect(run.kept.map((entry) => entry.id)).not.toContain('weak-11');
    expect(run.outcome.truncated).toBe(1);
  });

  it('keeps every comment on a change that only deletes code, and says why the step did not run', () => {
    // **A deletion-only pull request is the input this rule cannot answer, and answering it anyway empties the report.**
    // There is no added line anywhere in the diff, so `grounded` is `false` for every finding and a step that read that
    // answer would remove every comment from a change whose whole content is code being taken away - which is the defect
    // §277.4 caught one corpus over, arriving through the input instead of through a missing field.
    //
    // **So the caller reports the step as inapplicable rather than passing a verdict it did not have.** The sentence is
    // the one §277.4 wrote, and the reader is told the requirement did not run instead of being told it ran and refused
    // everything.
    const context = finding({ id: 'on-context', line: 11, endLine: 11 });
    const run = applyShippedPolicy([context], DELETION);
    expect(run.kept.map((entry) => entry.id)).toEqual(['on-context']);
    expect(run.outcome.droppedUngrounded).toBe(0);
    expect(run.outcome.inapplicable).toEqual([
      {
        step: 'require-grounded',
        reason: 'the change adds no line, so no comment can stand on one',
      },
    ]);
  });
});

describe('the defect-only profile applied where the shipped policy is applied', () => {
  it('keeps the bug finding, drops the design and documentation ones, and counts them as outside the profile', () => {
    const bug = finding({ id: 'bug' });
    const design = finding({ id: 'design', category: 'architecture' });
    const doc = finding({ id: 'doc', category: 'documentation', line: 12, endLine: 12 });
    const run = applyShippedPolicy([bug, design, doc], PATCH, DEFECT_EMISSION_STEPS);
    expect(run.kept.map((entry) => entry.id)).toEqual(['bug']);
    // **Outside the profile, not a category refusal and not a budget cut**: the profile is a narrowing request.
    expect(run.outcome.outsideProfile).toBe(2);
    expect(run.outcome.droppedByCategory).toEqual([]);
    expect(run.outcome.truncated).toBe(0);
  });

  it('spends the same twelve-comment budget, in the actionability order the command supplies', () => {
    const strong = finding({
      id: 'strong',
      line: 12,
      severity: 'critical',
      title: '`log(row)` runs after the early return was meant to skip it',
      description: 'The added line calls `log` for a row that is present.',
      snippet: '  log(row);',
      suggestion: 'Remove the log call.',
    });
    const weak = Array.from({ length: 12 }, (_, at) =>
      finding({
        id: `weak-${String(at)}`,
        line: 11,
        severity: 'low',
        title: `might be wrong in place ${String(at)}`,
        description: 'This might be a problem somewhere in the function.',
      }),
    );
    const run = applyShippedPolicy([...weak, strong], PATCH, DEFECT_EMISSION_STEPS);
    expect(run.kept).toHaveLength(12);
    expect(run.kept.map((entry) => entry.id)).toContain('strong');
    expect(run.outcome.truncated).toBe(1);
  });
});

describe('the corroborated-only profile applied where the shipped policy is applied', () => {
  it('keeps the finding two reviewers agreed on and counts the single one as uncorroborated', () => {
    const agreed = finding({ id: 'agreed', agreement: 2 });
    const single = finding({ id: 'single' });
    const run = applyShippedPolicy([agreed, single], PATCH, CORROBORATED_EMISSION_STEPS);
    expect(run.kept.map((entry) => entry.id)).toEqual(['agreed']);
    expect(run.outcome.droppedUncorroborated).toBe(1);
    expect(run.outcome.truncated).toBe(0);
    expect(run.outcome.inapplicable).toEqual([]);
  });

  it('keeps the corroborated finding on a deletion-only change without asking the grounding question', () => {
    // **The profile has no grounding step**, so the deletion-only sentence the shipped policy uses must not attach to
    // the agreement step: the reason a step is inapplicable is a property of the step, not of the patch.
    const run = applyShippedPolicy(
      [finding({ id: 'agreed', agreement: 2 }), finding({ id: 'single' })],
      DELETION,
      CORROBORATED_EMISSION_STEPS,
    );
    expect(run.kept.map((entry) => entry.id)).toEqual(['agreed']);
    expect(run.outcome.droppedUncorroborated).toBe(1);
    expect(run.outcome.inapplicable).toEqual([]);
  });

  it('names the agreement step with its own reason when no finding records an agreement', () => {
    // **A report whose findings never recorded a concurrence** (the deterministic lanes, a serialized report) keeps
    // everything and says the agreement step did not run; the sentence must not be the deletion-only grounding one.
    const run = applyShippedPolicy(
      [finding({ id: 'only' })],
      DELETION,
      CORROBORATED_EMISSION_STEPS,
    );
    expect(run.kept.map((entry) => entry.id)).toEqual(['only']);
    expect(run.outcome.droppedUncorroborated).toBe(0);
    expect(run.outcome.inapplicable).toEqual([
      {
        step: 'require-agreement',
        reason: 'no finding in this report records how many reviewers concurred',
      },
    ]);
  });

  it('keeps the shipped deletion-only reason for the grounding step', () => {
    const run = applyShippedPolicy([finding({ id: 'on-context' })], DELETION);
    expect(run.outcome.inapplicable).toEqual([
      {
        step: 'require-grounded',
        reason: 'the change adds no line, so no comment can stand on one',
      },
    ]);
  });
});
