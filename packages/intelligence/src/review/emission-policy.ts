// @code-analyzer/intelligence — the operating point the product ships, as one function over findings a run already has
//
// **The finding this file answers.** `docs/EVAL-CONTRACT.md` §54 prices twenty-three cuts of one run's own verdicts. The
// point this repository had been publishing - the actionability gate and the category floor - scores F1 0.1823; a
// different cut of the same findings scores 0.2121, on the same 100 pull requests, the same goldens and the same judge,
// while emitting 148 fewer comments and raising precision from 0.1735 to 0.2236. **The published point was 0.0298 below
// the best point the artifact could already price, and nothing was spending money to find that out - the cut is
// arithmetic over verdicts the run paid for once.**
//
// **So the cut stops being a report and becomes the product.** A figure measured at a point no command applies is a
// description of a harness. This module is the point: the command that posts comments applies it, the harness that
// measures applies it, and §54's table is where the numbers for it come from.
//
// **Why not a scorer.** The four steps here are the whole space the campaign registered - drop a category, keep a
// category, drop a class of path, keep at most *k* per pull request - and every one of them is priced in a table.
// **A rule language with more expressive power than the campaign has hypotheses is a rule language that can fit the
// corpus.** The path-class step was added in §106, and it was added as a step with a classifier that has six named
// outputs rather than as a predicate seam, for the same reason: a predicate can be tuned per corpus and a class cannot.

/** One step of a cut. The order the steps are applied in is part of the cut, not a detail of its implementation. */
export type EmissionStep =
  | { readonly kind: 'drop'; readonly categories: readonly string[] }
  | { readonly kind: 'keep-category'; readonly categories: readonly string[] }
  | { readonly kind: 'drop-path-class'; readonly classes: readonly string[] }
  | {
      readonly kind: 'require-grounded';
      /**
       * **The categories the requirement does not apply to**, because their subject is not a line.
       *
       * A design remark is about the shape of a change and not about one of its lines, so *does this range cover an added
       * line* is a question that remark cannot fail. §271 lists the categories a reviewer's own taxonomy treats that way
       * and prices the scoped step against the unscoped one; the default is still the unscoped step, because a step that
       * exempts a lane by default is a step that quietly returns to §270's refusal.
       */
      readonly except?: readonly string[];
      /**
       * **The producers the requirement does not apply to**, named in the pipeline's taxonomy rather than the report's.
       *
       * Two lists and not one, because the campaign has two taxonomies and they label the same comment differently: a
       * report says what a finding *is* (`category`) and the pipeline says who *filed* it (`lane`). §271 wrote its
       * exemption in categories and then found that 15 of the 22 comments it still removed were `architecture`-lane
       * findings filed as `bug` - **a list of names cannot settle a disagreement about which list it is**, so each list
       * has its own field and neither is read against the other's key.
       *
       * **Both may be given**, and the step then keeps a comment either list names: a reader who wants design remarks
       * kept *and* wants everything the design lane wrote kept is describing one population under two labels, and a
       * language that made them choose would be a language that picks a taxonomy on their behalf.
       */
      readonly exceptLanes?: readonly string[];
    }
  | {
      readonly kind: 'require-agreement';
      /**
       * **How many independent findings must have reached the same defect** - the engine's same-site merge records
       * how many findings it absorbed as `agreement`, and an absent number was reached by one producer.
       *
       * An integer of at least two: a threshold of one asks nothing, and a non-integer or below-one value is a typo
       * this module refuses rather than applies.
       */
      readonly min: number;
    }
  | { readonly kind: 'budget'; readonly k: number };

/**
 * **The classes a changed path can fall into, decided by its name alone.**
 *
 * §106 measured what this classifier is for: on run `44693503049` the five lanes filed **72 findings on paths this
 * function calls `test`**, and **not one of them stands on a path a golden is written about** - the three findings in
 * that class a human accepted describe goldens from other files. The class is therefore not a guess about a comment's
 * quality; it is a fact about where a reviewer's own attention goes, and it is available before any model is called.
 *
 * **Six classes and not a boolean**, because the corpus has four populations with different prices and a `testFile:
 * true` flag would be a flag nobody can price. `fixture` is separate from `test` because `testdata/baselines/...` is
 * golden output committed as text, `vendored` because a third party's code is not ours to review, `docs` because a
 * markdown finding is a real finding (precision 0.38 on the run above) and must not be confused with either.
 */
export const REVIEW_PATH_CLASSES = [
  'test',
  'fixture',
  'vendored',
  'docs',
  'source',
  'other',
] as const;

/** What `reviewPathClass` answers. */
export type ReviewPathClass = (typeof REVIEW_PATH_CLASSES)[number];

