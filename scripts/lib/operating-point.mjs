// @code-analyzer — The arithmetic an operating point is, over verdicts a run already paid for
//
// **A run judges every (finding, golden) pair once and then reports one cut of that matrix.** The cut used to be fixed
// in the harness before the run, which meant the only way to ask "what would a different cut have scored" was another
// dispatch - two hours and about a dollar per question, with fresh model output on both sides, so the answer arrived
// carrying the model's variance on top of the question's.
//
// The artifact already carries the verdicts. `rankedFindings[].matchedGoldens` is that finding's row of the matrix
// **before** the per-pull-request maximum matching, so every cut can be scored from one run's own arithmetic. That is
// what this module does, and it is why an operating point is now a `$0` question with no sampling noise: the findings
// and the verdicts are identical across the cuts being compared, and the only thing that changes is which of them
// reach a reader.
//
// **What it is not.** It cannot invent findings a run did not emit, so it prices cuts and not devices that change
// emission. A device needs a dispatch; a cut does not, and the difference used to be invisible because both were
// measured the same way.
//
// **The matching is the corpus's protocol, not a second one invented here**: one verdict per pair, then a maximum
// bipartite matching per pull request, because **one finding is credited with one golden and one golden with one
// finding**. Greedy assignment over the same rows reports more credit than the corpus does - two findings that both
// claim the same golden while a second golden has a single claimant is the ordinary case - so this is not an
// optimisation.

/**
 * **The size of the maximum matching, per pull request.**
 *
 * Kuhn's augmenting path, which is enough for the reason the corpus makes it enough: a pull request carries tens of
 * findings and a handful of goldens, so the quadratic factor is smaller than the cost of reading the list.
 *
 * Golden indices are **per pull request**, which is why the matching cannot be computed across the run: two pull
 * requests both numbering their goldens from zero would share credit the corpus holds separately.
 */
export function maximumMatchingByPullRequest(findings, creditOf) {
  let total = 0;
  for (const covered of matchingByPullRequest(findings, creditOf).values()) total += covered.size;
  return total;
}

/**
 * **Which reference comments a maximum matching actually paid for, keyed by pull request.**
 *
 * The count and the identities are the same computation, so they are one function: a caller that recomputed the pairing
 * to learn *which* goldens were bought would be a second implementation of the same arithmetic, and the two would drift
 * the first time one of them changed a tie-break.
 *
 * **The key is the pull request as well as the index**, because a golden is identified by where it sits in its own
 * answer key - two pull requests both owning golden 3 are two different reference comments, and a set keyed on the index
 * alone would silently merge them.
 */
export function matchingByPullRequest(findings, creditOf) {
  const byPullRequest = new Map();
  for (const [at, finding] of findings.entries()) {
    const key = pullRequestOf(finding);
    const bucket = byPullRequest.get(key);
    if (bucket === undefined) byPullRequest.set(key, [at]);
    else bucket.push(at);
  }

  const matched = new Map();
  for (const [key, positions] of byPullRequest) {
    /** golden index -> position of the finding that holds it. */
    const holder = new Map();
    const augment = (position, seen) => {
      for (const golden of creditOf(findings[position])) {
        if (seen.has(golden)) continue;
        seen.add(golden);
        const incumbent = holder.get(golden);
        if (incumbent === undefined || augment(incumbent, seen)) {
          holder.set(golden, position);
          return true;
        }
      }
      return false;
    };
    for (const position of positions) augment(position, new Set());
    matched.set(key, holder);
  }
  return matched;
}

/** The pairing key. The corpus keys a golden by pull request plus its index within that pull request. */
export function pullRequestOf(finding) {
  return String(finding?.['pr'] ?? '');
}

/** The score a budget ranks by, read from either shape an artifact has carried. */
export function scoreOf(finding) {
  const value = finding?.['score'];
  if (typeof value === 'number') return value;
  return Number(value?.score ?? 0);
}

