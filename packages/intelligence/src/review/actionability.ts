// @code-analyzer/intelligence — Ranking findings by whether a developer would act on them
//
// **The measurement this exists for, in this repository's own numbers.** On AACR-Bench's first five pull requests this
// engine emits **105 findings and finds 19 of 50 labelled issues** - recall 0.38, precision 0.18, F1 0.2452. A
// competitor run in the same job over the same diffs, judged by the same model against the same goldens, emits **45
// findings and finds the same 19** - precision 0.42, F1 0.40. **The recall is identical.** The difference is that
// **two thirds of what this engine says is not a defect**, and the reader pays for every one of those lines.
//
// **So the missing capability is not detection, it is selection**, and selection has to be decided from the finding
// itself rather than from the answer key - otherwise it is not a product feature, it is a lookup. Everything below is
// computed from **the diff the review already had** and **the finding the model already wrote**: no goldens, no second
// model, no network.
//
// **The four literatures this follows**, each found by searching rather than assumed:
//
//   - *Refute-or-Promote* (arXiv 2604.19049) reports **~79% of review candidates killed before disclosure** by a gate
//     that requires evidence rather than agreement, which is why the first term below is a location check and not a
//     confidence score.
//   - QASecClaw (arXiv 2605.01885) takes a scanner from **F1 78.39% to 90.93%** by cutting false positives **88.6%**
//     while losing **3.1%** of recall - the shape a selector should have, and the reason recall is reported beside
//     precision everywhere this module is measured.
//   - *Sifting the Noise* (arXiv 2601.22952) is the warning: aggressive filtering **suppressed 22% of true
//     vulnerabilities**, so **nothing here drops a finding** - every rule changes an order, and the caller decides
//     what to emit.
//   - CodeRabbit's published pipeline runs *"a separate judge model that drops findings it cannot ground"*; this is the
//     same idea done with arithmetic, because a second model per finding costs a call per finding and cannot be unit
//     tested.

import type { LLMFinding } from './llm/prompts.js';
import type { Severity } from '@code-analyzer/shared';

// ---------------------------------------------------------------------------
// What the diff can answer without a model
// ---------------------------------------------------------------------------

/** The two facts a unified diff carries that a finding can be checked against. */
export interface DiffFacts {
  /** Added lines, by path and by the line number they hold **in the new file**. */
  readonly added: ReadonlyMap<string, ReadonlyMap<number, string>>;
  /** Every line the diff shows for a path, added, removed or context, for quotation checks. */
  readonly shown: ReadonlyMap<string, string>;
}

/**
 * **The second path of a `diff --git` header, found by searching rather than by backtracking.**
 *
 * The header is `diff --git a/<one> b/<two>` and both halves can contain almost anything, so the regular expression for
 * it is `a\/(.+?) b\/(.+)` - **two groups that can both grow, against a line an attacker chooses.** A line of the form
 * `diff --git a/ b/ b/ b/ b/ ...` gives the engine one candidate end position per ` b/` and a rescan of the rest of the
 * line for each, which is quadratic in the length of a header. **A diff is text this module did not write**: it arrives
 * from a pull request.
 *
 * `indexOf` is linear, and it names **the same split the pattern did**: the lazy `(.+?)` stopped at the first ` b/`, so
 * the search here is for the first one too. **Preserving the split is the point of the change** - a fix for a quadratic
 * scan that also moved a boundary would be two changes, and only one of them was measured.
 */
export function diffHeaderPaths(line: string): { left: string; right: string } | null {
  const prefix = 'diff --git a/';
  if (!line.startsWith(prefix)) return null;
  const at = line.indexOf(' b/');
  // **No separator, or nothing after it, is not a header** - and the `null` is what the caller tests, so a line that
  // merely begins like a header cannot become a file with an empty path.
  if (at < 0) return null;
  const right = line.slice(at + 3);
  if (right.length === 0) return null;
  return { left: line.slice(prefix.length, at), right };
}

/** The right-hand path of a header, or `null`. **The right-hand one**, because that is the file a comment anchors on. */
function diffHeaderPath(line: string): string | null {
  return diffHeaderPaths(line)?.right ?? null;
}