/** Directories whose every file is a test, a golden output, a third party's, or documentation. */
const PATH_CLASS_RULES: readonly { readonly pathClass: ReviewPathClass; readonly test: RegExp }[] =
  [
    // **First, because a golden output under `testdata/` would otherwise be read as a test** by the directory rule below,
    // and the two classes carry different prices.
    { pathClass: 'fixture', test: /(^|\/)(testdata|__snapshots__|baselines|goldens?)(\/|$)/u },
    {
      pathClass: 'test',
      test: /(^|\/)(test|tests|testing|spec|specs|__tests__|e2e)(\/|$)|(^|\/)[^/]*[._-](test|spec)\.[a-z]+$/u,
    },
    {
      pathClass: 'vendored',
      test: /(^|\/)(3rdparty|third[_-]party|vendor|vendored|external|extern|node_modules)(\/|$)/u,
    },
    {
      pathClass: 'docs',
      test: /(^|\/)(docs?|documentation)(\/|$)|\.(md|mdx|rst|adoc|txt)$/u,
    },
    {
      pathClass: 'source',
      // **ArkTS `.ets` is here because it is a priority language the product already indexes.** R-182 wired `.ets`
      // into the shared language union, the extension map, the provider loader and the LLM language rules; a reader
      // that left it out of this list would price every ArkUI finding as `other` - a different `drop-path-class`
      // bucket and a wrong `droppedByPathClass` report - while claiming the language was first-class. The four lines
      // below this one are not the extension list: an ArkTS `README.md` is still `docs`, and a test under an `ets/`
      // directory is still `test`, because this regex reads the extension and those rules read the path first.
      test: /\.(c|cc|cpp|cxx|h|hh|hpp|hxx|m|mm|py|pyi|js|jsx|mjs|cjs|ts|tsx|java|kt|kts|groovy|scala|swift|go|rs|rb|php|cs|dart|lua|pl|r|jl|ex|exs|hs|ml|clj|ets)$/u,
    },
  ];

/**
 * **Which class a changed path belongs to, from the path and nothing else.**
 *
 * An absent path is `other` rather than an error: the `review pr` command knows its files, a caller assembling findings
 * by hand may not, and **a step that threw on a missing path would refuse to emit a report over a shape the report
 * already tolerates**.
 */
export function reviewPathClass(path: string | null | undefined): ReviewPathClass {
  const normalised = String(path ?? '')
    .replace(/\\/gu, '/')
    .toLowerCase();
  if (normalised === '') return 'other';
  for (const rule of PATH_CLASS_RULES) if (rule.test.test(normalised)) return rule.pathClass;
  return 'other';
}

/**
 * **What the product ships, and the row of §106's table it is.**
 *
 * `test` is dropped before any budget applies because §49.3 measured the category as a loss at every cut: 171 findings
 * carried 9 goldens on the published run, precision 0.0526, and dropping it frees slots the budget then spends on
 * findings that carry goldens. The budget is twelve per pull request because §52 priced the axis and twelve is the point
 * §54's table names first.
 *
 * **The path-class step is §106's, and it is not the category step said twice.** §49.3 dropped findings a *lane* labelled
 * `test`; this drops findings that stand on a *file* the classifier calls a test, whatever lane wrote them. On run
 * `44693503049` the two sets are nearly disjoint: 72 findings stand on test paths, of which 44 carry a category the
 * shipped policy keeps, and exact replay of that run's own verdicts prices the step at **F1 0.2222 against 0.2119**
 * (84 true positives against 82, precision 0.2763 against 0.2547) with **eighteen fewer comments**.
 *
 * **The grounding requirement is §277's, and it is the first step in this table that a dispatch bought.** §271 priced
 * `require-grounded except architecture` on a 161-row pool and two fifty-row replications (+1.69, +1.77, +2.07 points of
 * precision, 29 rows better against 6, `p = 0.0001`) and shipped it as a *preset*, because the third look that would make
 * it a default had not been bought and a rule confirmed on the rows that chose it is a threshold fitted to them. §277
 * bought that look: run `49040378628`, 196 rows the three discovery records do not contain, **14 better against 2 worse at
 * `0.01667`** - the ceiling §275 registered for a third look - which clears it and fills `confirmedOn`. **The step is
 * therefore in the table, in the position the price was measured in: after the drops and before the budget.**
 *
 * **What it costs and what it buys, on the dispatch that confirmed it**: precision `+0.0076`, F1 `+0.0013`, 31 comments
 * removed of which 18 were exempt and none of them in a lane the exemption kept. **And what it does on a corpus that does
 * not answer the question** - Martian, whose key is made of defects and whose rows carry no grounding flag - is nothing:
 * the step is inapplicable there and says so in the outcome, because reading silence as a denial would empty the report.
 */
