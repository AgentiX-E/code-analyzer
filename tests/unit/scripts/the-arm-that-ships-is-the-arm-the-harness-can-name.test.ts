// The arm that ships is an arm the harness can name, and the promoter can find
//
// **§260.5 recorded a wall and this file is the proof that it is gone.** R-241 promoted the fold, and from that moment
// the harness could dispatch four things — `off`, `on`, `fold`, `pair-fold` — and **none of them was the configuration
// compiled into the engine**. The promoter defines its baseline as *the arm whose knobs equal `review-defaults.json`*, so
// a pair dispatched after the promotion contained no baseline, the rule answered `no-baseline`, and the product could no
// longer be improved by a measurement. That is a strange kind of safety: nothing wrong ships, and nothing ships.
//
// Three facts have to hold at once for the wall to be gone, and each one is checked here against the artefact that
// actually exists rather than against a mock:
//
// 1. **the dispatch can ask for it** — the workflow offers `shipped` and the matrix turns it into one row;
// 2. **the harness resolves it to the file** — a mode named `shipped` reads the triple from `review-defaults.json`, and
//    the recording says which mode chose it;
// 3. **the promoter recognises it** — a real committed arm carries knobs equal to the file, which is what makes it a
//    baseline. The negative control is the assertion that matters: the answer is `no-challenger` (two arms, same
//    reviewer), **not `no-baseline`** (no arm equal to the product).

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { knobsOf, promote } from '../../../.github/scripts/aacr-promote.mjs';
import { readReviewDefaults } from '../../../.github/scripts/lib/review-defaults.mjs';
import { resolveSecondConcern } from '../../../.github/scripts/lib/second-concern.mjs';
import { planMatrix } from '../../../.github/scripts/aacr-plan-matrix.mjs';

const ROOT = process.cwd();
const WORKFLOW = readFileSync(join(ROOT, '.github/workflows/aacr-bench.yml'), 'utf-8');
const HARNESS = readFileSync(join(ROOT, '.github/scripts/aacr-bench.mjs'), 'utf-8');
const RULE = JSON.parse(
  readFileSync(join(ROOT, 'packages/intelligence/config/promotion-rule.json'), 'utf-8'),
);

/** The committed arm R-241 promoted: the same configuration the engine now compiles in. */
const CHAMPION = JSON.parse(
  readFileSync(join(ROOT, 'benchmarks/aacr-run-48485564269-fold.json'), 'utf-8'),
);

describe('the wall §260.5 recorded — a dispatch can name the product', () => {
  it('offers `shipped` as one of the input’s choices, because a mode no dispatch can ask for is a mode in a test', () => {
    const block = WORKFLOW.slice(
      WORKFLOW.indexOf('      second_concern:'),
      WORKFLOW.indexOf('      quote_grounding:'),
    );
    expect(block).toContain("options: ['off', 'on', 'pair', 'fold', 'pair-fold', 'shipped']");
  });

  it('turns `shipped` into exactly one row, and every other key is the baseline', () => {
    const rows = planMatrix({ second_concern: 'shipped' });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      second_concern: 'shipped',
      profile: 'advisory',
      lane_set: 'shipped',
    });
    // **One row and not a pair**: what `shipped` is compared against is a device, and a device's pair is written when
    // the device is registered. A second row here would differ in nothing and buy the same reviewer twice.
    expect(rows[0]?.['second_concern']).toBe('shipped');
  });

  it('resolves `shipped` to the file’s triple, not to a constant that can go stale', () => {
    const shipped = readReviewDefaults();
    const resolved = resolveSecondConcern({
      mode: 'shipped',
      // The workflow sends `same_site_concerns || '1'` on every dispatch, and 1 is the placeholder that means "unset".
      sameSiteConcerns: '1',
      shipped: shipped.knobs,
    });
    expect(resolved).toMatchObject({
      secondConcern: shipped.knobs.secondConcern,
      foldSameSite: shipped.knobs.foldSameSite,
      sameSiteConcerns: shipped.knobs.sameSiteConcerns,
    });
  });

  it('takes all three knobs from one resolution, so a run cannot be half-shipped', () => {
    // A harness that read the mode for the second concern and a constant for the fold would compile one reviewer and
    // record another — the §128 family, which is the defect this whole section is about.
    expect(HARNESS).toContain('SECOND_CONCERN_RESOLVED.secondConcern');
    expect(HARNESS).toContain('SECOND_CONCERN_RESOLVED.foldSameSite');
    expect(HARNESS).toContain('SECOND_CONCERN_RESOLVED.sameSiteConcerns');
    // And the old inline list is gone: a second spelling of the modes is a second place to forget one.
    expect(HARNESS).not.toContain("!['on', 'off', 'fold'].includes");
  });

  it('records which mode chose the knobs, because the value alone cannot say', () => {
    expect(HARNESS).toContain('secondConcernMode: SECOND_CONCERN_MODE');
  });
});