/** `b/` and `a/` prefixes, and the quoting git applies to paths it considers unusual. */
function normalisePath(raw: string): string {
  let path = raw.trim();
  if (path.startsWith('"') && path.endsWith('"')) path = path.slice(1, -1);
  if (path.startsWith('a/') || path.startsWith('b/')) path = path.slice(2);
  return path;
}

/**
 * Read a unified diff into the facts a ranking needs.
 *
 * **New-file line numbers, counted from the hunk header rather than from the top of the diff.** A finding's
 * `startLine` is a line in the file the prompt showed it, and the prompt shows a diff - so the only number the two
 * share is the one the `@@ -a,b +c,d @@` header names. **Counting `+` lines from one and comparing them to a number
 * the model derived from the other is the coordinate-system defect this repository already paid for once**, when a
 * filter compared file lines against a diff's length and discarded 194 findings.
 *
 * Removed lines are kept in `shown` and **not** in `added`: a finding about a line that no longer exists is about the
 * old file, and an old file is not what a reviewer can act on.
 */
export function collectDiffFacts(unified: string): DiffFacts {
  const added = new Map<string, Map<number, string>>();
  const shown = new Map<string, string[]>();
  let path: string | null = null;
  let newLine = 0;

  const remember = (target: string, line: string): void => {
    const lines = shown.get(target);
    if (lines) lines.push(line);
    else shown.set(target, [line]);
  };

  for (const raw of String(unified).split('\n')) {
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;

    // **Two `indexOf` calls rather than two lazy groups.** `^diff --git a\/(.+?) b\/(.+)$` is quadratic on a header
    // line that names many ` b\/` candidates - every one of them starts a backtrack that rescans the rest of the line -
    // and a diff is text this module did not write. **The separator is the last ` b/`**, because a path may contain it
    // and the second path is the one that carries the rest of the line.
    const header = diffHeaderPath(line);
    if (header) {
      path = normalisePath(header);
      if (!added.has(path)) added.set(path, new Map());
      continue;
    }
    // **A diff without the `diff --git` header is a diff of one file**, which is what a single-hunk paste looks like.
    const plusPlus = /^\+\+\+ (?:b\/)?(.+)$/.exec(line);
    if (plusPlus && !line.startsWith('+++ /dev/null')) {
      path = normalisePath(String(plusPlus[1]));
      if (!added.has(path)) added.set(path, new Map());
      continue;
    }
    if (path === null) continue;

    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (hunk) {
      newLine = Number(hunk[1]);
      continue;
    }
    if (line.startsWith('\\')) continue; // "\ No newline at end of file" addresses the previous line.
    if (line.startsWith('+++') || line.startsWith('---')) continue;

    if (line.startsWith('+')) {
      added.get(path)?.set(newLine, line.slice(1));
      remember(path, line.slice(1));
      newLine += 1;
      continue;
    }
    if (line.startsWith('-')) {
      remember(path, line.slice(1));
      continue;
    }
    if (line.startsWith(' ')) {
      remember(path, line.slice(1));
      newLine += 1;
    }
  }

  return {
    added: new Map([...added].filter(([, lines]) => lines.size > 0)),
    shown: new Map([...shown].map(([key, lines]) => [key, lines.join('\n')])),
  };
}

// ---------------------------------------------------------------------------
// The score
// ---------------------------------------------------------------------------

/**
 * **The shortest string that identifies a line, in characters.**
 *
 * `}` and `return` appear in almost every file, so a fragment that short matches anything and a comment carrying it has
 * demonstrated nothing. **Twelve is where this check has always been**; it is named now because §91 removed a second
 * check that was held to the same floor, and **the floor is the part of that device that survives** - a future reader
 * that adds a third quotation check should start from this number rather than pick one.
 */
const MINIMUM_QUOTABLE = 12;

/**
 * **What each term is worth, and why the numbers sum to one.**
 *
 * **The sum is one on purpose**: a score is then a proportion of the evidence available, so a threshold on it means
 * the same thing across corpora, and **the operating point can be stated as a rule about a comment rather than as a
 * budget about a corpus** - a budget would have to be chosen from the curve, and a point chosen after seeing the
 * curve is a point tuned on the test set.
 *
 * **Grounding carries the largest share because it is the only term that can be decided.** A comment whose range
 * covers no added line is about code the pull request did not change; whatever else is true of it, the reader cannot
 * act on it here. **The other five are judgements about the sentence**, and they are weighted below it on purpose.
 */