export const SHIPPED_EMISSION_STEPS: readonly EmissionStep[] = Object.freeze([
  Object.freeze({ kind: 'drop', categories: Object.freeze(['test']) } satisfies EmissionStep),
  Object.freeze({
    kind: 'drop-path-class',
    classes: Object.freeze(['test']),
  } satisfies EmissionStep),
  // **The exemption is the category list §271 measured and §277 confirmed**, written as a literal so the coupling test can
  // compare it name for name against the artifact's `rule.except`. `exceptLanes` is deliberately absent: no dispatch has
  // priced a lane list, and a step that shipped one would be a rule wearing the name of a rule that passed.
  Object.freeze({
    kind: 'require-grounded',
    except: Object.freeze(['architecture']),
  } satisfies EmissionStep),
  Object.freeze({ kind: 'budget', k: 12 } satisfies EmissionStep),
]);

/**
 * **The point every figure before §106 was filed under**, kept as a value rather than as a sentence in a document.
 *
 * A run prints both, from one pool and one set of verdicts, so the difference between the two rows is the step and not
 * the day. **A rule that only exists in a changelog cannot be re-priced**, and the first question a later iteration asks
 * about a shipped policy is what it was before.
 */
export const PREVIOUS_EMISSION_STEPS: readonly EmissionStep[] = Object.freeze([
  Object.freeze({ kind: 'drop', categories: Object.freeze(['test']) } satisfies EmissionStep),
  Object.freeze({ kind: 'budget', k: 12 } satisfies EmissionStep),
]);

/**
 * **The bounds of a budget, published once** so the policy, the command and the Martian harness all refuse the same
 * values. A budget outside this range is a typo or a spent figure rather than a reading anyone priced.
 */
export const EMISSION_BUDGET_MIN = 1;
export const EMISSION_BUDGET_MAX = 64;

/**
 * **A policy at a budget other than the one it names**, so that a dispatch which asks for a different budget asks the
 * policy rather than a second arm.
 *
 * **The defect this exists to make impossible.** Run `48540900587` was dispatched at `pull_request_budget: 20`. The
 * engine's pull-request arm received twenty (`pullRequestArm.budgetPerPullRequest: 20`), the artifact's `configuration`
 * received twenty, and **the headline was cut at twelve** — because the point every figure is published at is
 * `SHIPPED_EMISSION_STEPS`, a frozen constant, and the input only ever reached a *different* arm. The artifact therefore
 * looked like a run at twenty and was a run at twelve: **270 comments, which is exactly the twelve-cut of its own 477-row
 * pool, where the twenty-cut is 326.** §128 found the same class once (`the budget it dispatched never reached the arm it
 * measured`); the repair then was to pass the option to the engine, and the input still never reached the policy.
 *
 * **Why a function rather than a second constant.** A second frozen table would be a second place a budget lives, and the
 * first thing to drift. This one derives from the steps it is handed (the shipped policy by default), so the steps that
 * are not the budget stay byte-identical and the only field that moves is the one the caller asked to move. Since R-311
 * it takes a second argument, so `defects` at four is `emissionStepsWithBudget(4, DEFECT_EMISSION_STEPS)` - the same
 * category gate the named profile sets, followed by a four-comment budget where the profile sets twelve.
 */
export function emissionStepsWithBudget(
  budget: number,
  steps: readonly EmissionStep[] = SHIPPED_EMISSION_STEPS,
): readonly EmissionStep[] {
  if (!Number.isInteger(budget) || budget < EMISSION_BUDGET_MIN || budget > EMISSION_BUDGET_MAX) {
    throw new RangeError(
      `a budget is an integer in ${String(EMISSION_BUDGET_MIN)}..${String(EMISSION_BUDGET_MAX)}, not ${JSON.stringify(budget)}`,
    );
  }
  return Object.freeze(
    steps.map((step) =>
      step.kind === 'budget' ? Object.freeze({ kind: 'budget', k: budget } as const) : step,
    ),
  );
}

/**
 * **A named policy for a reader who wants defects and nothing else, and the two corpora that disagree about it.**
 *
 * `focused` keeps the categories `category-prior.ts` measures above its floor and drops the three it measures below -
 * `architecture` 0.201, `performance` 0.214, `style` 0 - and caps a pull request at eight comments instead of twelve.
 * **Every number in that sentence was already in this repository**; what was missing was a name a caller could ask for,
 * because §248's sweep could price a policy but the product had no way to be *told* one.
 *
 * **It is a preset rather than a default because the two published corpora disagree by ten points about whether it is
 * any good**, and that disagreement is a fact about answer keys rather than about reviewers: on AACR, whose key is
 * made of reviewer remarks, dropping the remark categories costs **36.51 → 31.29**; on Martian, whose key is made of
 * defects, the same policy gains **27.57 → 30.17** and gains on both halves of the split (28.19 on the half that chose
 * it, 32.07 on the half that did not). **A policy that is a device on one corpus and a defect on the other is a choice
 * the caller makes, not a default this file imposes** - which is why `defect` and `advisory` remain the profiles and
 * this is a third named policy beside them.
 */
