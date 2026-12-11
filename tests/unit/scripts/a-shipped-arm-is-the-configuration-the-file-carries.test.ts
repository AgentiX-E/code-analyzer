// A `shipped` arm is the configuration the file carries, not a second spelling of it
//
// **The wall §260.5 recorded, in one sentence**: after R-241 promoted the fold, no dispatch produced the arm the product
// ships. `AACR_SECOND_CONCERN=off` resolves to `secondConcern: false`, `AACR_SAME_SITE_CONCERNS` defaults to `1` in the
// input, and the fold exists only as the third mode of a switch whose other two modes are both not-it. **A promoter whose
// baseline is defined as "the arm whose knobs equal `review-defaults.json`" therefore finds no baseline at all**, answers
// `no-baseline`, and leaves every future device unpriced: the product can be measured, but nothing can be measured *on
// top of it*.
//
// **The repair is a mode rather than an edit.** `shipped` reads the triple from the file the engine reads: the second
// concern, the fold, and the cap. Two properties make it a mode and not a fourth number:
//
// - **it cannot be half-right.** A dispatch that says `shipped` and names a different cap is refused rather than
//   overridden, because the two statements mean different reviewers and the artifact would have to claim one of them.
// - **it says how it got its knobs.** The resolution carries the mode, so an artifact can distinguish *"the file said
//   three"* from *"the dispatch said three"* — the difference between an arm that tracks a promotion and one that will
//   silently stop tracking it.
//
// **And the historical arms stay reachable**, because the falsification in §260.6 needs them: `off` is still the arm
// every earlier figure was measured under, and it does not fold.

import { describe, expect, it } from 'vitest';

import { MODES, resolveSecondConcern } from '../../../.github/scripts/lib/second-concern.mjs';

/** What the file carries after R-241, as the resolver sees it. */
const SHIPPED = { secondConcern: true, foldSameSite: true, sameSiteConcerns: 3 };

describe('resolveSecondConcern — the arm the product ships', () => {
  it('resolves `shipped` to the triple in the file, with nothing named', () => {
    const resolved = resolveSecondConcern({ mode: 'shipped', shipped: SHIPPED });
    expect(resolved).toEqual({
      mode: 'shipped',
      secondConcern: true,
      foldSameSite: true,
      sameSiteConcerns: 3,
    });
  });

  it('follows the file rather than a constant, so the mode tracks a promotion', () => {
    const beforePromotion = { secondConcern: false, foldSameSite: false, sameSiteConcerns: 1 };
    expect(resolveSecondConcern({ mode: 'shipped', shipped: beforePromotion })).toMatchObject({
      secondConcern: false,
      foldSameSite: false,
      sameSiteConcerns: 1,
    });
  });

  it('accepts the file’s own cap when the dispatch spells it out, because that is not a disagreement', () => {
    const resolved = resolveSecondConcern({
      mode: 'shipped',
      sameSiteConcerns: '3',
      shipped: SHIPPED,
    });
    expect(resolved.sameSiteConcerns).toBe(3);
  });

  it('reads 1 as the input’s placeholder under `shipped`, because every dispatch sends it', () => {
    // The workflow passes `same_site_concerns || '1'`, so a `shipped` arm that refused 1 would refuse the only dispatch
    // that can be made. Someone who wants a cap of one is asking for `off`, or for `on` with the cap named.
    expect(
      resolveSecondConcern({ mode: 'shipped', sameSiteConcerns: '1', shipped: SHIPPED }),
    ).toMatchObject({
      sameSiteConcerns: 3,
    });
  });

  it('refuses a cap the file does not carry rather than overriding it', () => {
    // **Overriding would be the §128 defect with a friendlier name**: the run would be labelled `shipped` and measure
    // something else, and the label is what a reader believes.
    expect(() =>
      resolveSecondConcern({ mode: 'shipped', sameSiteConcerns: '6', shipped: SHIPPED }),
    ).toThrow(/shipped.*carries a cap of 3.*6/u);
  });

  it('carries the mode into the resolution, so an artifact can say how its knobs were chosen', () => {
    expect(resolveSecondConcern({ mode: 'shipped', shipped: SHIPPED }).mode).toBe('shipped');
    expect(resolveSecondConcern({ mode: 'off', shipped: SHIPPED }).mode).toBe('off');
  });
});

describe('resolveSecondConcern — the arms that have to stay reachable', () => {
  it('keeps `off` as the arm every earlier figure was measured under: no second concern, no fold', () => {
    const resolved = resolveSecondConcern({ mode: 'off', sameSiteConcerns: '1', shipped: SHIPPED });
    expect(resolved).toMatchObject({
      secondConcern: false,
      foldSameSite: false,
      sameSiteConcerns: 1,
    });
  });

  it('keeps `fold` folding the cap R-234 registered, and reads 1 as the input’s placeholder', () => {
    expect(
      resolveSecondConcern({ mode: 'fold', sameSiteConcerns: '1', shipped: SHIPPED }),
    ).toMatchObject({
      secondConcern: true,
      foldSameSite: true,
      sameSiteConcerns: 3,
    });
  });

  it('refuses a fold over a cap nobody registered', () => {
    expect(() =>
      resolveSecondConcern({ mode: 'fold', sameSiteConcerns: '4', shipped: SHIPPED }),
    ).toThrow(/folds a cap of 3/u);
  });

  it('keeps `on` a second concern without the fold, at the cap the file carries when none is named', () => {
    expect(resolveSecondConcern({ mode: 'on', shipped: SHIPPED })).toMatchObject({
      secondConcern: true,
      foldSameSite: false,
      sameSiteConcerns: 3,
    });
  });

  it('falls back to the file when no mode is given, which is what a direct invocation gets', () => {
    expect(resolveSecondConcern({ shipped: SHIPPED })).toMatchObject({
      mode: 'on',
      secondConcern: true,
      foldSameSite: false,
    });
  });
});

describe('resolveSecondConcern — refusals instead of coercions', () => {
  it('names every mode it accepts when it refuses one', () => {
    expect(() => resolveSecondConcern({ mode: 'folded', shipped: SHIPPED })).toThrow(
      /must be one of off, on, fold, shipped/u,
    );
    expect(MODES).toEqual(['off', 'on', 'fold', 'shipped']);
  });

  it('refuses a cap outside 1..8, and a non-integer, rather than clamping either', () => {
    expect(() =>
      resolveSecondConcern({ mode: 'on', sameSiteConcerns: '9', shipped: SHIPPED }),
    ).toThrow(/integer in 1\.\.8/u);
    expect(() =>
      resolveSecondConcern({ mode: 'on', sameSiteConcerns: '0', shipped: SHIPPED }),
    ).toThrow(/integer in 1\.\.8/u);
    expect(() =>
      resolveSecondConcern({ mode: 'on', sameSiteConcerns: '2.5', shipped: SHIPPED }),
    ).toThrow(/integer in 1\.\.8/u);
    expect(() =>
      resolveSecondConcern({ mode: 'on', sameSiteConcerns: 'three', shipped: SHIPPED }),
    ).toThrow(/integer in 1\.\.8/u);
  });

  it('ignores the case of the mode, because a dispatch input is typed by a human', () => {
    expect(resolveSecondConcern({ mode: 'SHIPPED', shipped: SHIPPED }).mode).toBe('shipped');
  });
});