export const ACTIONABILITY_WEIGHTS = Object.freeze({
  /** The finding's range covers at least one added line of the same file. */
  grounded: 0.3,
  /** The suggestion names an action or shows a replacement, rather than describing a wish. */
  proposesChange: 0.2,
  /** The finding quotes text that literally appears among the added lines. */
  quotesDiff: 0.14,
  /** The finding names an identifier the diff touches, so the reader knows what to rename or fix. */
  namesSymbol: 0.08,
  /** Independent lanes agreed: one defect seen by three angles is likelier a defect than one seen by one. */
  agreement: 0.1,
  /** What a maintainer would stop a merge for. */
  severity: 0.12,
  /** The lane's prior, which is a statement about base rates rather than about this finding. */
  lane: 0.06,
  /** **Subtracted**, because hedged language is a claim the model declined to make. */
  hedgePenalty: 0.1,
});

/** The severity prior, and the reason it is a table rather than a multiplier. */
export const SEVERITY_WEIGHT: Record<Severity, number> = {
  critical: 1,
  high: 0.8,
  medium: 0.55,
  low: 0.25,
  info: 0,
};

/** Lane priors, from the base rates the review protocol measured per lane. */
export const LANE_WEIGHT: Record<string, number> = {
  security: 1,
  performance: 0.7,
  architecture: 0.5,
  testing: 0.4,
  maintainability: 0.35,
};

/** Words that look like identifiers and are not. */
const NOT_A_SYMBOL = new Set(
  `this that these those when which while where there their about above after again against
   other should would could might must value values string number object array function method class
   return returns error errors input output result results code file files line lines null true false
   undefined const let var async await public private static void import export default from with into
   than then also only more most less some such have been were does done make makes made used using
   test tests type types case cases data item items list sets same each every both either neither
   because before below between during under until while without within would still just like need
   needs needed call calls called check checks checking take takes place point points part parts`
    .split(/\s+/)
    .filter(Boolean),
);

/** Imperative openings that make a suggestion an instruction rather than a description. */
const IMPERATIVE =
  /^(add|allow|apply|assert|avoid|await|call|cast|change|check|clamp|close|compare|convert|declare|default|define|delete|document|ensure|escape|extract|fail|fix|guard|handle|hoist|initialise|initialize|inline|lock|log|make|mark|merge|move|pass|prefer|prevent|remove|rename|replace|require|reset|return|reuse|reorder|set|simplify|split|throw|trim|update|use|validate|verify|wrap)\b/i;

/** Hedges, which are a claim the model declined to make. */
const HEDGED =
  /\b(might|could|may|maybe|perhaps|possibly|potentially|consider|would be|seems|appears to|likely|unclear|not sure)\b/i;

/** Identifiers, which are what a developer searches for after reading a comment. */
function identifiers(text: string): Set<string> {
  const found = new Set<string>();
  for (const match of text.matchAll(/[A-Za-z_$][A-Za-z0-9_$]{3,}/g)) {
    const token = match[0];
    if (!NOT_A_SYMBOL.has(token.toLowerCase())) found.add(token);
  }
  return found;
}

/** What a reading of one finding produced, kept separable so a reader can disagree with a term. */
export interface ActionabilityFeatures {
  grounded: boolean;
  quotesDiff: boolean;
  namesSymbol: boolean;
  proposesChange: boolean;
  hedged: boolean;
  /** How many findings the engine's own deduplication folded into this one; 1 when it stood alone. */
  agreement: number;
  severity: Severity;
  lane: string | null;
}