/**
 * **F1 as credit over the sum of the two denominators, which is the same number and a checkable one.**
 *
 * `2PR/(P+R)` with `P = TP/C` and `R = TP/G` cancels to `2·TP/(C+G)`. **This is not a third formula, it is the shortest
 * form of the second** - and it is the form that answers the question every remaining device asks, because it makes the
 * marginal value of one more comment `2p/(C+G)` against a cost of `1/(C+G)`: **an added comment earns its place exactly
 * when its own precision exceeds `TP/(C+G)`, which is half the F1 it joins.**
 *
 * The cancelled form is what `score` publishes, so the threshold in `breakEvenPrecision` cannot drift from the figure it
 * is derived from. A run that computed F1 one way and priced a device the other would be two arithmetics about one
 * number, which is the defect this file exists to remove.
 */
export function f1FromCounts(truePositives, emitted, goldens) {
  const denominators = emitted + goldens;
  if (denominators === 0) return 0;
  return (2 * truePositives) / denominators;
}

/**
 * **One operating point, scored the way the artifact scored its own.**
 *
 * `goldens` is the run's denominator, passed in rather than counted from the cut: **a cut does not change how many
 * goldens the corpus holds**, and a recall computed from the cut's own misses would rise every time the cut shrank.
 */
export function score(findings, creditOf, goldens) {
  const emitted = findings.length;
  const truePositives = maximumMatchingByPullRequest(findings, creditOf);
  const falsePositives = emitted - truePositives;
  const falseNegatives = Math.max(0, goldens - truePositives);
  const precision = emitted === 0 ? 0 : truePositives / emitted;
  const recall = goldens === 0 ? 0 : truePositives / goldens;
  const f1 = f1FromCounts(truePositives, emitted, goldens);
  return { emitted, truePositives, falsePositives, falseNegatives, precision, recall, f1 };
}

/**
 * **The precision an added comment needs to be worth adding, which is half the F1 it joins.**
 *
 * §58.4 published **0.30** for this and the arithmetic says **0.104** on the same run. The difference is not a rounding
 * of the same caution: at 0.30 every device that adds a comment is ruled out by construction, and at 0.104 the two
 * candidates the same paragraph was arguing against become measurable questions. **A threshold is a claim, and this one
 * is cheap enough to derive that it should never have been estimated.**
 *
 * It is `null` when the point credits nothing, because a run with no F1 has no line to cross and a caller that reads a
 * fabricated `0` would accept every comment ever written.
 */
export function breakEvenPrecision(point) {
  const f1 = Number(point?.f1 ?? 0);
  return Number.isFinite(f1) ? f1 / 2 : null;
}

/**
 * **What a run would have scored with `comments` more comments, `truePositives` of them credited.**
 *
 * The goldens are read back from the point as `TP + FN`, because **a projection may not change the corpus** - and a
 * caller that passed its own denominator could quietly compare two runs on two different corpora and call the
 * difference a device.
 *
 * `delta` is against the point **as it stands**, so a row of a table built from this function cannot show a projection
 * that improves F1 while the threshold says it should not: both read the same cancellation.
 */
export function projectAddition(point, { comments, truePositives }) {
  const goldens = Number(point?.truePositives ?? 0) + Number(point?.falseNegatives ?? 0);
  const projected = score(
    Array.from({ length: Number(point?.emitted ?? 0) + comments }, (_, at) => ({
      // **The credit is handed over as rows rather than as a count**, because the count is the projection's input and the
      // matching is the scorer's job - a shortcut here would be a second implementation of the number under test.
      pr: 'projected',
      matchedGoldens: at < Number(point?.truePositives ?? 0) + truePositives ? [at] : [],
    })),
    (finding) => finding.matchedGoldens ?? [],
    goldens,
  );
  return { ...projected, delta: projected.f1 - Number(point?.f1 ?? 0) };
}

/**
 * **Which class a finding's path belongs to, for `drop-path-class`.**
 *
 * **A second implementation of `reviewPathClass`, and the test is the guard.** `scripts/lib` is plain ESM with no build
 * step, so it cannot import the package; §54's own solution to this - two implementations of one cut, with
 * `the-shipped-point-is-a-row-of-the-table-that-prices-it.test.ts` asserting they agree on a fixture that reaches every
 * branch - is the one followed here, and the fixture was extended by §106 to carry one path per class.
 */
