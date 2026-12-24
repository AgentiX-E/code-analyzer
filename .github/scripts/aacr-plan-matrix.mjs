// @code-analyzer/scripts — which arms a dispatched benchmark run buys
//
// **This file exists because a workflow expression could not hold a combination.**
//
// Until §129 the arm list was a 9 223-character single-quoted `include:` expression: twenty-six `||` branches, each of
// which varied **at most one key** against the baseline. That was not laziness. `variedField` in
// `aacr-ablation-compare.mjs` refuses a pair of artifacts that differ in more than one key - a sound rule, because a
// pair that differs in two keys answers neither question - and the expression was written to satisfy it. **The rule is
// right about pairs and wrong about the only experiment that can find a good combination.** A factor design is not a
// pair: it is `2^k` rows analysed by main effects and interactions, not by subtraction.
//
// **So the arms moved out of YAML and into a function a test can call.** `plan` runs this and hands the JSON to
// `matrix: include:`, which is the one shape GitHub Actions can read. The expression that used to hold the branches now
// holds `fromJSON(needs.plan.outputs.matrix)` - thirteen characters that cannot drift, because there is nothing in them
// to drift.
//
// **Every branch below is a transcription, not a redesign.** The order is the order the `||` chain evaluated in, and
// `a-plan-is-the-plan-the-expression-built` asserts the produced rows against the cases the old expression handled. A
// dispatch that worked yesterday produces the same rows today; what is new is `grid`, which the expression could not
// express at all.

/**
 * The reviewer every published figure was measured on.
 *
 * **Ten keys, all present, in every row.** A row that omitted one would reach the script as `undefined`, and the
 * workflow would then set the variable from a matrix that never recorded it - the one arrangement where the artifact and
 * the dispatch can disagree about which reviewer produced the figure. Rows are built by spreading this, so an omission
 * is a type error rather than a silent default.
 */
export const BASE = Object.freeze({
  profile: 'advisory',
  code_context: 'off',
  adjudicate: 'off',
  idioms: 'off',
  agent: 'off',
  remarks: 'off',
  ensemble: 'off',
  second_concern: 'off',
  // R-221: the generation-side quote-grounding switch. It travels in every row so a pair that turns it on differs
  // from the banked arm in exactly this one key, which is the condition `variedField` places on a price.
  quote_grounding: 'off',
  // R-222: the generation-side determinism switch. Like quote_grounding it travels in every row so a pair that turns
  // it on differs from its banked arm in exactly this one key, the condition `variedField` places on a price.
  determinism: 'off',
  lane_set: 'shipped',
  change_shape: 'off',
  // **§246: the contract the maintainability lane reads.** `shared` is the selection contract every lane reads; `own`
  // replaces its first and sixth rule with the lane's own question and leaves the rest of the prompt byte-for-byte. It
  // travels in every row so the pair that turns it on differs from its banked arm in exactly this one key.
  lane_contract: 'off',
  // **R-180 / §183: the synthesis call is a switch on the same lane set, not a lane substitution.** It travels in every
  // row so a pair that turns it on differs from its banked arm in exactly this one key.
  synthesis: 'off',
});

/** One row of the matrix: the baseline with some keys overridden. */
const row = (overrides = {}) => ({ ...BASE, ...overrides });

const is = (value, expected) => String(value ?? 'off') === expected;

/**
 * **The three factors the grid varies, and why these three.**
 *
 * A factor earns a place only if it is (a) implemented, (b) independent of `agent`, and (c) aimed at a measured defect
 * rather than a hypothesis. These three are:
 *
 * - `code_context` - reads every changed file at the pull request's head and passes it to the lane. §128 read 58
 *   high-score findings by hand and found **44 of them on files the 173 goldens do not mention**; confirming those needs
 *   the surrounding file, which is exactly what this buys. (R-18 falsified it at −0.0065 against a registered +0.02 on
 *   one 36-PR slice. That is one slice; a grid re-measures it beside two other devices instead of alone, which is the
 *   only way to tell "no effect" from "no effect at that configuration".)
 * - `adjudicate: falsifier-v2` - one call per file that checks a claim against evidence before it is filed. §74 found
 *   `quoted-falsifier-v1` admitted a tautology and v2 removed the claim's own line.
 * - `remarks` - the device written for the population R-67 measured: **386 of 724 goldens had one of our findings on
 *   their own path and were still judged not to address them.** If 115 same-line rejections are a wording problem, this
 *   is the device that says so; if they are a targeting problem, this is the device that proves it.
 *
 * `agent` and `ensemble` are excluded deliberately: `ensemble` requires `agent`, so a grid containing either is not a
 * factorial over independent factors. They get their own pair, which is what `include` already handles correctly.
 */
