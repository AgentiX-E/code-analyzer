// @code-analyzer/intelligence — the maintainability lane is asked its own question, and nothing else changes
//
// **The measurement this file holds the contract to.** Run `47816716133` emitted 515 findings, of which 15 were
// `maintainability` - and ten of those fifteen were credited (0.6667), the joint-highest precision in the run. The
// corpus's answer key is 191 maintainability goldens of 452, so the lane that exists to answer them was not wrong when
// it spoke; it was nearly silent. The contract it was reading is why: rule 1 says a review reporting only improvements
// "has missed the point", and rule 6 says a suggestion that names no failure "has not been finished".
//
// **So the assertions here are about a substitution rather than a rewrite.** Rule 1 and rule 6 change. Rules 2 to 5 are
// shared byte-for-byte between the two contracts, because a lane that also changed its cap or its line rule would make a
// one-variable comparison into a rewrite of the prompt - and the comparisons below are the only thing that keeps the
// two contracts from drifting apart one rule at a time.
//
// **And the switch must be invisible when it is off.** Every published figure was measured on the shipped prompt, so the
// default has to leave the bytes where they were: that is the first and the last test in this file.

import { describe, expect, it } from 'vitest';

import {
  ARCHITECTURE_REVIEW_PROMPT,
  LANE_PROMPTS,
  MAINTAINABILITY_REVIEW_PROMPT,
  PERFORMANCE_REVIEW_PROMPT,
  SECURITY_REVIEW_PROMPT,
  TESTING_REVIEW_PROMPT,
} from '../llm/prompts.js';

import type { PromptContext } from '../llm/prompts.js';

function context(overrides: Partial<PromptContext> = {}): PromptContext {
  return {
    diffContent: '+  const all = items.length > 0 ? items.filter(keep) : [];',
    filePath: 'src/items.ts',
    changeType: 'modified',
    ...overrides,
  };
}

/** **Rule 1 of the defect contract**, quoted so a reworded rule fails here rather than in a paid run. */
const DEFECT_FIRST = '1. **A defect first.**';

/** **Rule 1 of the improvement contract.** */
const THE_QUESTION_IS = '1. **The question is the one this call was asked.**';

/** **Rule 6 of the defect contract**, the sentence a remark cannot satisfy. */
const NAME_THE_FAILURE = 'The description names the failure, not the fix.';

/** **Rule 6 of the improvement contract.** */
const NAME_THE_CHANGE = 'The description names the change, not a hypothetical failure.';

/** **Rules 2 to 5, which both contracts share** - the first line of rule 2 and the last of rule 5. */
const SHARED_FIRST = '2. **One finding per defect, not one per observation.**';
const SHARED_LAST = 'row of the measurement that filters by it.**';

describe('the shipped contract, which every published figure was measured on', () => {
  it('leaves the maintainability lane reading the defect contract when the switch is absent', () => {
    const prompt = MAINTAINABILITY_REVIEW_PROMPT(context());
    expect(prompt).toContain(DEFECT_FIRST);
    expect(prompt).toContain(NAME_THE_FAILURE);
    expect(prompt).not.toContain(THE_QUESTION_IS);
    expect(prompt).not.toContain(NAME_THE_CHANGE);
  });

  it('treats an explicit false as the shipped contract too, because a field with two offs is two defaults', () => {
    expect(MAINTAINABILITY_REVIEW_PROMPT(context({ improvementContract: false }))).toBe(
      MAINTAINABILITY_REVIEW_PROMPT(context()),
    );
  });

  it('is the prompt every lane reads, so the switch cannot be the only contract in the engine', () => {
    for (const [lane, build] of Object.entries(LANE_PROMPTS)) {
      expect(build(context()), `${lane} should read the shipped contract`).toContain(DEFECT_FIRST);
    }
  });
});

describe('the improvement contract', () => {
  const prompt = MAINTAINABILITY_REVIEW_PROMPT(context({ improvementContract: true }));

  it('asks the lane the question its own paragraph names, and stops it reporting a bug it was not asked for', () => {
    expect(prompt).toContain(THE_QUESTION_IS);
    expect(prompt).not.toContain(DEFECT_FIRST);
    expect(prompt).toContain('is a finding even when nothing breaks');
  });

  it('asks for the change instead of a failure, because a remark has no failure to name', () => {
    expect(prompt).toContain(NAME_THE_CHANGE);
    expect(prompt).not.toContain(NAME_THE_FAILURE);
    expect(prompt).toContain(
      'A remark that could be\n   pasted onto any file is not about this diff',
    );
  });

  it('keeps rules 2 to 5 byte-for-byte, so the comparison is one variable wide', () => {
    const shipped = MAINTAINABILITY_REVIEW_PROMPT(context());
    const shared = (text: string): string => {
      const from = text.indexOf(SHARED_FIRST);
      const to = text.indexOf(SHARED_LAST) + SHARED_LAST.length;
      return text.slice(from, to);
    };
    expect(shared(prompt)).toBe(shared(shipped));
    expect(shared(prompt)).toContain('At most 3 findings per file');
  });

  it('keeps the language checklist and the few-shot example, which are not the device', () => {
    const shipped = MAINTAINABILITY_REVIEW_PROMPT(context());
    expect(prompt).toContain('Magic number');
    expect(prompt).toContain('"category": "maintainability"');
    // The checklist renders from the same context in both arms, so its block must be identical rather than merely
    // present: a device that also changed the checklist would be two devices under one name.
    const checklist = (text: string): string => {
      const from = text.indexOf('Return a JSON object with this exact structure:');
      return text.slice(from, text.indexOf('How to choose and how many to return'));
    };
    expect(checklist(prompt)).toBe(checklist(shipped));
  });
});

describe('the four defect-shaped lanes, which the switch must not reach', () => {
  const lanes = {
    security: SECURITY_REVIEW_PROMPT,
    performance: PERFORMANCE_REVIEW_PROMPT,
    testing: TESTING_REVIEW_PROMPT,
    architecture: ARCHITECTURE_REVIEW_PROMPT,
  } as const;

  for (const [lane, build] of Object.entries(lanes)) {
    it(`leaves the ${lane} lane byte-identical`, () => {
      expect(build(context({ improvementContract: true }))).toBe(build(context()));
    });
  }
});

describe('the pull-request scope, which has its own contract', () => {
  it('is byte-identical with the switch on, because the device is a file-arm device', () => {
    const base = context({ scope: 'pull-request', paths: ['src/items.ts'] });
    expect(MAINTAINABILITY_REVIEW_PROMPT({ ...base, improvementContract: true })).toBe(
      MAINTAINABILITY_REVIEW_PROMPT(base),
    );
  });
});