const PATH_CLASS_RULES = [
  ['fixture', /(^|\/)(testdata|__snapshots__|baselines|goldens?)(\/|$)/u],
  [
    'test',
    /(^|\/)(test|tests|testing|spec|specs|__tests__|e2e)(\/|$)|(^|\/)[^/]*[._-](test|spec)\.[a-z]+$/u,
  ],
  [
    'vendored',
    /(^|\/)(3rdparty|third[_-]party|vendor|vendored|external|extern|node_modules)(\/|$)/u,
  ],
  ['docs', /(^|\/)(docs?|documentation)(\/|$)|\.(md|mdx|rst|adoc|txt)$/u],
  [
    'source',
    /\.(c|cc|cpp|cxx|h|hh|hpp|hxx|m|mm|py|pyi|js|jsx|mjs|cjs|ts|tsx|java|kt|kts|groovy|scala|swift|go|rs|rb|php|cs|dart|lua|pl|r|jl|ex|exs|hs|ml|clj)$/u,
  ],
];

/**
 * **Whether a finding stands on a line the change added.**
 *
 * One predicate, because three callers ask it: the product's policy (`require-grounded`), this library's cut arithmetic,
 * and the instrument that prices the device. **The field has two homes** - a ranked row carries `features.grounded` and a
 * report's finding may carry `grounded` - and a reader that knew only one of them would price a step the other could not
 * apply, which is §54's defect with a new field name.
 *
 * **Absent is false.** A comment whose position nobody recorded cannot be promised to sit on the change.
 */
export function groundedIn(finding) {
  const value = finding?.['grounded'] ?? finding?.['features']?.['grounded'];
  return value === true;
}

/**
 * **Whether a finding is exempt from a grounding requirement**, because its name says it is a claim no line can settle.
 *
 * The list is read against **one of two taxonomies and the caller says which**, because the campaign has two and they
 * disagree: `category` is what a report says a finding *is*, and `lane` is which producer *filed* it. §271 wrote the
 * exemption in categories and then found that 15 of the 22 comments it still removed were `architecture`-lane findings
 * filed as `bug` - **a list of names cannot settle a disagreement about which list it is**, so the step names its
 * taxonomy and this predicate reads that one.
 *
 * `category` is the default because it is the taxonomy a caller outside this pipeline can name: a report's reader sees
 * categories, and §271's published price is for a category list. **Absent and empty both exempt nothing** - a step that
 * forgot its exemption must not become a step that exempts everything.
 */
export function exemptFrom(names, finding, by = 'category') {
  if (by !== 'category' && by !== 'lane')
    throw new Error(`unknown exemption taxonomy "${String(by)}"`);
  if (!Array.isArray(names) || names.length === 0) return false;
  const name = String((by === 'lane' ? laneOf(finding) : finding?.['category']) ?? '');
  if (name === '') return false;
  return names.some((entry) => String(entry) === name);
}

/**
 * **How many independent findings agreed on one comment**, from the two homes the field has: a report's finding carries
 * `agreement` at the top level and a paid matrix's ranked row carries it under `features`. Absent or unusable reads as
 * one producer - the same rule the product's `require-agreement` step applies.
 */
export function agreementIn(finding) {
  const value = finding?.['agreement'] ?? finding?.['features']?.['agreement'];
  return typeof value === 'number' && Number.isFinite(value) ? value : 1;
}

/**
 * **The producer's own filing of a finding**, from the two keys the pipeline carries it under.
 *
 * The artifact's ranked rows call it `lane` and the command's findings call it `lens`, for the same reason a path arrives
 * as `path`, `file` or `filePath`: the three shapes are written by three components. A predicate that read one of them
 * would exempt the comments on the callers that used the other - §54's defect, with a taxonomy in place of a step.
 */
export function laneOf(finding) {
  return String(finding?.['lane'] ?? finding?.['lens'] ?? '');
}

/** The class of one path, from the path alone. */
export function pathClassOf(path) {
  const normalised = String(path ?? '')
    .replace(/\\/gu, '/')
    .toLowerCase();
  if (normalised === '') return 'other';
  for (const [pathClass, test] of PATH_CLASS_RULES) if (test.test(normalised)) return pathClass;
  return 'other';
}

/**
 * **A cut, as steps applied in order.**
 *
 * The structure is the smallest that can express the two things a run has ever varied: **what kind of finding may
 * reach a reader** (`gate`, `drop`, `keep-category`) and **how many may reach one per pull request** (`budget`).
 * Composing them is not a convenience - the registered profile floor and the registered actionability gate are one
 * operating point, and a table that scored them separately would be two rows about a reviewer nobody ran.
 *
 * The step set is deliberately small. **A rule language with more expressive power than the campaign has hypotheses is
 * a rule language that can fit the corpus**, and the point of this module is to price cuts that were registered, not
 * to search for the cut that maximises the last column of its own table.
 */