export const FOCUSED_EMISSION_STEPS: readonly EmissionStep[] = Object.freeze([
  Object.freeze({
    kind: 'drop',
    categories: Object.freeze(['test', 'architecture', 'performance', 'style']),
  } satisfies EmissionStep),
  Object.freeze({
    kind: 'drop-path-class',
    classes: Object.freeze(['test']),
  } satisfies EmissionStep),
  Object.freeze({ kind: 'budget', k: 8 } satisfies EmissionStep),
]);

/**
 * **A named policy for a reviewer that only ever comments on lines the change touched.**
 *
 * The step it adds - `require-grounded` - asks the question `weighFinding` already answers and already weights most
 * heavily: **does the range this comment speaks about cover a line the pull request added.** A comment that fails it is
 * about code this change did not touch, and the reader cannot act on it here.
 *
 * **What it is worth, measured on three records and no model call**: precision `+1.69`, `+1.77`, `+2.07` points on the
 * 161-row pool and two independent fifty-row dispatches, F1 `+0.0036`, `-0.0005`, `+0.0039`, and 29 rows better against 6
 * worse (`p = 0.0001`, exact sign test). **So it is a precision device with no F1 cost and no F1 claim.**
 *
 * **Why it is a preset and not the default**, and this is the part the numbers decide rather than a preference: **32 of the
 * 40 comments it removes from the pool are `architecture` findings, 27 of them high severity.** AACR's answer key is made
 * of reviewer remarks on changed lines, so a device that raises its precision by deleting the lane that comments on design
 * is optimising the key rather than the reviewer - and the corpus that would say otherwise (Martian, whose key is made of
 * defects) carries no grounding flags, so **the trade is measured on one corpus and unmeasured on the other.** §270 records
 * the refusal and the rule behind it; a caller who wants the trade may ask for it by name.
 */
export const LOCAL_EMISSION_STEPS: readonly EmissionStep[] = Object.freeze([
  Object.freeze({ kind: 'drop', categories: Object.freeze(['test']) } satisfies EmissionStep),
  Object.freeze({
    kind: 'drop-path-class',
    classes: Object.freeze(['test']),
  } satisfies EmissionStep),
  // **Before the budget**, so the slot an ungrounded comment would have spent goes to a grounded one. The order is rarely
  // worth a comment - 915 against 914 on the pool, and 257 against 257 on the fifty-row dispatch - because a reviewer
  // writes about six comments per pull request and the cap is twelve. What it is worth is the *report*: the gate sees 28
  // ungrounded comments on that dispatch and the cap would have hidden 14 of them behind a truncation count that names no
  // reason.
  Object.freeze({ kind: 'require-grounded' } satisfies EmissionStep),
  Object.freeze({ kind: 'budget', k: 12 } satisfies EmissionStep),
]);

/**
 * **The three categories a defect key pays for**, as the decomposition script gates on them.
 *
 * `scripts/martian-decomposition.mjs` calls this gate `bug-sec-perf` and runs it over the committed Martian artifact.
 * The numbers are the artifact's own, recomputed on `benchmarks/martian-bench.json`: the shipped arm posts 429 comments
 * and is credited with 83 goldens (F1 27.57), and those comments filtered to these three categories post 273 and are
 * credited with 75 (precision 0.2747, recall 0.4335, **F1 33.63**). **The gain is precision bought with deletion** -
 * the drop removes 112 `architecture`, 36 `maintainability`, 5 `documentation` and 3 `style` comments that a
 * defect-keyed corpus rarely counts.
 *
 * **And on AACR the same gate loses**, because AACR's key is made of reviewer remarks and the remark categories carry
 * goldens nothing else covers (36.51 → 31.29 in §248's sweep). That disagreement is why these steps are a profile the
 * caller selects and not the shipped default - the same reason `focused` is a preset.
 */
export const DEFECT_CATEGORIES: readonly string[] = Object.freeze([
  'bug',
  'security',
  'performance',
]);

/**
 * **The defect-only profile**: keep only `bug`, `security` and `performance`, at the shipped twelve-comment budget.
 *
 * Built from the one `keep-category` step the policy language already had and the budget the shipped policy already
 * spends, so the profile is a named point in the language rather than a private filter. **Applied to the comments a
 * review already produced** - the engine's twelve per pull request - it is the arm the Martian harness dispatches as
 * `emission: defects`, and the command selects as `--emission defects`.
 */
export const DEFECT_EMISSION_STEPS: readonly EmissionStep[] = Object.freeze([
  Object.freeze({
    kind: 'keep-category',
    categories: DEFECT_CATEGORIES,
  } satisfies EmissionStep),
  Object.freeze({ kind: 'budget', k: 12 } satisfies EmissionStep),
]);

