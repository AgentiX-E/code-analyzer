// @code-analyzer/scripts — what "the arm that ships" means, in one place
//
// **A benchmark arm is a reviewer, and after R-241 the reviewer that ships is a triple**: `secondConcern`,
// `foldSameSite` and `sameSiteConcerns`, all three owned by `packages/intelligence/config/review-defaults.json`. The
// harness had three separate ways of reaching them — one env var per knob, each with its own default — and while the
// file and the defaults agreed that was invisible. **They stopped agreeing at the promotion**, and the failure mode is
// the one this campaign keeps paying for: every arm was still measurable, and **no arm was the product**, so a promoter
// whose baseline is "the arm equal to the file" could not find one and answered `no-baseline`.
//
// So the resolution moves here, where it can be read and tested without a provider:
//
// - **`shipped`** is the file; it cannot be half-right (a differing cap is refused, not overridden);
// - **`off`** and **`on`** stay exactly what they were, because every figure in `EVAL-CONTRACT.md` was measured under
//   `off` and a switch nobody can reach is a switch nobody can compare against;
// - **`fold`** keeps the cap R-234 registered and refuses any other, which is the rule the harness already enforced one
//   line at a time.
//
// **The mode travels with the knobs**, because "the file said three" and "the dispatch said three" are the same reviewer
// today and different ones at the next promotion.

/** The four arms this harness can be asked for, in the order a reader should read them. */
export const MODES = Object.freeze(['off', 'on', 'fold', 'shipped']);

/** The cap R-234 registered the fold over, and the only cap a fold may run at (§124.3). */
export const FOLDED_SITE_CAP = 3;

const MINIMUM_CAP = 1;
const MAXIMUM_CAP = 8;

/**
 * A cap, or `null` when the caller did not name one.
 *
 * **`''` is "not named" and not zero.** A workflow input that is left empty arrives as an empty string, and
 * `Number('')` is `0` — which would be refused as out of range by a guard that was trying to be helpful, on a dispatch
 * that only meant to inherit.
 */
function parseCap(raw) {
  if (raw === undefined || raw === null) return null;
  const text = String(raw).trim();
  if (text === '') return null;
  const parsed = Number(text);
  if (!Number.isInteger(parsed) || parsed < MINIMUM_CAP || parsed > MAXIMUM_CAP)
    throw new Error(`AACR_SAME_SITE_CONCERNS must be an integer in 1..8, not "${text}"`);
  return parsed;
}

/**
 * The three knobs one arm runs with, plus the name of the arm that chose them.
 *
 * `shipped` is required: it is the file as the caller read it, and passing a copy of a constant here would be the second
 * copy of the number this module exists to remove.
 */
export function resolveSecondConcern({ mode, sameSiteConcerns, shipped }) {
  if (shipped === null || typeof shipped !== 'object')
    throw new Error('resolveSecondConcern needs the shipped configuration, read from the file');

  // **No mode means "the file's second concern"**, which is the harness's own default and what a direct invocation with
  // no environment gets. It is not the same as `shipped`: the fold is a dispatch's decision there, not an inheritance.
  const chosen =
    mode === undefined || mode === null || String(mode).trim() === ''
      ? shipped.secondConcern === true
        ? 'on'
        : 'off'
      : String(mode).trim().toLowerCase();
  if (!MODES.includes(chosen))
    throw new Error(
      `AACR_SECOND_CONCERN must be one of ${MODES.join(', ')}, not "${String(mode)}"`,
    );

  const named = parseCap(sameSiteConcerns);

  if (chosen === 'shipped') {
    const cap = Number(shipped.sameSiteConcerns);
    // **`1` is the input's placeholder and anything else is a disagreement**, for the reason the fold reads it the same
    // way: the workflow sends `same_site_concerns || '1'` on every dispatch, so a `shipped` arm that refused `1` would
    // refuse the only dispatch that can be made. An operator who wants a cap of one is asking for `off` or for `on` with
    // the cap named, not for the file's configuration — so the value is unambiguous rather than ambiguous.
    // A named cap that differs is a different reviewer, and the label would have to claim one of the two. Refused rather
    // than overridden: §128 is the name this document gives to a value that was recorded and never applied.
    if (named !== null && named !== MINIMUM_CAP && named !== cap)
      throw new Error(
        `AACR_SECOND_CONCERN=shipped carries a cap of ${String(cap)}; AACR_SAME_SITE_CONCERNS=${String(named)} asks for a different cap`,
      );
    return {
      mode: chosen,
      secondConcern: shipped.secondConcern === true,
      foldSameSite: shipped.foldSameSite === true,
      sameSiteConcerns: cap,
    };
  }

  if (chosen === 'fold') {
    // **`1` is the input's placeholder, anything else is a disagreement.** A fold over an unregistered cap is a
    // different device, and the artifact would describe a fold that provably did nothing if the cap were left at one.
    if (named !== null && named !== MINIMUM_CAP && named !== FOLDED_SITE_CAP)
      throw new Error(
        `AACR_SECOND_CONCERN=fold folds a cap of ${String(FOLDED_SITE_CAP)}; AACR_SAME_SITE_CONCERNS=${String(named)} asks for a different cap`,
      );
    return {
      mode: chosen,
      secondConcern: true,
      foldSameSite: true,
      sameSiteConcerns: FOLDED_SITE_CAP,
    };
  }

  return {
    mode: chosen,
    secondConcern: chosen === 'on',
    foldSameSite: false,
    // **The file's cap when none is named**, which is what this harness did before the mode existed: `off` is a
    // statement about the second concern and never about the cap, and moving its default would re-price the historical
    // arm without saying so.
    sameSiteConcerns: named ?? Number(shipped.sameSiteConcerns),
  };
}