export function applyCut(findings, steps) {
  let kept = [...findings];
  // **Whether this record answers the grounding question at all**, decided once from the whole set rather than per row.
  // A record whose rows carry no flag is a corpus that does not record where a comment sits - Martian's ranked rows are
  // one - and a step that read that silence as a denial would price an empty reviewer. §277 makes the step inapplicable
  // there, which is why this predicate is here: the product and this arithmetic must agree about it or the table prices a
  // cut the command applies differently.
  const answersGrounding = findings.some(
    (finding) =>
      typeof finding?.['grounded'] === 'boolean' ||
      typeof finding?.['features']?.['grounded'] === 'boolean',
  );
  // **The same rule for the corroboration question (R-313)**: a record whose rows carry no agreement anywhere cannot
  // answer *did two producers agree*, and the step is inapplicable there rather than deleting every comment.
  const answersAgreement = findings.some((finding) => {
    const value = finding?.['agreement'] ?? finding?.['features']?.['agreement'];
    return typeof value === 'number' && Number.isFinite(value);
  });
  for (const step of steps) {
    if (step.kind === 'drop-path-class') {
      const unwanted = new Set(step.classes);
      kept = kept.filter(
        (finding) =>
          !unwanted.has(
            pathClassOf(finding?.['filePath'] ?? finding?.['path'] ?? finding?.['file']),
          ),
      );
    } else if (step.kind === 'drop') {
      const unwanted = new Set(step.categories);
      kept = kept.filter((finding) => !unwanted.has(String(finding?.['category'] ?? '')));
    } else if (step.kind === 'keep-category') {
      const wanted = new Set(step.categories);
      kept = kept.filter((finding) => wanted.has(String(finding?.['category'] ?? '')));
    } else if (step.kind === 'gate') {
      kept = kept.filter((finding) => finding?.['actionable'] === true);
    } else if (step.kind === 'require-grounded') {
      // **The one step that asks a question about the comment rather than about the corpus.** Applied after the drop steps
      // and before the budget in the preset, so the slot an ungrounded comment would have spent goes to a grounded one.
      //
      // **`except` is the categories the requirement does not apply to**, and it is a name list rather than a flag
      // because the question is about a lane's subject matter: a design remark is about the shape of the change and not
      // about a line of it, so "does this range cover an added line" is not a question that remark can fail. §271 prices
      // the scoped device against the unscoped one and §270 records what the unscoped one cost.
      //
      // **`exceptLanes` is the same exemption written in the pipeline's taxonomy**, and it is a second field rather than
      // a second value in the first one: §271's list is read against `category` and the population it was about is the
      // lane, so a step that could not name which field it meant could not be checked against the comments it removed.
      // A comment either list names is kept - one exemption, two taxonomies, one population.
      //
      // **And a corpus that records no grounding is not cut by grounding.** The same rule the product's policy applies,
      // for the same reason: absent is not false when *nothing* answers, and a table that priced this step at zero
      // emitted on Martian would be pricing a reviewer who stayed silent.
      if (!answersGrounding) continue;
      kept = kept.filter(
        (finding) =>
          groundedIn(finding) ||
          exemptFrom(step.except, finding, 'category') ||
          exemptFrom(step.exceptLanes, finding, 'lane'),
      );
    } else if (step.kind === 'require-agreement') {
      if (!answersAgreement) continue;
      kept = kept.filter((finding) => agreementIn(finding) >= step.min);
    } else if (step.kind === 'quota') {
      // **A quota is per pull request, like the budget it competes with.** A run-wide quota would be a first-come
      // allocation between repositories, which is a property of the order the corpus was read in and not of the
      // reviewer. Ties keep the artifact's order for the same reason the budget does.
      const capped = new Set(step.categories);
      const held = new Map();
      for (const [at, finding] of kept.entries()) {
        const category = String(finding?.['category'] ?? '');
        if (!capped.has(category)) continue;
        const key = `${pullRequestOf(finding)}\u0000${category}`;
        const bucket = held.get(key);
        if (bucket === undefined) held.set(key, [{ finding, at }]);
        else bucket.push({ finding, at });
      }
      const allowed = new Set();
      for (const bucket of held.values()) {
        const ordered = bucket
          .map((entry) => ({ ...entry, score: scoreOf(entry.finding) }))
          .sort((left, right) => right.score - left.score || left.at - right.at);
        for (const entry of ordered.slice(0, step.k)) allowed.add(entry.finding);
      }
      kept = kept.filter(
        (finding) => !capped.has(String(finding?.['category'] ?? '')) || allowed.has(finding),
      );
    } else if (step.kind === 'budget') {
      const byPullRequest = new Map();
      for (const finding of kept) {
        const key = pullRequestOf(finding);
        const bucket = byPullRequest.get(key);
        if (bucket === undefined) byPullRequest.set(key, [finding]);
        else bucket.push(finding);
      }
      const withinBudget = [];
      for (const bucket of byPullRequest.values()) {
        // **Highest score first, and ties keep the artifact's order** - so a cut is reproducible from the artifact
        // alone rather than from the order a particular engine happened to sort equal keys in.
        const ordered = bucket
          .map((finding, at) => ({ finding, at, score: scoreOf(finding) }))
          .sort((left, right) => right.score - left.score || left.at - right.at);
        for (const entry of ordered.slice(0, step.k)) withinBudget.push(entry.finding);
      }
      kept = withinBudget;
    } else {
      throw new Error(`unknown cut step "${String(step.kind)}"`);
    }
  }
  return kept;
}