/**
 * **The corroborated-only profile**: keep findings that at least two independent producers reached, at the shipped
 * twelve-comment budget.
 *
 * `agreement` is written by the engine's same-site merge (`llm-review-engine.ts`): when findings from different lanes
 * describe the same defect, one survivor absorbs them and records how many it absorbed; a finding that absorbed none
 * carries no number, which reads as one producer. **The offline price, before any dispatch** (§336, re-cut from the
 * R-312 paid Martian matrix with a maximum bipartite matching): keeping `agreement >= 2` reads **F1 0.4145 all (242
 * emitted, 86 TP) and 0.4150 Core (83 TP)** against the shipped point's 0.2991 / 0.2844 with 489 emitted; the same
 * gate lifts all four earlier Martian records (+0.06 to +0.13 F1) and is stable across them. **It is a named profile
 * and not the default because AACR disagrees** (§56.1: 0.2045 against 0.2121), the same corpus split that keeps
 * `defects` and `focused` opt-in - and a report whose findings record no agreement at all is a corpus that cannot
 * answer the question, where the step is inapplicable and keeps everything.
 */
export const CORROBORATED_EMISSION_STEPS: readonly EmissionStep[] = Object.freeze([
  Object.freeze({ kind: 'require-agreement', min: 2 } satisfies EmissionStep),
  Object.freeze({ kind: 'budget', k: 12 } satisfies EmissionStep),
]);

/** The names a caller may ask a policy by. `shipped` is the default everywhere; the others are named choices. */
export const EMISSION_PROFILE_NAMES = [
  'shipped',
  'defects',
  'focused',
  'local',
  'corroborated',
] as const;

/** One of {@link EMISSION_PROFILE_NAMES}. */
export type EmissionProfileName = (typeof EMISSION_PROFILE_NAMES)[number];

/**
 * **Every named policy, in one table.** A caller asks by name and gets the frozen steps this module measures - so the
 * command, the harness and the artifact cannot each resolve a profile to a different cut.
 */
export const EMISSION_PROFILES: Readonly<Record<EmissionProfileName, readonly EmissionStep[]>> =
  Object.freeze({
    shipped: SHIPPED_EMISSION_STEPS,
    defects: DEFECT_EMISSION_STEPS,
    focused: FOCUSED_EMISSION_STEPS,
    local: LOCAL_EMISSION_STEPS,
    corroborated: CORROBORATED_EMISSION_STEPS,
  });

/**
 * **The steps a profile name resolves to, or `null` for a name that is not a profile.**
 *
 * `null` rather than the shipped policy on an unknown name: a caller that typed `--emission defect` should be told the
 * name is wrong, not handed a policy that quietly posts every category they tried to exclude.
 */
export function emissionProfileOf(name: string): readonly EmissionStep[] | null {
  return Object.hasOwn(EMISSION_PROFILES, name)
    ? EMISSION_PROFILES[name as EmissionProfileName]
    : null;
}

/** Anything the policy can order: a category, a score, and the pull request the finding belongs to. */
export interface EmissionSubject {
  readonly category?: string | null;
  /**
   * The rank a budget orders by. **Both shapes the pipeline carries are read here** - the number the artifact writes
   * and the `{ score }` object the harness hands around - because a policy that read one of them as zero would keep
   * whichever findings happened to arrive first and call it the highest-scoring twelve.
   *
   * **Absent is not zero by accident.** Since R-296 the `review pr` command hands the policy its actionability score
   * (`weighFinding`), so the budget keeps the findings with the strongest evidence at the cap; a caller that has no
   * score still gets its own order back for ties, and ties keep the severity order the report was sorted in.
   */
  readonly score?: number | { readonly score?: number } | null;
  /** The pull request a budget counts within. A caller reviewing one pull request need not supply it. */
  readonly pr?: string | null;
  readonly pullRequest?: string | null;
  /**
   * **The file the finding stands on, which a `drop-path-class` step reads.**
   *
   * Three keys because the pipeline carries three: the harness's ranked rows call it `path`, a report's findings call it
   * `file`, and a lens finding - the shape this command actually passes - calls it `filePath`. A policy that read one of
   * them would drop nothing on the callers that used the others, and **the artifact would then price a step the command
   * does not apply** - §54's defect one level down, found by writing the test in `pr-review.test.ts` rather than by
   * reading this comment.
   */
  readonly path?: string | null;
  readonly file?: string | null;
  readonly filePath?: string | null;
  /**
   * **Whether the finding's range covers a line the change added**, as `weighFinding` computes it.
   *
   * Only a `require-grounded` step reads it, and **absent is not true**: a caller that cannot say where a comment sits
   * cannot promise the reader it sits on their change. **What changed with §277 is what absence is taken to mean.** A
   * report that records the flag for *no* finding is a corpus that does not answer this question, and a step that read that
   * silence as a denial would delete every comment - so on such a report the step is **inapplicable** and says so, and on a
   * report that answers it keeps the conservative reading for the findings that stay silent. The distinction is a property
   * of the report and not of a comment, which is why it is decided once, from the input, rather than per item.
   */
  readonly grounded?: boolean | null;
  /**
   * **The producer's own filing of the finding**, which a `require-grounded` step with `exceptLanes` exempts by.
   *
   * Two keys for the same reason {@link EmissionSubject.path} has three: **the harness's ranked rows carry `lane` and the
   * command's own findings carry `lens`** - `joinLensFindings` writes the lens that produced a finding into a field called
   * `lens`, because in the product that is what it is. A step that read only one of them would exempt the comments on the
   * callers that used the other, and §271's defect is exactly that shape one level up: a name from one taxonomy read
   * against a field from the other.
   */
  readonly lane?: string | null;
  readonly lens?: string | null;
  /**
   * **How many independent findings this one absorbed at the same site**, as the engine's same-site merge records it
   * (`agreement`), so a `require-agreement` step can keep only findings that at least two producers reached.
   *
   * **Absent reads as one producer**, not as zero and not as silence: the merge writes the number only when it absorbed
   * at least one other finding, and a report in which *no* finding carries a number is a corpus that does not answer
   * the question - the step is then inapplicable and keeps everything, the rule `require-grounded` follows.
   */
  readonly agreement?: number | null;
}