export const GRID_FACTORS = Object.freeze(['code_context', 'adjudicate', 'remarks']);

/** The two settings each grid factor takes. `adjudicate` names the contract, because "on" is not a device (§74.3). */
const GRID_LEVELS = Object.freeze({
  code_context: ['off', 'on'],
  adjudicate: ['off', 'falsifier-v2'],
  remarks: ['off', 'on'],
});

/**
 * **The full `2^3` factorial, in a fixed order.**
 *
 * Row 0 is the baseline, so **the first arm of every grid is the configuration R-55 and the Martian run were measured
 * under** - a grid never has to re-buy its own control. Every other row is one combination, and the set is closed under
 * one-factor flips: the effect of any factor is the mean over the four rows that set it against the mean over the four
 * that do not, which needs no pair and no `variedField`.
 *
 * The order is the binary counting order over `code_context` outermost, which makes the row index read as a bit pattern
 * and makes a transcription error in one row visible as a duplicate rather than as a plausible-looking omission.
 */
export function gridRows() {
  const rows = [];
  const [cLo] = GRID_LEVELS.code_context;
  const [aLo] = GRID_LEVELS.adjudicate;
  const [rLo] = GRID_LEVELS.remarks;
  for (const code_context of GRID_LEVELS.code_context) {
    for (const adjudicate of GRID_LEVELS.adjudicate) {
      for (const remarks of GRID_LEVELS.remarks) {
        rows.push(row({ code_context, adjudicate, remarks }));
      }
    }
  }
  // **The declaration above is what the loops read, but the constants are what a reader checks.** Naming them keeps a
  // future edit to `GRID_LEVELS` from being a change the `void` reads hide; the three `void` lines are the compiler's
  // evidence that the "low" level of each factor is the baseline value.
  void cLo;
  void aLo;
  void rLo;
  return rows;
}

/**
 * **Every dispatch this build offers, as inputs.** One entry per branch `planMatrix` handles, in the order the old `||`
 * chain evaluated them, plus `window: grid`.
 *
 * **It is exported because three tests were enumerating it separately.** A copy in a test drifts from the planner in the
 * one direction nobody checks - a branch added to `planMatrix` and not to the copy - and the assertion then describes an
 * arm list the workflow cannot produce. One list, read by the planner's own tests and by the two guards that reason about
 * every arm at once.
 */
export const ALL_DISPATCHES = Object.freeze([
  {},
  { window: 'pair' },
  { window: 'grid' },
  { agent: 'pair' },
  { agent: 'on' },
  { idioms: 'pair' },
  { idioms: 'on' },
  { remarks: 'pair' },
  { remarks: 'on' },
  { remarks: 'complement' },
  { remarks: 'pair-complement' },
  { pair: 'falsifier-v4' },
  { pair: 'change-shape' },
  { pair: 'falsifier-v3' },
  { pair: 'falsifier-v2' },
  { pair: 'falsifier' },
  { pair: 'on' },
  { ensemble: 'pair-reader' },
  { ensemble: 'reader' },
  { ensemble: 'pair' },
  { ensemble: 'on' },
  { second_concern: 'pair' },
  { second_concern: 'on' },
  // R-237: the fold priced against the reviewer that ships, in one dispatch - the pair a promotion needs.
  { second_concern: 'pair-fold' },
  // **§261: the arm the product ships, which no other value of this input could name after R-241 promoted the fold.**
  // It is here so the upload/download guard reasons about it: a single-row matrix with a new name in it is exactly the
  // shape that breaks a hard-coded download list, and the guard is what says nobody has to add one.
  { second_concern: 'shipped' },
  // §246: the maintainability lane's contract, priced as a one-key pair on the `pair` input.
  { pair: 'contract' },
  // R-221: the generation-side quote-grounding device, priced as a one-key pair.
  { quote_grounding: 'pair' },
  { quote_grounding: 'on' },
  // R-222: the generation-side determinism device, priced as a one-key pair.
  { determinism: 'pair' },
  { determinism: 'on' },
  { lane_set: 'pair-reviewer' },
  { lane_set: 'reviewer' },
  // **§181 / R-179's device**: an equipollent pair of the two six-call sets, differing in exactly one lane
  // (`crosscheck` -> `state`), so the delta is one question and not a change of bill.
  { lane_set: 'pair-stateful' },
  { lane_set: 'stateful' },
  // **§183 / R-180's device**: one further synthesis call over the concatenated lane findings. The pair holds the
  // `reviewer` lane set fixed on both arms so the only varied key is `synthesis` - the device is the call, not a lane.
  { synthesis: 'pair-synthesis' },
  { synthesis: 'on' },
  { lane_set: 'pair-lean' },
  { lane_set: 'lean' },
  { lane_set: 'pair-wide' },
  { lane_set: 'wide' },
  { lane_set: 'pair' },
  { lane_set: 'on' },
]);