/** The label a table row prints for a grounding step, from the two exemption lists it carries. */
function describeGrounded(step) {
  const categories = (Array.isArray(step.except) ? step.except : []).filter(
    (entry) => String(entry).trim() !== '',
  );
  const lanes = (Array.isArray(step.exceptLanes) ? step.exceptLanes : []).filter(
    (entry) => String(entry).trim() !== '',
  );
  if (categories.length === 0 && lanes.length === 0) return 'require grounded';
  if (lanes.length === 0) return `require grounded except ${categories.join(',')}`;
  // **`and lane`**, because the step keeps a comment either list names: one exemption written in two taxonomies rather
  // than two conditions, and a label that printed `except A except B` would read as two steps.
  return categories.length === 0
    ? `require grounded except lane ${lanes.join(',')}`
    : `require grounded except ${categories.join(',')} and lane ${lanes.join(',')}`;
}

/** The label a table row prints, derived from the cut rather than written beside it. */
export function describeCut(steps) {
  if (steps.length === 0) return 'no rule';
  return steps
    .map((step) => {
      if (step.kind === 'drop') return `drop ${step.categories.join('+')}`;
      if (step.kind === 'keep-category') return `keep ${step.categories.join('+')}`;
      if (step.kind === 'drop-path-class') return `drop path ${step.classes.join('+')}`;
      if (step.kind === 'gate') return 'actionability gate';
      if (step.kind === 'require-grounded') return describeGrounded(step);
      if (step.kind === 'require-agreement') return `require agreement ${String(step.min)}`;
      if (step.kind === 'budget') return `budget ${step.k}`;
      if (step.kind === 'quota') return `quota ${step.categories.join('+')} ${step.k}`;
      return String(step.kind);
    })
    .join(', ');
}

/**
 * **The inverse of `parseCut`, because an artifact's policy has to survive the trip back through the parser.**
 *
 * **The failure this exists for.** Run `45514219220` shipped `drop test, drop path test, budget 12` and the Martian
 * profile step refused it with *"the artifact does not record a cut this instrument can rebuild"*: the reader in that
 * script whitelisted `drop` and `budget` and returned `null` on the third step, so **it blamed the artifact for a gap in
 * itself** on the one run whose purpose was to publish a figure. A whitelist is the defect rather than the missing entry -
 * `parseCut` accepts six kinds and the third kind will not be the last.
 *
 * **`null` rather than a partial spelling.** A reader that spelled the steps it knew and skipped the rest would rebuild a
 * different cut and then label it with this artifact's name, which is worse than refusing: the caller can print the kind it
 * could not spell and a person can decide, but a silently shortened cut is a number nobody can trace.
 */