/** What a cut did, so a report can say why a finding a reviewer wrote is not in front of them. */
export interface EmissionOutcome<T> {
  readonly kept: readonly T[];
  /** Findings the policy's `drop` steps removed, by category, in the order the categories were first seen. */
  readonly droppedByCategory: readonly { readonly category: string; readonly count: number }[];
  /** Findings a `drop-path-class` step removed, by class, in the order the classes were first seen. */
  readonly droppedByPathClass: readonly { readonly pathClass: string; readonly count: number }[];
  /** Findings a `require-grounded` step removed: written, ranked, and about code this change did not touch. */
  readonly droppedUngrounded: number;
  /** Findings a `require-agreement` step removed: written and ranked, and reached by one producer only. */
  readonly droppedUncorroborated: number;
  /** Findings the budget removed: written by a reviewer, and then refused a slot. */
  readonly truncated: number;
  /**
   * **Findings a `keep-category` step did not admit.** The policy narrowed to the categories the caller asked for, so
   * these are not findings the policy refused and not findings the budget cut: the run never asked for them. Counted
   * apart from `droppedByCategory` (a refusal a reader should act on) and from `truncated` (a slot the budget did not
   * have) so a report can name the reason that actually applied.
   */
  readonly outsideProfile: number;
  /**
   * **Steps that had nothing to decide, named rather than passed over.**
   *
   * A step is inapplicable when the report does not carry the field it reads - a grounding requirement on a corpus that
   * records no grounding. It keeps everything, which is the only safe answer, and **it must not do so quietly**: a reader
   * comparing two reports needs to know that the second one's count is larger because a rule did not run, and the report
   * prints this list for exactly that. Empty on every cut where every step ran, so the common case is unchanged.
   */
  readonly inapplicable: readonly { readonly step: string; readonly reason: string }[];
}

/** The score a budget ranks by, from either shape a finding has carried. */
function scoreOf(subject: EmissionSubject): number {
  const value = subject.score;
  if (typeof value === 'number') return value;
  const nested = value?.score;
  return typeof nested === 'number' ? nested : 0;
}

/** The path a `drop-path-class` step classifies, from whichever key the caller's shape carries. */
function pathOf(subject: EmissionSubject): string {
  return String(subject.path ?? subject.file ?? subject.filePath ?? '');
}

/** The pull request a budget counts within. A caller that reviews one pull request omits the key, and gets one bucket. */
function pullRequestOf(subject: EmissionSubject): string {
  return String(subject.pr ?? subject.pullRequest ?? '');
}

/** How many producers reached a finding: the merge's recorded count, or one when the field is absent or unusable. */
function agreementOf(subject: EmissionSubject): number {
  const value = subject.agreement;
  return typeof value === 'number' && Number.isFinite(value) ? value : 1;
}

/** The producer's filing, from whichever key the caller's shape carries - the artifact's `lane` or the command's `lens`. */
function laneOf(subject: EmissionSubject): string {
  return String(subject.lane ?? subject.lens ?? '');
}