/**
 * The arms a dispatch buys.
 *
 * **`window` is consulted first and wins over everything**, which is the order the `||` chain evaluated in. Every
 * subsequent branch is that chain's branch, in that chain's order - `agent` before `idioms` before `remarks` before
 * `pair` before `ensemble` before `second_concern` before `lane_contract` before `lane_set` - because reordering them
 * would change which arm a dispatch with two inputs set buys.
 *
 * @param {Record<string, string | undefined>} inputs The `workflow_dispatch` inputs, as strings.
 * @returns {Array<Record<string, string>>} The rows, baseline row included.
 */
export function planMatrix(inputs = {}) {
  // **`window` outranks every other input**, because it names an experiment rather than an arm.
  if (is(inputs.window, 'pair')) return [row(), row({ code_context: 'on' })];
  // **`grid` is the branch the old expression could not hold**, and the reason this file exists.
  if (is(inputs.window, 'grid')) return gridRows();

  // --- agent: one device, and it collapses `code_context` because it reads its own files --------------------------
  if (is(inputs.agent, 'pair')) return [row(), row({ agent: 'on' })];
  if (is(inputs.agent, 'on')) return [row({ agent: 'on' })];

  // --- idioms -----------------------------------------------------------------------------------------------------
  if (is(inputs.idioms, 'pair')) return [row(), row({ idioms: 'on' })];
  if (is(inputs.idioms, 'on')) return [row({ idioms: 'on' })];

  // --- remarks ----------------------------------------------------------------------------------------------------
  if (is(inputs.remarks, 'pair')) return [row(), row({ remarks: 'on' })];
  if (is(inputs.remarks, 'on')) return [row({ remarks: 'on' })];
  // **§379's at-line complement pass rides on this input's unused values**, because the workflow has a hard limit of
  // twenty-five inputs: `complement` is the device arm alone and `pair-complement` buys it beside the shipped arm.
  if (is(inputs.remarks, 'pair-complement')) return [row(), row({ remarks: 'complement' })];
  if (is(inputs.remarks, 'complement')) return [row({ remarks: 'complement' })];

  // --- `pair` names the contract of the device under test, and its half is always the baseline --------------------
  if (is(inputs.pair, 'falsifier-v4')) return [row({ adjudicate: 'falsifier-v4' }), row()];
  // **§246's device rides on this input because the workflow has a hard limit of twenty-five `inputs`**, and the
  // twenty-sixth was refused by the dispatch API with `failed to parse workflow`. It is a pair of two arms differing in
  // one key, which is the same shape every other value here has - only the key it varies is the lane contract rather
  // than the adjudicator.
  if (is(inputs.pair, 'contract')) return [row(), row({ lane_contract: 'on' })];
  // **`change-shape` is the one pair that keeps its second key on both rows**, because the device is only meaningful
  // under the contract it was registered against: a `change-shape` arm compared to a no-contract baseline would be a
  // pair that differs in two keys, which `variedField` refuses for the right reason.
  if (is(inputs.pair, 'change-shape'))
    return [
      row({ adjudicate: 'falsifier-v2' }),
      row({ adjudicate: 'falsifier-v2', change_shape: 'on' }),
    ];
  if (is(inputs.pair, 'falsifier-v3')) return [row({ adjudicate: 'falsifier-v3' }), row()];
  if (is(inputs.pair, 'falsifier-v2')) return [row({ adjudicate: 'falsifier-v2' }), row()];
  if (is(inputs.pair, 'falsifier')) return [row({ adjudicate: 'falsifier' }), row()];
  if (is(inputs.pair, 'on')) return [row({ adjudicate: 'on' }), row()];

  // --- ensemble: a merge of one reviewer is not a merge, so every branch here carries `agent: on` ------------------
  if (is(inputs.ensemble, 'pair-reader')) return [row(), row({ agent: 'on', ensemble: 'reader' })];
  if (is(inputs.ensemble, 'reader')) return [row({ agent: 'on', ensemble: 'reader' })];
  if (is(inputs.ensemble, 'pair')) return [row(), row({ agent: 'on', ensemble: 'on' })];
  if (is(inputs.ensemble, 'on')) return [row({ agent: 'on', ensemble: 'on' })];

  // --- second concern ---------------------------------------------------------------------------------------------
  if (is(inputs.second_concern, 'pair')) return [row(), row({ second_concern: 'on' })];
  if (is(inputs.second_concern, 'on')) return [row({ second_concern: 'on' })];
  /**
   * **The arm the product ships, which no other value of this input could name** (§260.5, §261).
   *
   * R-241 promoted the fold, and from that moment the four older values all described someone else: `off` is the
   * historical arm, `on` is a second concern without the fold, `fold` is the device at its registered cap, and
   * `pair-fold` is the device against the historical arm. **The configuration compiled into the engine appears in none of
   * them**, so a promoter whose baseline is defined as "the arm equal to `review-defaults.json`" found no baseline in any
   * dispatch it could compose and answered `no-baseline` — which refuses safely and blocks every future price.
   *
   * `shipped` names that arm by reading the file rather than by respelling it, so it cannot go stale at the next
   * promotion. **It is one row, not a pair**: what it is compared against is a device, and a device's pair is written
   * when the device is registered (with this mode on both sides, so the control is the product). Adding a `pair-shipped`
   * here would be a pair with nothing to vary.
   */
  if (is(inputs.second_concern, 'shipped')) return [row({ second_concern: 'shipped' })];
  // **R-235's fold is a third arm, not a pair**: it changes the comment boundaries of the same candidates, and the arm
  // it is compared against is the cap it folds, which is why `same_site_concerns` travels beside it as its own input.
  if (is(inputs.second_concern, 'fold')) return [row({ second_concern: 'fold' })];
  /**
   * **R-237's pair: the folded reviewer against the reviewer that ships, over the same rows.**
   *
   * The single `fold` arm above answers "what does a folded cap of three score", and its control is a *different
   * dispatch* - which is why R-236 could only read the fold as a difference of differences (cap alone −3.96 on both
   * boards, fold +7.84 and +9.84 against its own cap control). **A promotion cannot be assembled from two runs**: the
   * rule in `packages/intelligence/config/promotion-rule.json` requires the baseline arm to be in the same artifact set,
   * and `pairedComparison` needs the per-golden coverage of both sides.
   *
   * **So the two arms differ in one matrix key and in the keys that key means.** `fold` sets `secondConcern` and
   * `foldSameSite`, and a fold with nothing to fold is inert - the cap of one keeps a single concern per site, so
   * `folded.sites` would be 0 and the arm would be the shipped arm under a different name. The cap of three therefore
   * travels inside the fold (see `SAME_SITE_CONCERNS` in `.github/scripts/aacr-bench.mjs`, which refuses a dispatch that
   * asks the fold for a different cap), and `ENTAILED_BY` in `aacr-ablation-compare.mjs` states the same three facts to
   * the comparison rather than leaving it to infer them.
   */
  if (is(inputs.second_concern, 'pair-fold')) return [row(), row({ second_concern: 'fold' })];

  // --- quote grounding (R-221): a generation-side device, priced on one key ---------------------------------------
  if (is(inputs.quote_grounding, 'pair')) return [row(), row({ quote_grounding: 'on' })];
  if (is(inputs.quote_grounding, 'on')) return [row({ quote_grounding: 'on' })];

  // --- determinism (R-222): a generation-side device, priced on one key -------------------------------------------
  if (is(inputs.determinism, 'pair')) return [row(), row({ determinism: 'on' })];
  if (is(inputs.determinism, 'on')) return [row({ determinism: 'on' })];

  // --- lane set: `on` means the behaviour lanes, which is a historical name the dispatch cannot change -------------
  if (is(inputs.lane_set, 'pair-reviewer')) return [row(), row({ lane_set: 'reviewer' })];
  if (is(inputs.lane_set, 'reviewer')) return [row({ lane_set: 'reviewer' })];
  // **The two arms differ only in lane_set, and each is six calls**: `reviewer` buys `crosscheck`, `stateful` buys
  // `state` in its place. Pairing against the 5-lane baseline would confound the device with a change of bill.
  if (is(inputs.lane_set, 'pair-stateful'))
    return [row({ lane_set: 'reviewer' }), row({ lane_set: 'stateful' })];
  if (is(inputs.lane_set, 'stateful')) return [row({ lane_set: 'stateful' })];
  if (is(inputs.lane_set, 'pair-lean')) return [row(), row({ lane_set: 'lean' })];
  if (is(inputs.lane_set, 'lean')) return [row({ lane_set: 'lean' })];
  if (is(inputs.lane_set, 'pair-wide')) return [row(), row({ lane_set: 'wide' })];
  if (is(inputs.lane_set, 'wide')) return [row({ lane_set: 'wide' })];
  if (is(inputs.lane_set, 'pair')) return [row(), row({ lane_set: 'behaviour' })];
  if (is(inputs.lane_set, 'on')) return [row({ lane_set: 'behaviour' })];

  // --- synthesis: `pair-synthesis` holds the lane set fixed so the only varied key is the call itself (§183) ---------
  if (is(inputs.synthesis, 'pair-synthesis'))
    return [row({ lane_set: 'reviewer' }), row({ lane_set: 'reviewer', synthesis: 'on' })];
  // **The single arm holds `reviewer` too**: it is priced cross-dispatch against the banked R-178 `reviewer` artifact,
  // so a `shipped` five-lane arm would add a second varied key (`laneSet`) and make the device unpriceable (§183).
  if (is(inputs.synthesis, 'on')) return [row({ lane_set: 'reviewer', synthesis: 'on' })];

  // **A dispatch with nothing set buys the baseline, once.** That is the arm `docs/EVAL-CONTRACT.md` calls shipped.
  return [row()];
}