/** A score, the gate it implies, and the reasons behind both. */
export interface ActionabilityScore {
  /** Weighted evidence in `[0, 1]`, rounded to four decimals so two runs print the same number. */
  score: number;
  /** **The pre-registered emission rule**: the comment points at changed code and says what to change. */
  actionable: boolean;
  features: ActionabilityFeatures;
  /**
   * **Which of the two conditional terms this reviewer could observe at all.** A score built from five of the seven
   * terms is not the same ruler as one built from seven, and a reader comparing the two - or a threshold applied to both -
   * needs to know which they are holding. See the note on `weighFinding`'s return value for the measurement.
   */
  scoreTerms: { agreement: boolean; lane: boolean };
  /** Each condition that failed or each penalty applied, so the verdict can be argued with. */
  why: string[];
}

/** One finding and the path its line numbers belong to. */
export interface LocatedFinding {
  finding: LLMFinding;
  path: string;
}

/**
 * **Whether a finding's range covers a line the change added** - the fact `weighFinding` scores and, since §277, the one
 * a `require-grounded` emission step reads.
 *
 * **One function, because two answers would be two rules.** The harness prices this predicate on every dispatch, and the
 * `review pr` command applies the policy it priced; a second definition in the command - the tempting one, `inDiff`, which
 * asks whether the *hunk* shows the line - would be a comment on a context line: postable on the pull request, about no
 * code this change wrote, kept by the command and removed by the figure. Neither answer is wrong on its own terms, and the
 * pair is the defect.
 *
 * **Unknown is answered `no`, not thrown.** A caller is a filter over a report, and one finding whose line the engine
 * could not resolve may not take the report down with it. `no` is the conservative reading and the one the ranking has
 * always used: an unresolved line is not a line the change added, and a caller that wants to keep the finding has the
 * exemption list - a name, not a silent default.
 *
 * **An inverted range is an interval.** The two fields come from two producers and neither promises an order, so the
 * predicate reads `[min, max]` rather than the pair.
 */
export function coversAddedLine(
  facts: DiffFacts,
  path: string,
  startLine: number | undefined,
  endLine: number | undefined,
): boolean {
  if (typeof startLine !== 'number' || typeof endLine !== 'number') return false;
  if (!Number.isInteger(startLine) || !Number.isInteger(endLine)) return false;
  const from = Math.min(startLine, endLine);
  const to = Math.max(startLine, endLine);
  const added = facts.added.get(path);
  if (added === undefined) return false;
  for (const line of added.keys()) {
    if (line >= from && line <= to) return true;
  }
  return false;
}

/**
 * Score one finding against the diff it came from.
 *
 * **No finding is dropped here.** `actionable` is a recommendation and `score` is an order; the caller decides what
 * reaches a reader, because a selector that silently discards is the failure *Sifting the Noise* measured.
 */