/**
 * **An exemption list as a set of names, with the two things it must not do said once.**
 *
 * A name is trimmed and nothing else: `String.prototype.trim` and not `toLowerCase`, because the pipeline's lanes are
 * lower case by convention and a policy that folded case would exempt a lane nobody named. An entry that is empty after
 * trimming is dropped, so `except: ['architecture', '']` is one name rather than two - **and the empty string is the one
 * value that must never reach a comparison**, because a finding whose category nobody recorded would match it.
 */
function namesOf(list: readonly string[] | undefined): Set<string> {
  return new Set((list ?? []).map((entry) => String(entry).trim()).filter((entry) => entry !== ''));
}

/**
 * **The cut, applied in the order it is written.**
 *
 * The order matters and is not an implementation detail: dropping `test` before the budget frees the slots the two test
 * findings at the top of a pull request would have spent, and §54 prices the reversed order as a worse point.
 */
export function applyEmissionPolicy<T extends EmissionSubject>(
  items: readonly T[],
  steps: readonly EmissionStep[] = SHIPPED_EMISSION_STEPS,
  /**
   * **Why a step could not run, when the caller knows better than the generic sentence.**
   *
   * The default sentence is about the report - *no finding records whether it stands on a changed line* - and it is right
   * when the field is missing. **It is wrong when the change itself has no added line**, which is what a pull request that
   * only deletes code looks like: there the report records nothing because there is nothing to record, and a caller that
   * knows which case it is holding can say so. **A reason is not a verdict**: the step is still inapplicable, still keeps
   * every comment, and still names itself - only the sentence a reader gets changes.
   */
  options?: { readonly absentReason?: (step: EmissionStep) => string | undefined },
): EmissionOutcome<T> {
  let kept: T[] = [...items];
  const droppedByCategory = new Map<string, number>();
  const droppedByPathClass = new Map<string, number>();
  const inapplicable: { step: string; reason: string }[] = [];
  let droppedUngrounded = 0;
  let droppedUncorroborated = 0;
  let outsideProfile = 0;

  for (const step of steps) {
    if (step.kind === 'drop' || step.kind === 'keep-category') {
      const named = new Set(step.categories);
      const survivors: T[] = [];
      for (const item of kept) {
        const category = String(item.category ?? '');
        const admitted = step.kind === 'drop' ? !named.has(category) : named.has(category);
        if (admitted) survivors.push(item);
        else if (step.kind === 'drop') {
          droppedByCategory.set(category, (droppedByCategory.get(category) ?? 0) + 1);
        } else {
          outsideProfile += 1;
        }
      }
      kept = survivors;
      continue;
    }
    if (step.kind === 'drop-path-class') {
      // **The class is computed here rather than passed in**, so a caller cannot file a finding under a class this
      // module would not have given it - §106's row is a price for one classifier, and two classifiers is two rows.
      const named = new Set(step.classes);
      const survivors: T[] = [];
      for (const item of kept) {
        const pathClass = reviewPathClass(pathOf(item));
        if (named.has(pathClass)) {
          droppedByPathClass.set(pathClass, (droppedByPathClass.get(pathClass) ?? 0) + 1);
        } else survivors.push(item);
      }
      kept = survivors;
      continue;
    }
    if (step.kind === 'require-grounded') {
      // **A filter, and the only step here that asks a question about the comment rather than about the corpus.** The
      // ordering advice is the measurement's: applied *before* the budget it frees the slot an ungrounded comment would
      // have spent, and on the pool that is worth one comment out of 915 - the budget rarely binds, because a reviewer
      // writes about six comments per pull request and the cap is twelve.
      //
      // **And a question the corpus may not answer.** A report whose findings carry no `grounded` flag at all is a report
      // from a corpus that does not record where a comment sits - the command's own output is one, because
      // `groundFindings` removes what it cannot ground and hands the rest on without a boolean. Reading that silence as a
      // denial removes every comment, which is a defect; keeping them quietly is the omission §277.7 refuses. So the step
      // is inapplicable, keeps the report whole, and names itself in the outcome. **Measured from the input and not from
      // what survived the drops**, because a corpus whose grounded comments are all `test` findings is a corpus that
      // answered the question, and reading its emptied survivor list as silence would be a second, subtler empty report.
      const answers = items.some((item) => typeof item.grounded === 'boolean');
      if (!answers) {
        inapplicable.push({
          step: 'require-grounded',
          reason:
            options?.absentReason?.(step) ??
            'no finding in this report records whether it stands on a changed line',
        });
        continue;
      }
      const survivors: T[] = [];
      // **The exemption is a name list and an empty one exempts nothing**, so a step that forgot its list is the
      // unscoped step rather than a step that keeps everything.
      const except = namesOf(step.except);
      const exceptLanes = namesOf(step.exceptLanes);
      for (const item of kept) {
        const category = String(item.category ?? '');
        const lane = laneOf(item);
        if (
          item.grounded === true ||
          (category !== '' && except.has(category)) ||
          (lane !== '' && exceptLanes.has(lane))
        )
          survivors.push(item);
        else droppedUngrounded += 1;
      }
      kept = survivors;
      continue;
    }
    if (step.kind === 'require-agreement') {
      // **A threshold is an integer of at least two**: one asks nothing, and anything else is a typo rather than a
      // reading, so it is refused where the budget's bounds are refused - before anything is filtered.
      if (!Number.isInteger(step.min) || step.min < 2) {
        throw new RangeError(
          `an agreement minimum is an integer of at least 2, not ${JSON.stringify(step.min)}`,
        );
      }
      // **The same inapplicability rule `require-grounded` follows**, and for the same reason: a report in which no
      // finding records a numeric agreement is a corpus that cannot answer *did another producer reach this* - the
      // deterministic lanes' report is one - and reading that silence as a denial would empty it. Measured from the
      // input rather than from the survivors, because a corpus whose agreeing findings were all dropped by an earlier
      // step still answered the question.
      const answers = items.some(
        (item) => typeof item.agreement === 'number' && Number.isFinite(item.agreement),
      );
      if (!answers) {
        inapplicable.push({
          step: 'require-agreement',
          reason:
            options?.absentReason?.(step) ??
            'no finding in this report records how many reviewers concurred',
        });
        continue;
      }
      const survivors: T[] = [];
      for (const item of kept) {
        if (agreementOf(item) >= step.min) survivors.push(item);
        else droppedUncorroborated += 1;
      }
      kept = survivors;
      continue;
    }
    if (step.kind === 'budget') {
      const byPullRequest = new Map<string, T[]>();
      for (const item of kept) {
        const key = pullRequestOf(item);
        const bucket = byPullRequest.get(key);
        if (bucket === undefined) byPullRequest.set(key, [item]);
        else bucket.push(item);
      }
      const withinBudget: T[] = [];
      for (const bucket of byPullRequest.values()) {
        // **Highest score first, and ties keep the caller's order** - the same rule the harness's `applyCut` applies,
        // and the reason a policy read here and a cut priced by the table cannot disagree about which twelve survive.
        const ordered = bucket
          .map((item, at) => ({ item, at, score: scoreOf(item) }))
          .sort((left, right) => right.score - left.score || left.at - right.at);
        for (const entry of ordered.slice(0, step.k)) withinBudget.push(entry.item);
      }
      kept = withinBudget;
      continue;
    }
    throw new Error(`unknown emission step "${String((step as { kind?: unknown }).kind)}"`);
  }

  return {
    kept,
    droppedByCategory: [...droppedByCategory.entries()].map(([category, count]) => ({
      category,
      count,
    })),
    droppedByPathClass: [...droppedByPathClass.entries()].map(([pathClass, count]) => ({
      pathClass,
      count,
    })),
    droppedUngrounded,
    droppedUncorroborated,
    inapplicable,
    outsideProfile,
    truncated:
      items.length -
      kept.length -
      droppedUngrounded -
      droppedUncorroborated -
      outsideProfile -
      [...droppedByCategory.values()].reduce((sum, n) => sum + n, 0) -
      [...droppedByPathClass.values()].reduce((sum, n) => sum + n, 0),
  };
}