export function cutFromSteps(steps) {
  if (!Array.isArray(steps)) return null;
  if (steps.length === 0) return 'no rule';
  const tokens = [];
  for (const step of steps) {
    const kind = step?.kind;
    if (kind === 'gate') {
      tokens.push('gate');
    } else if (kind === 'require-grounded') {
      // **The exemption is spelled, not indented**: `require:grounded`, `require:grounded-except-<categories>`,
      // `require:grounded-except-lane-<lanes>`, and both lists as `require:grounded-except-<categories>-lanes-<lanes>`.
      // A table row that scoped the step can be rebuilt from its own label, and an exemption list that was empty is a
      // list the artifact failed to write - the spelling refuses it rather than printing a step that exempts nothing.
      //
      // **The two taxonomies are distinguishable by a word and not by position**, because the label is read by people:
      // `except lane architecture` says which field the name came from, where a bare `except architecture` is the
      // sentence §271 found to be ambiguous. A category whose own name begins with `lane-` cannot be spelled alone in the
      // category form - the lane form would claim it - so this function refuses it; with both lists present the `-lanes-`
      // separator disambiguates it and the spelling is accepted.
      const categories = (Array.isArray(step.except) ? step.except : [])
        .map((entry) => String(entry).trim())
        .filter((entry) => entry.length > 0);
      const lanes = (Array.isArray(step.exceptLanes) ? step.exceptLanes : [])
        .map((entry) => String(entry).trim())
        .filter((entry) => entry.length > 0);
      if (step.except === undefined && step.exceptLanes === undefined) {
        tokens.push('require:grounded');
      } else if (lanes.length === 0) {
        if (categories.length === 0) return null;
        if (categories.some((entry) => entry.startsWith('lane-') || entry.includes('-lanes-')))
          return null;
        tokens.push(`require:grounded-except-${categories.join(',')}`);
      } else if (categories.length === 0) {
        tokens.push(`require:grounded-except-lane-${lanes.join(',')}`);
      } else {
        if (categories.some((entry) => entry.includes('-lanes-'))) return null;
        tokens.push(`require:grounded-except-${categories.join(',')}-lanes-${lanes.join(',')}`);
      }
    } else if (kind === 'drop' || kind === 'keep-category') {
      const categories = (Array.isArray(step.categories) ? step.categories : [])
        .map((category) => String(category).trim())
        .filter((category) => category.length > 0);
      // **An empty list is not a spelling of "drop nothing"**, it is a list the artifact failed to write.
      if (categories.length === 0) return null;
      tokens.push(`${kind}:${categories.join(',')}`);
    } else if (kind === 'drop-path-class') {
      const classes = (Array.isArray(step.classes) ? step.classes : [])
        .map((entry) => String(entry).trim())
        .filter((entry) => entry.length > 0);
      if (classes.length === 0) return null;
      tokens.push(`drop-path:${classes.join(',')}`);
    } else if (kind === 'require-agreement') {
      if (!Number.isInteger(step.min) || step.min < 2) return null;
      tokens.push(`require:agreement-${step.min}`);
    } else if (kind === 'budget') {
      if (!Number.isInteger(step.k) || step.k < 1) return null;
      tokens.push(`budget:${step.k}`);
    } else if (kind === 'quota') {
      const categories = (Array.isArray(step.categories) ? step.categories : [])
        .map((category) => String(category).trim())
        .filter((category) => category.length > 0);
      if (categories.length === 0 || !Number.isInteger(step.k) || step.k < 0) return null;
      tokens.push(`quota:${categories.join(',')}=${step.k}`);
    } else {
      return null;
    }
  }
  return tokens.join('+');
}

/** The step kinds `cutFromSteps` can spell, for the caller that has to name the one it could not. */
export const SPELLABLE_CUT_KINDS = Object.freeze([
  'gate',
  'require-grounded',
  'require-agreement',
  'drop',
  'keep-category',
  'drop-path-class',
  'budget',
  'quota',
]);

/**
 * **The cuts the campaign has a hypothesis about, in the order a reader should meet them.**
 *
 * `as shipped` first because it is the figure in every published table, and `no rule` second because **a cut that has
 * never been compared against no cut is a cut nobody has priced** - which was true of the actionability gate for
 * several iterations, and is why this list starts with the two extremes rather than with the candidates.
 *
 * The rest are the registered profile floor's own categories and the budgets the artifact already reports a curve for,
 * so every row here is a row some sentence in `EVAL-CONTRACT.md` can point at.
 */