export function weighFinding(located: LocatedFinding, facts: DiffFacts): ActionabilityScore {
  const { finding, path } = located;
  const added = facts.added.get(path) ?? new Map<number, string>();
  const addedLines = [...added.values()];
  const narrative = `${finding.title} ${finding.description}`;
  // **Only the model's own words are evidence about the model.** `review/evidence.ts` fills `snippet` from the diff so
  // a reader sees the code inline; a term that counted that text would answer "did we copy a line" instead of "did the
  // review quote the change", and every finding would score as quoting it. Marked text is therefore excluded here, and
  // an unmarked snippet - which is every snippet that existed before the distinction - reads exactly as it always did.
  const authored = finding.snippetSource === 'diff' ? '' : (finding.snippet ?? '');
  const quoted = `${authored} ${narrative}`.trim();

  // **Grounding is a range intersection** - read from the one function the emission policy also reads, so the ranking's
  // price and the command's cut are the same sentence about the same comment.
  const grounded = coversAddedLine(facts, path, finding.startLine, finding.endLine);

  const trimmedQuote = quoted.trim();
  const quotesDiff = addedLines.some((line) => {
    const text = line.trim();
    return text.length >= MINIMUM_QUOTABLE && trimmedQuote.includes(text);
  });

  const symbolSet = identifiers(narrative);
  const namesSymbol = addedLines.some((line) =>
    [...identifiers(line)].some((token) => symbolSet.has(token)),
  );

  const suggestion = (finding.suggestion ?? '').trim();
  const proposesChange =
    suggestion.length >= 8 &&
    (/[`\n]/.test(suggestion) || IMPERATIVE.test(suggestion) || /\bnot\b/i.test(suggestion));

  const hedged = HEDGED.test(narrative);
  const lane = finding.lane ?? null;
  // **A count the engine did not write is one lane, not zero** - and `NaN` is what an arithmetic slip looks like, so it
  // is treated the same way rather than poisoning every term after it.
  const corroboration = finding.agreement;
  const agreement =
    corroboration !== undefined && Number.isFinite(corroboration) ? Math.max(1, corroboration) : 1;

  const w = ACTIONABILITY_WEIGHTS;
  let score = 0;
  const why: string[] = [];

  if (grounded) score += w.grounded;
  else why.push('the range covers no added line, so the comment is not about this change');
  if (proposesChange) score += w.proposesChange;
  else why.push('the suggestion names no action and shows no replacement');
  if (quotesDiff) score += w.quotesDiff;
  else why.push('no quoted code from the added lines');
  if (namesSymbol) score += w.namesSymbol;
  else why.push('no identifier the diff touches is named');
  score += w.agreement * (Math.min(agreement, 3) / 3);
  score += w.severity * SEVERITY_WEIGHT[finding.severity];
  score += w.lane * (LANE_WEIGHT[lane ?? ''] ?? 0.5);
  if (hedged) {
    score -= w.hedgePenalty;
    why.push('hedged language, which is a claim the model declined to make');
  }

  return {
    score: Math.round(Math.max(0, Math.min(1, score)) * 10_000) / 10_000,
    /**
     * **Two of the seven terms cannot be observed on every reviewer, and a reader comparing two scores is comparing two
     * rulers unless this says so.**
     *
     * `agreement` needs several lanes to have seen the same defect and `lane` needs a lane; **the reading reviewer has
     * neither**, so its findings arrive with `agreement: 1` and `lane: null` on all of them and collect 0.0333 and 0.03
     * from those two terms where the five lanes could collect up to 0.1 and 0.06.
     *
     * **Measured**: the median score of the reading arm's findings on a hundred-pull-request run was **0.509** against
     * **0.707** for the five lanes, and the two terms account for 0.0967 of that before anything about the comments is
     * considered. **The list is recorded rather than repaired**, because re-normalising the score so that the denominator
     * excludes an unobservable term makes a finding with *more* corroboration score *lower* - the fixture that asserts
     * agreement raises the score caught exactly that, and a ruler with one fewer mark is a better answer than a scale
     * whose readings are not monotone.
     */
    scoreTerms: Object.freeze({
      agreement: corroboration !== undefined && Number.isFinite(corroboration),
      lane: lane !== null && LANE_WEIGHT[lane] !== undefined,
    }),
    actionable: grounded && (proposesChange || quotesDiff),
    features: {
      grounded,
      quotesDiff,
      namesSymbol,
      proposesChange,
      hedged,
      agreement,
      severity: finding.severity,
      lane,
    },
    why,
  };
}

/** A finding with its score, and where it sat in the input so a tie is broken deterministically. */
export interface RankedFinding extends LocatedFinding {
  score: ActionabilityScore;
  /** The input position, which is what makes a tie-break stable across runs. */
  index: number;
  /**
   * **How many findings on the same path already precede this one in the un-crowded order**, so the
   * comparator can spread a review across files without knowing which part of the list it is sorting.
   */
  pathCrowding: number;
}

/**
 * **Which severity is worse, as a total order**, exported because a second reader needs the same answer: the fold
 * (`review/llm/fold-same-site.ts`) reports the worst severity of the concerns it merges, and two tables saying how
 * `critical` compares with `high` would be two places to disagree about it.
 */
export const SEVERITY_ORDER: Record<Severity, number> = {
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
  info: 0,
};

/**
 * **The ranking policy this build ships, named so a record can say which ordering produced it.**
 *
 * A figure whose ordering is not recorded cannot be attributed to a product: two orderings over the same comments
 * are two different reviews, and the harness writes this string into the artifact beside the score it gives the rows.
 */
export const RANKING_POLICY =
  'severity desc, agreement desc, path-crowding asc, score desc, arrival';

/**
 * **The five keys a ranking is decided by, as a value rather than as a closure.**
 *
 * A record that keeps a list in an order can be re-ordered by anything that knows this comparison, and **two orderings
 * that claim to be the same ranking must be the same function** - so the comparison is exported and both callers use it.
 * The Martian curve script re-orders a recorded matrix by exactly this key to ask *what would this weighting have read*,
 * and a second implementation there would be a second answer to one question, which is the defect the matrix itself
 * exists to remove one level up.
 *
 * **`severityRank` is a number rather than the severity itself**, so that a record can be re-ordered without the reader
 * owning the ordering of a domain field: the harness writes the rank this build assigned, and a script that only sorts
 * numbers is not a second opinion about whether `critical` outranks `high`.
 */
export interface RankKey {
  severityRank: number;
  /**
   * **How many findings the engine folded into this one**, which is the corroboration device: a defect independently
   * named by several passes is likelier a real defect than one only a single angle saw. Absent or non-finite reads as
   * `1`, the same default the score uses, so an older record without the field keeps its previous order.
   */
  agreement?: number;
  /**
   * **How many comments on the same path outrank this one**, which is the breadth device: inside one severity class
   * the reader hears about another file before hearing a second time about a file already mentioned. Absent reads as
   * `0`, which keeps an ordering over keys that do not record paths unchanged.
   */
  pathCrowding?: number;
  score: number;
  /** The position in the input, which makes a full tie stable across runs. */
  index: number;
}

/**
 * Severity first, then corroboration (how many findings were folded into this one), then breadth across paths, then
 * the additive score, then arrival - the ordering `rankFindings` produces.
 *
 * **Corroboration is what R-262 found on the R-261 matrix at zero cost.** Holding severity first and re-cutting the
 * same `504` comments, moving the fold-count `agreement` ahead of path crowding raises `k = 5` F1 from `0.3405` to
 * `0.3549` and `k = 4` from `0.3360` to `0.3415`; leave-one-pull-request-out over the `50` pull requests keeps the
 * gain on held-out rows. A comment independently named by several passes is likelier a real defect than one angle's
 * single view, so it leads; breadth then spreads the reader across files; the score settles what remains.
 *
 * An unknown severity arrives as the rank the caller assigned it, so nothing here throws: a record being re-ordered may
 * carry a severity this build has never heard of, and **a reader that refuses the whole matrix over one unrecognised
 * field is a reader that reports nothing about forty-nine good pull requests.**
 */
export function compareRankKeys(left: RankKey, right: RankKey): number {
  return (
    right.severityRank - left.severityRank ||
    (right.agreement ?? 1) - (left.agreement ?? 1) ||
    (left.pathCrowding ?? 0) - (right.pathCrowding ?? 0) ||
    right.score - left.score ||
    left.index - right.index
  );
}

/**
 * Order findings by the probability a developer would act on them.
 *
 * **Severity is the first key; corroboration is the second; breadth across paths is the third; the additive score is
 * fourth**, which is a decision about what a reader spends their first comments on rather than a re-weighting of the
 * same sum. Severity became the first key in R-259 after the Martian matrix showed a thirty-one-fold swing in
 * golden-carrying rate across the four severities. **R-262 moved the fold count `agreement` ahead of crowding** after
 * the matrix answered that question at `$0`: corroborated findings carry goldens far more often, and re-cutting the
 * same `504` comments by `(severity, agreement, crowding, score)` raises `k = 5` F1 from `0.3405` to `0.3549`.
 *
 * **How the crowding count is computed, stated so a re-cut can reproduce it.** Sort the findings by the un-crowded
 * order (severity, agreement, score, arrival), then give each finding the number of earlier findings on the same path.
 * That count is a pure function of the set, so two permutations of one input receive the same values; the final sort is
 * `severityRank`, then `agreement`, then `pathCrowding`, then score, then arrival. An empty path is not a file and
 * never crowds.
 *
 * **What this costs is stated rather than hidden**: within one severity a corroborated second comment on one file can
 * precede a single-view comment on a fresh file, and a weaker comment on a fresh file can precede a stronger one on an
 * already-mentioned file. That is the intended trade, and the score still decides when corroboration and crowding tie.
 *
 * **The tie-breaks are stated rather than left to the sort**: severity, agreement, path crowding, score, input order.
 * **A ranking whose output depends on the engine's sort stability is a ranking two runs cannot compare**, and this
 * project has already paid for that once with a deduplication order that had to be pinned to severity and lane.
 */
/** The agreement a ranking reads: finite numbers at least one, and anything else reads as one. */
function agreementOf(value: number | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(1, value) : 1;
}

export function rankFindings(
  items: ReadonlyArray<LocatedFinding>,
  facts: DiffFacts,
): RankedFinding[] {
  const weighed = items.map((item, index) => ({
    ...item,
    index,
    score: weighFinding(item, facts),
  }));
  const keyOf = (entry: {
    finding: { severity: Severity; agreement?: number };
    score: ActionabilityScore;
    index: number;
    pathCrowding?: number;
  }): RankKey => ({
    severityRank: SEVERITY_ORDER[entry.finding.severity],
    agreement: agreementOf(entry.finding.agreement),
    pathCrowding: entry.pathCrowding ?? 0,
    score: entry.score.score,
    index: entry.index,
  });
  const unCrowded = weighed
    .slice()
    .sort((left, right) => compareRankKeys(keyOf(left), keyOf(right)));
  const seenOnPath = new Map<string, number>();
  const crowding = new Map<number, number>();
  for (const entry of unCrowded) {
    const path = entry.path;
    const count = path === '' ? 0 : (seenOnPath.get(path) ?? 0);
    crowding.set(entry.index, count);
    if (path !== '') seenOnPath.set(path, count + 1);
  }
  return weighed
    .map((entry) => ({ ...entry, pathCrowding: crowding.get(entry.index) ?? 0 }))
    .sort((left, right) => compareRankKeys(keyOf(left), keyOf(right)));
}

// ---------------------------------------------------------------------------
// Scoring a ranked list at every budget
// ---------------------------------------------------------------------------

/** One point of a top-k curve. */
export interface TopKPoint {
  k: number;
  truePositives: number;
  falsePositives: number;
  falseNegatives: number;
  precision: number;
  recall: number;
  f1: number;
}

const round4 = (x: number): number => Math.round(x * 10_000) / 10_000;

/**
 * **The largest set of goldens a set of findings can account for, computed rather than assumed.**
 *
 * **Why a maximum matching and not a greedy walk.** The first version of this measurement consumed each golden with the
 * first finding that matched it, which makes the score depend on the order findings were judged in - and **a score
 * that depends on an order is a score that cannot be compared between two reviewers judged in different orders.**
 * Kuhn's augmenting-path algorithm answers the question the metric actually asks: given these findings and these
 * goldens, **how many distinct goldens can be covered at once**.
 *
 * The inputs are tiny - tens of findings against tens of goldens per pull request - so the O(V·E) form is right; a
 * Hopcroft-Karp implementation would be a faster answer to a question that is not slow.
 */
export function maximumMatchingCount(
  matches: ReadonlyArray<ReadonlyArray<number>>,
  goldens: number,
): number {
  return matchedGoldenIndices(matches, goldens).length;
}

/**
 * **Which finding owns each golden, rather than only which goldens are owned.**
 *
 * `matchedGoldenIndices` answers the metric; **the owner answers the question the next iteration asks**, which is *what
 * kind of finding carries a golden* - and therefore which lane or category the loss belongs to. Without it, a
 * per-category breakdown of the true positives is not computable at all: the matching is a maximum over pairs, so the
 * finding that matched a golden is not recoverable from the set of matched goldens, and any breakdown made by counting
 * *findings that matched something* counts a golden once per finding that mentioned it. **That approximation is larger
 * than the effect it was meant to explain** - seventy-three matched findings against thirty-nine matched goldens on the
 * run of 2026-11-11.
 *
 * `-1` means the golden is unowned, which is the same state as "no entry" but is a value a caller can iterate over
 * without a sentinel widening the type. The array is indexed by golden, so **the answer to "who owns golden 7" is one
 * lookup and not a search.**
 */
export function goldenOwners(
  matches: ReadonlyArray<ReadonlyArray<number>>,
  goldens: number,
): number[] {
  // **The owner is the row's index rather than the row itself**, because the caller's next question is about the
  // finding - its category, its lane, its score - and a row reference cannot be looked up in the list it came from.
  const ownerOf = new Map<number, number>();

  const augment = (finding: number, seen: boolean[]): boolean => {
    for (const golden of matches[finding] ?? []) {
      if (golden < 0 || golden >= goldens || seen[golden]) continue;
      seen[golden] = true;
      const owner = ownerOf.get(golden);
      if (owner === undefined || augment(owner, seen)) {
        ownerOf.set(golden, finding);
        return true;
      }
    }
    return false;
  };

  for (let finding = 0; finding < matches.length; finding += 1)
    augment(finding, new Array<boolean>(goldens).fill(false));

  const owners = new Array<number>(goldens).fill(-1);
  for (const [golden, finding] of ownerOf) owners[golden] = finding;
  return owners;
}

/**
 * **Which goldens a maximum matching covers, rather than how many.**
 *
 * **A count answers the metric; the set answers the comparison.** Two reviewers scored 19 and 19 have the same F1 and
 * can have found nineteen different issues - and **a paired significance test needs the pairing, not the totals**, which
 * is the whole reason McNemar exists as a separate test from a difference of proportions.
 *
 * The algorithm is Kuhn's augmenting path, the same one the count has always used; what is returned is the goldens that
 * ended up owned rather than the number of them. **It is derived from `goldenOwners` rather than implemented beside
 * it**, because two walks of the same graph are two chances for the metric and the breakdown to disagree about which
 * goldens were found.
 */
export function matchedGoldenIndices(
  matches: ReadonlyArray<ReadonlyArray<number>>,
  goldens: number,
): number[] {
  return goldenOwners(matches, goldens).flatMap((owner, at) => (owner === -1 ? [] : [at]));
}

/**
 * The curve: every budget from one finding to all of them.
 *
 * **The input is one boolean per finding, in rank order**, because **the point of a curve is that it can be drawn from
 * a single pass of judging** - re-judging the corpus at every `k` would spend the model's budget on the same pairs.
 * The harness therefore stores, per finding, which goldens it matched, and this function turns that into the curve.
 */
export function topKCurve(
  matchedPerFinding: ReadonlyArray<readonly number[]>,
  totalGoldens: number,
): TopKPoint[] {
  const points: TopKPoint[] = [];
  for (let k = 1; k <= matchedPerFinding.length; k += 1) {
    const truePositives = maximumMatchingCount(matchedPerFinding.slice(0, k), totalGoldens);
    const falsePositives = k - truePositives;
    const falseNegatives = Math.max(0, totalGoldens - truePositives);
    points.push(point(k, truePositives, falsePositives, falseNegatives));
  }
  return points;
}

/** One scored set, whether it came from a budget or from a filter. */
export function point(
  k: number,
  truePositives: number,
  falsePositives: number,
  falseNegatives: number,
): TopKPoint {
  const precision =
    truePositives + falsePositives > 0 ? truePositives / (truePositives + falsePositives) : 0;
  const recall =
    truePositives + falseNegatives > 0 ? truePositives / (truePositives + falseNegatives) : 0;
  return {
    k,
    truePositives,
    falsePositives,
    falseNegatives,
    precision: round4(precision),
    recall: round4(recall),
    f1: round4(precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0),
  };
}

/**
 * Score a subset of a judged ranked list - the shape a filter produces.
 *
 * **A subset is not a prefix**, so the curve above cannot answer for it: dropping a middle finding can free a golden
 * for a lower one, and only a matching over the subset says how many were covered.
 */
export function scoreSubset(
  matchedPerFinding: ReadonlyArray<readonly number[]>,
  keep: ReadonlyArray<boolean>,
  totalGoldens: number,
): TopKPoint {
  const kept = matchedPerFinding.filter((_, index) => keep[index] === true);
  const truePositives = maximumMatchingCount(kept, totalGoldens);
  return point(
    kept.length,
    truePositives,
    kept.length - truePositives,
    Math.max(0, totalGoldens - truePositives),
  );
}