describe('the wall §260.5 recorded — the promoter finds the product', () => {
  it('recognises a committed arm as the baseline: its knobs are the file’s knobs', () => {
    const shipped = readReviewDefaults();
    // **R-267 promoted the defect-shape sweep**, and the committed R-241 champion predates it: its configuration has
    // no `defectShapes` key, which reads as `false` because the old engine had no sweep to run. An arm that carries the
    // shipped switch is therefore the baseline, and the champion stays readable as the historical control rather than
    // being rewritten.
    const read = knobsOf(CHAMPION);
    expect(read.missing).toEqual([]);
    expect(read.unproven).toEqual([]);
    expect(read.knobs).toEqual({ ...shipped.knobs, defectShapes: false });
    const current = {
      ...CHAMPION,
      configuration: { ...CHAMPION.configuration, defectShapes: shipped.knobs['defectShapes'] },
    };
    const currentRead = knobsOf(current);
    expect(currentRead.missing).toEqual([]);
    expect(currentRead.unproven).toEqual([]);
    expect(currentRead.knobs).toEqual(shipped.knobs);
  });

  it('answers `no-challenger` rather than `no-baseline` for two copies of the shipped arm, which is the difference the wall made', () => {
    const shipped = readReviewDefaults();
    const current = {
      ...CHAMPION,
      configuration: { ...CHAMPION.configuration, defectShapes: shipped.knobs['defectShapes'] },
    };
    const decision = promote({
      arms: [
        { label: 'shipped', artifact: current },
        { label: 'same reviewer again', artifact: current },
      ],
      defaults: shipped,
      rule: RULE,
    });
    expect(decision.reason).toBe('no-challenger');
    expect(decision.reason).not.toBe('no-baseline');
  });

  it('reads the pre-R-267 champion as a historical arm rather than as the product', () => {
    // The knob moved; the retired prompt must not silently become the baseline a challenger is measured against.
    const decision = promote({
      arms: [
        { label: 'pre-sweep', artifact: CHAMPION },
        { label: 'pre-sweep again', artifact: CHAMPION },
      ],
      defaults: readReviewDefaults(),
      rule: RULE,
    });
    expect(decision.reason).toBe('no-baseline');
  });

  it('still answers `no-baseline` when no arm equals the product, which is the refusal that must not be lost', () => {
    // The historical arm: a cap of one and no fold. It is reachable on purpose — §260.6 reproduces the earlier figures
    // with it — so the guard has to keep telling it apart from the product.
    const historical = JSON.parse(
      readFileSync(join(ROOT, 'benchmarks/aacr-run-47967866401-contract-shared.json'), 'utf-8'),
    );
    const decision = promote({
      arms: [
        { label: 'historical', artifact: historical },
        { label: 'historical again', artifact: historical },
      ],
      defaults: readReviewDefaults(),
      rule: RULE,
    });
    expect(decision.reason).toBe('no-baseline');
  });
});