/**
 * **The label a table row prints, derived from the steps rather than written beside them.**
 *
 * §54's table has a row called `drop test, budget 12`. If this string and that row ever disagree, the shipped point is a
 * point the table does not price and every figure filed under it is the price of something else.
 */
export function describeEmissionSteps(steps: readonly EmissionStep[]): string {
  if (steps.length === 0) return 'no rule';
  return steps
    .map((step) => {
      if (step.kind === 'drop') return `drop ${step.categories.join('+')}`;
      if (step.kind === 'keep-category') return `keep ${step.categories.join('+')}`;
      if (step.kind === 'drop-path-class') return `drop path ${step.classes.join('+')}`;
      if (step.kind === 'require-agreement') return `require agreement ${String(step.min)}`;
      if (step.kind === 'require-grounded') {
        const categories = (step.except ?? []).filter((entry) => String(entry).trim() !== '');
        const lanes = (step.exceptLanes ?? []).filter((entry) => String(entry).trim() !== '');
        if (categories.length === 0 && lanes.length === 0) return 'require grounded';
        if (lanes.length === 0) return `require grounded except ${categories.join('+')}`;
        // **`and lane` rather than a second clause**, because the step keeps a comment either list names: the two lists
        // are one exemption written in two taxonomies, not two conditions to satisfy.
        return categories.length === 0
          ? `require grounded except lane ${lanes.join('+')}`
          : `require grounded except ${categories.join('+')} and lane ${lanes.join('+')}`;
      }
      return `budget ${String(step.k)}`;
    })
    .join(', ');
}
