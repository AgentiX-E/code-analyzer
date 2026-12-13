// A requirement no corpus records is not a requirement, and the cut has to say so:
//
// §277 confirms `require-grounded except architecture` on a third held-out dispatch, which makes it the shipped rule. The
// blocking question is not whether it is better on AACR - it is what it does to a corpus that **does not record whether a
// comment stands on a changed line**. Martian is that corpus: its ranked rows carry no `grounded` flag, so a step that read
// absent as false would delete every comment the reviewer wrote and publish a zero that looks like a measurement.
//
// **Two refusals and this file is the third option.** Dropping everything is a defect; silently keeping everything is the
// omission this campaign refuses; so the step is **inapplicable** on a report that records nothing, keeps the report whole,
// and names itself in the outcome. On a report that records anything at all the step applies exactly as it was measured,
// including the conservative reading of a finding that stays silent in a corpus that is otherwise answered.
//
// **The shipped exemption is the measured one.** §271 exempted a *category* list, and no dispatch has priced a lane list,
// so `exceptLanes` is available to a caller and is not what the product applies - the case at the end pins that down,
// because "exempt the design lane" is the change a reader would most reasonably assume had happened.

import { describe, expect, it } from 'vitest';

import {
  SHIPPED_EMISSION_STEPS,
  applyEmissionPolicy,
  describeEmissionSteps,
} from '../../review/emission-policy.js';

import type { EmissionStep } from '../../review/emission-policy.js';

interface Candidate {
  readonly pr: string;
  readonly filePath: string;
  readonly category: string;
  readonly lane?: string;
  readonly score: number;
  readonly grounded?: boolean;
}

const at = (category: string, score: number, extra: Partial<Candidate> = {}): Candidate => ({
  pr: 'o/r#1',
  filePath: 'src/a.ts',
  category,
  score,
  ...extra,
});

const GROUNDED_STEPS: readonly EmissionStep[] = [
  { kind: 'require-grounded', except: ['architecture'] },
];

describe('a grounding requirement on a corpus that records no grounding', () => {
  it('keeps the whole report and names the step it could not run', () => {
    const reported = [at('bug', 9), at('security', 8), at('maintainability', 7)];
    const cut = applyEmissionPolicy(reported, GROUNDED_STEPS);
    expect(cut.kept).toHaveLength(3);
    expect(cut.droppedUngrounded).toBe(0);
    expect(cut.inapplicable).toEqual([
      {
        step: 'require-grounded',
        reason: 'no finding in this report records whether it stands on a changed line',
      },
    ]);
  });

  it('is the shape the command actually passes, so the shipped default cannot empty a report', () => {
    // **The `review pr` command's findings carry no grounding flag** - `groundFindings` removes the findings it cannot
    // ground and hands the rest on without a boolean. If the shipped policy dropped what it cannot judge, this call would
    // return nothing, which is what makes this case the one that had to exist before the flip.
    const reported = [
      { pr: 'o/r#1', filePath: 'src/a.ts', category: 'bug', score: 9 },
      { pr: 'o/r#1', filePath: 'src/b.ts', category: 'architecture', score: 8 },
    ];
    const cut = applyEmissionPolicy(reported, SHIPPED_EMISSION_STEPS);
    expect(cut.kept).toHaveLength(2);
    expect(cut.droppedUngrounded).toBe(0);
    expect(cut.truncated).toBe(0);
    expect(cut.inapplicable.map((entry) => entry.step)).toEqual(['require-grounded']);
  });

  it('does not report itself as inapplicable when the corpus answers', () => {
    const reported = [at('bug', 9, { grounded: true }), at('bug', 8, { grounded: false })];
    const cut = applyEmissionPolicy(reported, GROUNDED_STEPS);
    expect(cut.kept.map((entry) => entry.score)).toEqual([9]);
    expect(cut.droppedUngrounded).toBe(1);
    expect(cut.inapplicable).toEqual([]);
  });

  it('reads one answered finding as a corpus that answers, and still refuses the silent one', () => {
    // **Absent is not true**, and one answered row is enough to make the corpus answerable: a review that says where two
    // of its three comments sit has said what the question is, so the third is not a corpus property but a gap.
    const reported = [
      at('bug', 9, { grounded: true }),
      at('bug', 8, { grounded: false }),
      at('bug', 7),
    ];
    const cut = applyEmissionPolicy(reported, GROUNDED_STEPS);
    expect(cut.kept.map((entry) => entry.score)).toEqual([9]);
    expect(cut.droppedUngrounded).toBe(2);
    expect(cut.inapplicable).toEqual([]);
  });
});

describe('what the product now ships', () => {
  it('names the confirmed rule in the label the command prints', () => {
    expect(describeEmissionSteps(SHIPPED_EMISSION_STEPS)).toBe(
      'drop test, drop path test, require grounded except architecture, budget 12',
    );
  });

  it('places the step before the budget, so a slot goes to a grounded comment', () => {
    const kinds = SHIPPED_EMISSION_STEPS.map((step) => step.kind);
    expect(kinds.indexOf('require-grounded')).toBeLessThan(kinds.indexOf('budget'));
  });

  it('keeps design remarks and drops the rest of what it cannot place', () => {
    const reported = [
      at('bug', 9, { grounded: true }),
      at('architecture', 9, { grounded: false }),
      at('bug', 9, { grounded: false }),
      at('security', 9, { grounded: false }),
    ];
    const cut = applyEmissionPolicy(reported, SHIPPED_EMISSION_STEPS);
    expect(cut.kept.map((entry) => `${entry.category}:${String(entry.grounded)}`)).toEqual([
      'bug:true',
      'architecture:false',
    ]);
    expect(cut.droppedUngrounded).toBe(2);
  });

  it('does not exempt the design lane, because no dispatch priced that list', () => {
    // §271's exemption is a **category** list and the three looks that confirmed it measured that list. A lane list is a
    // different rule, priced by nothing; shipping it inside the step that passed would be the silent substitution this
    // campaign refuses, so a `bug` filed by the design lane is removed here and the field stays for a caller to ask for.
    const reported = [
      at('bug', 9, { grounded: false, lane: 'architecture' }),
      at('bug', 8, { grounded: true, lane: 'architecture' }),
    ];
    const cut = applyEmissionPolicy(reported, SHIPPED_EMISSION_STEPS);
    expect(cut.kept.map((entry) => entry.score)).toEqual([8]);
    expect(cut.droppedUngrounded).toBe(1);
  });
});
