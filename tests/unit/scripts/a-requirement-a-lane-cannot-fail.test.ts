/**
 * **The requirement has a lane it cannot judge, and exempting that lane is a parameter rather than a second step.**
 *
 * §270 priced `require-grounded` on three records and refused it as a default for one reason: 32 of the 40 comments it
 * removes from the pool are `architecture` findings. A design remark is about the shape of a change, not about one of its
 * lines, so *does this range cover an added line* is a question the remark cannot fail - the step is not measuring the
 * comment's quality there, it is measuring which lane the comment belongs to.
 *
 * So the repair is not a new device. It is the same step with the lanes it cannot judge named, and the cases here are the
 * ways that parameter can be wrong:
 *
 * - **absent and empty both mean "exempt nothing"**, because a step that forgot its list must be the step §270 priced;
 * - **the names are exact**, or a list exempts a lane nobody wrote;
 * - **the step still runs before the budget**, so the slot an exempted comment takes is a slot a grounded comment did not
 *   get - which is the price the exemption charges and the reason §271 measures it rather than assuming it;
 * - **the spelling round-trips**, so a table row that scoped the step can be rebuilt from its own label.
 */
import { describe, expect, it } from 'vitest';

import {
  applyCut,
  cutFromSteps,
  describeCut,
  parseCut,
} from '../../../scripts/lib/operating-point.mjs';

import type { EmittedFinding } from '../../../scripts/lib/operating-point.d.mts';

const finding = (
  category: string,
  score: number,
  grounded: boolean,
  id = `${category}-${String(score)}`,
): EmittedFinding & { id: string } =>
  ({
    pr: 'acme/widgets#1',
    path: 'src/a.ts',
    category,
    score,
    actionable: true,
    grounded,
    matchedGoldens: [],
    // The id is this file's own label for a row; the arithmetic never reads it.
    id,
  }) as EmittedFinding & { id: string };

const ids = (findings: readonly EmittedFinding[]): string[] =>
  findings.map((entry) => String((entry as { id?: string }).id));

const rows = (): EmittedFinding[] => [
  finding('architecture', 9, false, 'design'),
  finding('bug', 8, false, 'bug-loose'),
  finding('bug', 7, true, 'bug-grounded'),
];

describe('a grounding requirement a lane cannot fail', () => {
  it('keeps the ungrounded comment whose category was exempted and drops the rest', () => {
    const kept = applyCut(rows(), [{ kind: 'require-grounded', except: ['architecture'] }]);
    expect(ids(kept)).toEqual(['design', 'bug-grounded']);
  });

  it('is the unscoped step when the list is absent, which is what ships', () => {
    const scoped = applyCut(rows(), [{ kind: 'require-grounded', except: [] }]);
    const unscoped = applyCut(rows(), [{ kind: 'require-grounded' }]);
    expect(ids(scoped)).toEqual(ids(unscoped));
    expect(ids(unscoped)).toEqual(['bug-grounded']);
  });

  it('matches the name exactly, so a prefix exempts nothing', () => {
    // **A `startsWith` would exempt every lane whose name begins with a listed one**, and the list would then read as a
    // taxonomy when it is a set of names.
    for (const except of [['arch'], ['Architecture'], ['ARCHITECTURE']]) {
      expect(ids(applyCut(rows(), [{ kind: 'require-grounded', except }]))).toEqual([
        'bug-grounded',
      ]);
    }
  });

  it('lets an exempted comment spend a budget slot, which is the cost of the exemption', () => {
    // **The order is the policy.** With the gate first, the design remark and the grounded bug reach a reader; with the
    // budget first, the ungrounded bug takes the second slot and the gate then removes it, so one comment reaches a reader
    // instead of two. An exemption is therefore not free: it competes for the cap like any other comment.
    const gated = applyCut(rows(), [
      { kind: 'require-grounded', except: ['architecture'] },
      { kind: 'budget', k: 2 },
    ]);
    const capped = applyCut(rows(), [
      { kind: 'budget', k: 2 },
      { kind: 'require-grounded', except: ['architecture'] },
    ]);
    expect(ids(gated)).toEqual(['design', 'bug-grounded']);
    expect(ids(capped)).toEqual(['design']);
  });

  it('leaves a grounded comment of an exempted category alone', () => {
    const kept = applyCut(
      [finding('architecture', 5, true, 'design-grounded')],
      [{ kind: 'require-grounded', except: ['architecture'] }],
    );
    expect(ids(kept)).toEqual(['design-grounded']);
  });

  it('spells the scoped step and parses it back to the same step', () => {
    const steps = [
      { kind: 'require-grounded' as const, except: ['architecture', 'documentation'] },
    ];
    expect(cutFromSteps(steps)).toBe('require:grounded-except-architecture,documentation');
    expect(parseCut('require:grounded-except-architecture,documentation')).toEqual(steps);
  });

  it('refuses an exemption list that names nothing', () => {
    // **The spelling is the guard.** `require:grounded-except-` is a step whose author stopped typing, and reading it as
    // "exempt nothing" would file it under the unscoped cut in a table that claims it was scoped.
    expect(() => parseCut('require:grounded-except-')).toThrow(/names no exempt category/u);
    expect(cutFromSteps([{ kind: 'require-grounded', except: [] }])).toBeNull();
    expect(cutFromSteps([{ kind: 'require-grounded', except: ['  '] }])).toBeNull();
  });

  it('prints the exemption in the label a table row carries', () => {
    expect(describeCut([{ kind: 'require-grounded', except: ['architecture'] }])).toBe(
      'require grounded except architecture',
    );
    expect(describeCut([{ kind: 'require-grounded' }])).toBe('require grounded');
  });

  it('keeps the unscoped spelling for a step with no list, so §270 stays reproducible', () => {
    // **The published cut is `require:grounded`**, and a printed step that gained a suffix would make the artifact that
    // quotes it a cut this parser reads as a different one.
    expect(cutFromSteps([{ kind: 'require-grounded' }])).toBe('require:grounded');
    expect(parseCut('require:grounded')).toEqual([{ kind: 'require-grounded' }]);
  });
});