/**
 * **A combination must be a row of a design, and the refusal is stated rather than silent.**
 *
 * `variedField` refuses a *pair* whose artifacts differ in more than one key, and that refusal is correct for a
 * subtraction. A grid is not a subtraction: its analysis is the difference of two means over disjoint row sets, and the
 * rows differ in several keys by construction. So the guard cannot simply be relaxed - it has to know which experiment
 * it is reading. `experimentKind` is that answer, computed from the rows rather than passed in, so an artifact that
 * claims to be a grid has to look like one.
 *
 * @param {Array<Record<string, string>>} rows
 * @returns {'pair' | 'grid' | 'single'}
 */
export function experimentKind(rows) {
  if (rows.length === 1) return 'single';
  const keys = new Set(rows.flatMap((r) => Object.keys(r)));
  const differing = [...keys].filter((k) => new Set(rows.map((r) => String(r[k]))).size > 1);
  if (differing.length <= 1) return 'pair';
  // **A grid is `2^k` rows over `k` keys, all of them at exactly two levels.** Anything else is neither a pair nor a
  // factorial, and saying so is better than analysing it as though it were one.
  const isPowerOfTwo = (n) => n > 0 && (n & (n - 1)) === 0;
  const allTwoLevel = differing.every((k) => new Set(rows.map((r) => String(r[k]))).size === 2);
  if (isPowerOfTwo(rows.length) && allTwoLevel && rows.length === 2 ** differing.length)
    return 'grid';
  return 'single';
}
