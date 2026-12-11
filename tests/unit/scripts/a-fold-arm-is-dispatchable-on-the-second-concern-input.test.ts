// @code-analyzer/scripts — the fold arm is dispatchable on the input that already exists, and it reaches the engine
//
// R-235 registers one device: when the cap keeps more than one concern at a site, post **one** comment naming all of
// them rather than one comment each. R-234 priced it from a replay - 313 comments for 188 goldens against 439 for 145 -
// and that price is an upper bound until a judge reads folded text. **A device nobody can dispatch is a device nobody
// can price**, so this file locks the three seams between the registration and the run: the planner buys the arm, the
// workflow accepts the value, and the harness hands it to the engine and records it in the artifact.
//
// **Why the value rides on `second_concern` rather than on an input of its own.** `workflow_dispatch` refuses a
// twenty-sixth input, and the two are one decision seen from both ends: the cap says how many concerns a site keeps,
// the fold says how many comments they cost. **A test that asserted a new input would be asserting a workflow GitHub
// will refuse to parse**, which is how §246 found the limit in the first place.
//
// **What this does not claim**: that the fold wins. That is the run's number, read from its artifact.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { BASE, planMatrix } from '../../../.github/scripts/aacr-plan-matrix.mjs';
import { INPUT_VARS } from '../../../.github/scripts/aacr-plan-matrix-cli.mjs';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const WORKFLOW = readFileSync(join(ROOT, '.github', 'workflows', 'aacr-bench.yml'), 'utf8');
const HARNESS = readFileSync(join(ROOT, '.github', 'scripts', 'aacr-bench.mjs'), 'utf8');
// **The one place the modes are spelled now** (§261): the harness asked the resolver, so the assertions that used to pin
// the harness's own `if` chain follow the decision rather than the file it used to live in.
const RESOLVER = readFileSync(
  join(ROOT, '.github', 'scripts', 'lib', 'second-concern.mjs'),
  'utf8',
);
const ENGINE = readFileSync(
  join(ROOT, 'packages', 'intelligence', 'src', 'review', 'llm', 'llm-review-engine.ts'),
  'utf8',
);

describe('the fold arm can be bought on the input that already exists', () => {
  it('is one row, and every key it does not vary is the baseline row', () => {
    const rows = planMatrix({ second_concern: 'fold' });
    expect(rows).toHaveLength(1);
    expect(rows[0]!['second_concern']).toBe('fold');
    // **The fold is not a pair here**, because its control is the cap it folds and that cap is a separate input: a
    // `pair` of off and fold would compare a cap-1 pool with a cap-3 pool and call the difference the fold.
    expect(rows[0]!['second_concern']).not.toBe(BASE['second_concern']);
    const keys = Object.keys(BASE).sort();
    expect(Object.keys(rows[0]!).sort()).toEqual(keys);
    const differing = keys.filter((key) => rows[0]![key] !== BASE[key]);
    expect(differing).toEqual(['second_concern']);
  });

  it('leaves the two arms that were there before it alone', () => {
    expect(planMatrix({ second_concern: 'on' })[0]!['second_concern']).toBe('on');
    expect(planMatrix({ second_concern: 'pair' })).toHaveLength(2);
    expect(planMatrix({})).toHaveLength(1);
  });

  it('is a declared choice of the existing input, so a dispatch can name it', () => {
    expect(INPUT_VARS).toContain('second_concern');
    const block = WORKFLOW.slice(WORKFLOW.indexOf('second_concern:'));
    // **The list as a dispatch sees it, `shipped` included** — the value §261 added, and the one a reader of this form
    // would not otherwise know exists.
    expect(block).toMatch(/options: \['off', 'on', 'pair', 'fold', 'pair-fold', 'shipped'\]/u);
    expect(block).toMatch(/AACR_SECOND_CONCERN:/u);
  });

  it('reaches the engine as its own option, and the artifact records it beside the cap', () => {
    // **Three names for one value and they have to agree**: the input, the harness constant, and the engine option. The
    // §58.1 failure was a number that travelled to the artifact and not to the arm, so both are asserted.
    expect(HARNESS).toMatch(/AACR_SECOND_CONCERN/u);
    expect(HARNESS).toMatch(/const FOLD_SAME_SITE = SECOND_CONCERN_RESOLVED\.foldSameSite;/u);
    // And the resolver is what decides it, so a mode added there cannot leave this constant behind.
    expect(RESOLVER).toMatch(/foldSameSite: true,/u);
    expect(RESOLVER).toMatch(/if \(chosen === 'fold'\)/u);
    expect(HARNESS.match(/foldSameSite: FOLD_SAME_SITE/gu) ?? []).toHaveLength(2);
    expect(ENGINE).toMatch(/foldSameSite\?: boolean/u);
    expect(ENGINE).toMatch(/this\.options\.foldSameSite/u);
    expect(ENGINE).toMatch(/foldSites\(survivors\)/u);
  });

  it('records how many concerns a comment carries, so the run can prove the fold fired', () => {
    expect(HARNESS).toMatch(/foldedConcerns/u);
    expect(ENGINE).toMatch(/folded: \{ sites: number; concerns: number; removed: number \}/u);
  });

  it('refuses a value it does not implement rather than reading it as off', () => {
    // **A typo that silently bought the baseline would be a figure labelled with an arm it did not run** - the reason
    // `sameSiteConcerns` is validated rather than coerced.
    expect(RESOLVER).toMatch(/AACR_SECOND_CONCERN must be one of \$\{MODES\.join/iu);
    // **And the harness keeps no list of its own**, which is the property worth asserting: a second spelling of the modes
    // is a second place to forget one, and the shipped mode was exactly the value nobody remembered to add.
    expect(HARNESS).not.toMatch(/\['on', 'off', 'fold'\]/u);
  });
});