export function registeredCuts(budgets = [6, 8, 10, 12, 13, 14, 16, 20, 24]) {
  const cuts = [
    { steps: [{ kind: 'gate' }] },
    { steps: [] },
    { steps: [{ kind: 'drop', categories: ['test'] }] },
    { steps: [{ kind: 'drop', categories: ['test', 'architecture'] }] },
    { steps: [{ kind: 'drop', categories: ['test', 'architecture', 'style'] }] },
  ];
  for (const budget of budgets) {
    cuts.push({
      steps: [
        { kind: 'drop', categories: ['test'] },
        { kind: 'budget', k: budget },
      ],
    });
    // **And the same cut with §106's path step**, because the shipped policy is this pair and a table that priced the
    // policy without one of its steps would be pricing a reviewer nobody runs.
    cuts.push({
      steps: [
        { kind: 'drop', categories: ['test'] },
        { kind: 'drop-path-class', classes: ['test'] },
        { kind: 'budget', k: budget },
      ],
    });
    // **And since §277 the shipped policy is this triplet**, for the same reason one level up: a table registered before the
    // confirmation can price the preset it shipped but not the default it now is, and `the shipped point is a row of the
    // table that prices it` would fail with no row to point at. The row is registered for every budget, not only twelve, so
    // a dispatch at another budget is still a row.
    cuts.push({
      steps: [
        { kind: 'drop', categories: ['test'] },
        { kind: 'drop-path-class', classes: ['test'] },
        { kind: 'require-grounded', except: ['architecture'] },
        { kind: 'budget', k: budget },
      ],
    });
    cuts.push({ steps: [{ kind: 'budget', k: budget }] });
  }
  return cuts;
}

/**
 * **The registered cuts, scored, as rows an artifact can carry.**
 *
 * The CLI prints this table and the benchmark writes it into the artifact, from one implementation, because **two
 * implementations of one table is two tables** - and the artifact's copy is the one a reader will find first, weeks
 * later, with no CLI beside it.
 *
 * Each row carries its own `steps` and not only its label: **a label is a name for a rule and the steps are the rule**,
 * so a reader who disagrees with a row can re-apply it to the same `rankedFindings` and get either the same number or a
 * bug, with no reading of prose in between.
 */
export function operatingPointTable(findings, goldens, budgets) {
  return registeredCuts(budgets).map(({ steps }) => ({
    cut: describeCut(steps),
    steps,
    ...score(applyCut(findings, steps), (finding) => finding?.['matchedGoldens'] ?? [], goldens),
  }));
}

/**
 * **A name list from the comma-separated argument of one token**, trimmed, with the empty entries dropped.
 *
 * The empty string is dropped rather than kept because it is the one value a comparison must never match: a finding whose
 * category nobody recorded carries `''`, and a list that kept a blank would exempt it from every step that named one.
 */
function splitNames(text) {
  return String(text ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
}

/**
 * **A cut written the way a person writes it**, so a frozen rule can be named in a workflow input and applied to an
 * artifact months later without the reader having to reconstruct it from a table.
 *
 * `drop:test,architecture` · `keep-category:bug,security` · `gate` · `budget:12` · `drop:test+budget:12`
 *
 * The separator inside a category list is a comma and the separator between steps is a plus, because **a cut whose
 * spelling could be read two ways is a cut two readers can disagree about** - and the disagreement would be about the
 * rule rather than about the number, which is the harder one to notice.
 */
export function parseCut(text) {
  const trimmed = String(text ?? '').trim();
  if (trimmed === '' || trimmed === 'all' || trimmed === 'no rule') return [];
  return trimmed.split('+').map((token) => {
    const [kind, argument = ''] = token.trim().split(':');
    if (kind === 'gate') return { kind: 'gate' };
    // `require:grounded` is the spelling a person types; the step's own name is what `describeCut` prints.
    if (kind === 'require') {
      const named = argument.trim();
      if (named === 'grounded') return { kind: 'require-grounded' };
      if (named.startsWith('agreement-')) {
        const min = Number(named.slice('agreement-'.length));
        if (!Number.isInteger(min) || min < 2)
          throw new Error(`"${token}" does not name an agreement minimum of at least 2`);
        return { kind: 'require-agreement', min };
      }
      // **`grounded-except-<categories>`**, the scoped form. A bare `grounded-except` exempts nothing and is refused for
      // the same reason an empty `drop` list is: it is a list the writer failed to finish, not a step.
      //
      // **The taxonomy markers are read in the order that cannot lose information**: `-lanes-` first, because it is the
      // only separator inside a token; then the `lane-` prefix, because a name list that begins with it *is* the lane
      // list. A category can be spelled `lane-foo` only in the two-list form, where `-lanes-` has already decided the
      // split - which is why `cutFromSteps` refuses that name in the one-list form rather than emitting it.
      const bothPrefix = 'grounded-except-';
      if (named.startsWith(bothPrefix) && named.includes('-lanes-')) {
        const [namedCategories, namedLanes] = named.slice(bothPrefix.length).split('-lanes-');
        const except = splitNames(namedCategories);
        const exceptLanes = splitNames(namedLanes);
        if (except.length === 0 || exceptLanes.length === 0)
          throw new Error(`"${token}" names an empty list on one side`);
        return { kind: 'require-grounded', except, exceptLanes };
      }
      const lanePrefix = 'grounded-except-lane-';
      if (named.startsWith(lanePrefix)) {
        const exceptLanes = splitNames(named.slice(lanePrefix.length));
        if (exceptLanes.length === 0) throw new Error(`"${token}" names no exempt lane`);
        return { kind: 'require-grounded', exceptLanes };
      }
      const prefix = 'grounded-except-';
      if (named.startsWith(prefix)) {
        const except = splitNames(named.slice(prefix.length));
        if (except.length === 0) throw new Error(`"${token}" names no exempt category`);
        return { kind: 'require-grounded', except };
      }
    }
    if (kind === 'drop' || kind === 'keep-category') {
      const categories = argument
        .split(',')
        .map((category) => category.trim())
        .filter((category) => category.length > 0);
      if (categories.length === 0) throw new Error(`"${token}" names no category`);
      return { kind, categories };
    }
    if (kind === 'quota') {
      // `quota:<categories>=<k>`. **Zero is a legal quota and is not a `budget`**: it is the same cut as `drop`, and a
      // parser that refused it would make the two spellings of one cut two cuts.
      const [named, count] = argument.split('=');
      const categories = String(named ?? '')
        .split(',')
        .map((category) => category.trim())
        .filter((category) => category.length > 0);
      if (categories.length === 0) throw new Error(`"${token}" names no category`);
      // **An empty count is not zero**: `Number('')` is `0`, so a quota with nothing after the `=` would silently be a
      // deletion - the one meaning a typo must never acquire.
      const k = String(count ?? '').trim() === '' ? Number.NaN : Number(count);
      if (!Number.isInteger(k) || k < 0) throw new Error(`"${token}" is not a quota`);
      return { kind: 'quota', categories, k };
    }
    if (kind === 'budget') {
      const k = Number(argument);
      if (!Number.isInteger(k) || k < 1) throw new Error(`"${token}" is not a budget`);
      return { kind: 'budget', k };
    }
    // **`drop-path` rather than `drop-path-class`**, because the spelling a person types should be the short one and the
    // step's own name is what `describeCut` prints; a cut named in a report and a cut parsed from a command line have to
    // be the same cut, and the two spellings differ only where the reader is not looking.
    if (kind === 'drop-path') {
      const classes = argument
        .split(',')
        .map((entry) => entry.trim())
        .filter((entry) => entry.length > 0);
      if (classes.length === 0) throw new Error(`"${token}" names no path class`);
      return { kind: 'drop-path-class', classes };
    }
    throw new Error(`unknown cut step "${token}"`);
  });
}

export const TABLE_HEADER = 'cut                              n   tp       P       R      F1';

/** One line of the table, in the fixed-width shape the artifact's own tables use. */
export function formatRow(label, point, width = 30) {
  return [
    label.padEnd(width),
    String(point.emitted).padStart(5),
    String(point.truePositives).padStart(4),
    point.precision.toFixed(4).padStart(7),
    point.recall.toFixed(4).padStart(7),
    point.f1.toFixed(4).padStart(7),
  ].join(' ');
}
