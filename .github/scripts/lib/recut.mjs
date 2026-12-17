// **The same arithmetic, over a different set of rows, without buying a verdict again.**
//
// `docs/EVAL-CONTRACT.md` §230.4 ends with a promise: the next selection device is priced from one artifact plus a
// script, at ¥0, and only a device that survives that arithmetic is worth a run. This file is the arithmetic.
//
// **It is deliberately not a scorer.** The score is `scoreCorpusFileSemantic` - the corpus's file-level protocol, already
// the one every published figure is quoted under. Re-implementing it here would create the second implementation this
// repository has paid for most often (§226, §229, §230.5). **What this file owns is the arithmetic of *which rows*, and
// nothing about how they are scored.**
//
// That ownership turned out to need three more things, and each of them is the same arithmetic over the same table:
//
//   - `chain`, the artifact's own recorded emission steps replayed through the product's policy. The product ships one
//     rule engine; a re-cut that re-implemented `applyEmissionPolicy` would price a rule nobody runs.
//   - `recordAgrees`, which compares the bitmap the run wrote with the replay of the rule the artifact says it ran. §232
//     keeps both on purpose - the bitmap is what happened, the replay is what the rule says - and **a record without this
//     check can only be re-read, not audited**.
//   - `rowProfile`, the population each recorded fact carries. A precision gap is a question about which rows reach a
//     reference comment, and this is the table that answers it before anyone writes another rule.
//
// **A rule is a predicate over row facts, and a fact the artifact never recorded cannot be assumed.** The failure mode
// being refused is specific and quiet: apply `drop-path-class: test` to an artifact with no row labels, the predicate
// sees no paths, nothing is dropped, and the script reports the full emission under the name of a cut. A plausible
// number about a question the artifact could not answer is worse than a refusal, because a refusal is a step in the
// plan and a wrong number is a step in the wrong direction.
//
// **The classifier is an argument.** The product ships exactly one path classifier (`reviewPathClass`, §106). A re-cut
// carrying its own regex would price a different rule from the one the shipped command applies, and the difference
// would be invisible in a table.

import { decodeVerdictLedger, matchesFromVerdictLedger } from '../aacr-verdict-ledger.mjs';
import { scoreCorpusFileSemantic } from './file-semantic.mjs';

/** Why a re-cut refused. Named, because a caller that cannot tell two refusals apart cannot fix either. */
export const RECUT_REFUSALS = {
  /** The artifact carries no verdict ledger, so it has no rows to re-cut. */
  NO_LEDGER: 'no-ledger',
  /** The ledger exists but a row of it is not a ledger this file understands. */
  UNREADABLE_LEDGER: 'unreadable-ledger',
  /** The rule is a function of a fact this artifact never recorded. */
  NEEDS_FIELD: 'needs-field',
  /** The rule is not one this file implements, and returning the identity instead would be a lie. */
  UNKNOWN_RULE: 'unknown-rule',
  /** A path-class rule was asked for without the classifier that decides classes. */
  NEEDS_CLASSIFIER: 'needs-classifier',
  /**
   * The chain rule was asked for without the policy that applies steps.
   *
   * **A replay with no policy is not a replay.** Substituting "keep everything" would make the check agree with a bitmap
   * that kept everything and disagree with every other one - a verdict about the caller rather than about the record.
   */
  NEEDS_POLICY: 'needs-policy',
  /** The rule is implemented but its argument is not a value it can act on. */
  INVALID_ARGUMENT: 'invalid-argument',
};

/** A refusal with a code, so the CLI can exit non-zero and name the missing thing. */
export class RetableRefusal extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'RetableRefusal';
    this.code = code;
  }
}

/** The row facts a rule may read. `kept` is the rule's own output; the rest are properties of the finding. */
const ROW_FIELDS = ['path', 'startLine', 'endLine', 'inDiff', 'category', 'kept'];

/**
 * **One row, from the labels when they exist and as an unlocated placeholder when they do not.**
 *
 * The placeholder is `{path: ''}` rather than `{path: 'unknown'}` on purpose: `groupByPath` treats an empty path as the
 * corpus's own `noPath` population, which is how the published figure already counts goldens whose path was not stored.
 * Inventing a shared sentinel path would create a group that does not exist in any run.
 */
function rowFrom(label) {
  if (label === undefined) return { path: '' };
  const row = { path: typeof label.path === 'string' ? label.path : '' };
  if (Number.isInteger(label.startLine)) row.startLine = label.startLine;
  if (Number.isInteger(label.endLine)) row.endLine = label.endLine;
  if (typeof label.inDiff === 'boolean') row.inDiff = label.inDiff;
  if (typeof label.category === 'string') row.category = label.category;
  if (typeof label.kept === 'boolean') row.kept = label.kept;
  return row;
}

/**
 * **The artifact as a table of rows the corpus's walk can read.**
 *
 * The ledger is authoritative for *how many* rows and cells each pull request has, because its length was checked at
 * encode time; the emission record is authoritative for *what* each row was. Reading the counts from the labels instead
 * would make the table agree with a record that disagrees with the matrix - the exact mismatch
 * `emissionRecordMismatches` exists to name.
 */
export function retable(artifact) {
  const declared = artifact?.scoring?.verdictLedger;
  const ledger = declared?.file;
  if (!Array.isArray(ledger)) {
    throw new RetableRefusal(
      RECUT_REFUSALS.NO_LEDGER,
      'the artifact carries no scoring.verdictLedger.file, so there are no rows to re-cut; a figure without verdicts has to be re-bought',
    );
  }

  const labels = new Map();
  const emission = artifact?.scoring?.emission;
  if (emission && Array.isArray(emission.pulls)) {
    for (const pull of emission.pulls) labels.set(pull.pr, pull);
  }

  return ledger.map((entry) => {
    /**
     * **The version and order are written once, above the rows, and the decoder wants them beside the cells.** The
     * harness stores them at the block level because fifty copies of a constant is a file that can disagree with itself;
     * the merge here is the reader's job, and it is done in one place so a row that carries its own version still wins.
     */
    // **`declared` is dereferenced above**, where `Array.isArray(declared.file)` is the guard, so the optional chains
    // this line used to carry were branches no artifact could take.
    const row = { version: declared.version, order: declared.order, ...entry };
    const pr = row?.pr ?? null;
    let decoded;
    try {
      decoded = decodeVerdictLedger(row);
    } catch (error) {
      throw new RetableRefusal(
        RECUT_REFUSALS.UNREADABLE_LEDGER,
        `${String(pr)}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    const { findings, goldens, verdicts } = decoded;
    const recorded = labels.get(pr)?.findings;
    /**
     * **A golden is located when the record carried a non-empty path for every one of them.**
     *
     * The protocol refuses a verdict that matches a comment on one file against a reference comment on another, and that
     * refusal needs the golden's path. A record without paths (v2) or with an unlocated golden (the corpus's own
     * `noPath` rows) cannot make it, so the walk banks those verdicts - see `recordAgrees`, which refuses to compare a
     * banked figure with the published one.
     */
    const recordedGoldenPaths = labels.get(pr)?.goldenPaths;
    const goldensLocated =
      Array.isArray(recordedGoldenPaths) &&
      recordedGoldenPaths.length === goldens &&
      recordedGoldenPaths.every((path) => typeof path === 'string' && path !== '');
    return {
      pr,
      // **`labelled` is a property of the pull request, not of a row.** A pull request whose labels are missing cannot
      // answer a field question for *any* of its rows, and a partial label set would answer it for some.
      labelled: Array.isArray(recorded) && recorded.length === findings,
      findings: Array.from({ length: findings }, (_, at) => rowFrom(recorded?.[at])),
      // **Goldens keep their paths when the record carried them** (v3), and fall back to the corpus's `noPath`
      // population when it did not - which is what a v2 record can support, and which `recordAgrees` marks as a
      // non-comparable basis rather than scoring it as though it were the published arithmetic.
      goldens: goldensLocated
        ? recordedGoldenPaths.map((path) => ({ path }))
        : Array.from({ length: goldens }, () => ({ path: '' })),
      goldensLocated,
      matches: matchesFromVerdictLedger({ findings, goldens, verdicts }),
    };
  });
}

/** Whether every row of every pull request carries `field`. */
function hasField(table, field) {
  return table.every((pull) => pull.labelled && pull.findings.every((row) => field in row));
}

/** The rule ids this file implements. Anything else is refused rather than defaulted. */
const KNOWN_RULES = new Set([
  'all-emission',
  'identity',
  'only-in-diff',
  'cap',
  'drop-path-class',
  'chain',
]);

/** The steps the artifact says it ran, refused by name when the artifact did not say. */
function recordedSteps(artifact) {
  const steps = artifact?.emissionRules?.shipped?.steps;
  if (!Array.isArray(steps)) {
    throw new RetableRefusal(
      RECUT_REFUSALS.NEEDS_FIELD,
      'the chain rule reads `emissionRules.shipped.steps`, which this artifact did not record; a replay needs the ' +
        'rule the run says it applied',
    );
  }
  return steps;
}

/**
 * **The indices a rule keeps, per pull request.**
 *
 * Each rule returns a `Set` so the subset is applied in one pass and in the reviewer's own order: the precision walk is
 * defined over emission order, and a rule that returned a sorted list would score a reviewer who reordered their
 * comments.
 */
function keptIndices(pull, rule, options) {
  const indices = new Set();
  switch (rule.id) {
    case 'all-emission':
      for (let at = 0; at < pull.findings.length; at += 1) indices.add(at);
      return indices;
    case 'identity':
    case 'only-in-diff':
    case 'drop-path-class':
      for (let at = 0; at < pull.findings.length; at += 1) {
        const row = pull.findings[at];
        if (rule.id === 'identity' && row.kept === true) indices.add(at);
        if (rule.id === 'only-in-diff' && row.inDiff === true) indices.add(at);
        if (rule.id === 'drop-path-class' && options.classifier(row.path) !== rule.pathClass)
          indices.add(at);
      }
      return indices;
    case 'chain': {
      /**
       * **The product's policy, the artifact's steps, and the rows the record holds.**
       *
       * The item shape is what `applyEmissionPolicy` reads - `path` for the class step, `category` for the category
       * steps, `pr` for the budget - and `entry` carries the row's position so the answer can be turned back into
       * indices. **No `score` is supplied, which makes the budget's sort a stable no-op**: the recorded order is the
       * order the run emitted, so a budget of *k* keeps the first *k* survivors, and a replay that reordered by a score
       * the record does not carry would be pricing a different reviewer.
       */
      const { kept } = options.applyPolicy(
        pull.findings.map((row, at) => ({
          entry: at,
          path: row.path,
          category: row.category,
          // **`String` rather than the raw value**, because the policy groups a budget by this key and `null` and `''`
          // would be two buckets for one pull request.
          pr: String(pull.pr ?? ''),
        })),
        options.steps,
      );
      for (const item of kept) indices.add(item.entry);
      return indices;
    }
    case 'cap': {
      // **A cap of zero is no cap**, which is the value the rule documents and the only reading that does not report an
      // empty review under the name of a cut.
      const limit = rule.k === 0 ? pull.findings.length : Math.min(rule.k, pull.findings.length);
      for (let at = 0; at < limit; at += 1) indices.add(at);
      return indices;
    }
    // **No default.** `recut` admits `KNOWN_RULES` and nothing else before this function is reached, so a default arm
    // would be a branch no artifact could take - and this repository has removed a type member for the same reason
    // (§233.3). A rule added to the set without a case here returns `undefined`, which fails loudly at the first
    // `keep.has`.
  }
}

/**
 * **Score one selection rule over the artifact's own rows.**
 *
 * `classifier` is required only by `drop-path-class`, and its absence is a refusal rather than a default, because the
 * product owns exactly one classifier and a default here would be a second one.
 */
export function recut(artifact, rule, options = {}) {
  if (!rule || !KNOWN_RULES.has(rule.id)) {
    throw new RetableRefusal(
      RECUT_REFUSALS.UNKNOWN_RULE,
      `unknown rule ${JSON.stringify(rule?.id)}; known rules are ${[...KNOWN_RULES].join(', ')}`,
    );
  }

  const table = retable(artifact);

  // **A cap of nothing is not a cap.** `Math.min(undefined, n)` is `NaN`, and a loop bounded by `NaN` runs zero times -
  // which would report an empty review under the name of a cut. The argument is checked rather than coerced.
  if (rule.id === 'cap' && (!Number.isInteger(rule.k) || rule.k < 0)) {
    throw new RetableRefusal(
      RECUT_REFUSALS.INVALID_ARGUMENT,
      `the cap rule needs a non-negative integer k, received ${JSON.stringify(rule.k)}`,
    );
  }

  // **The field the rule reads, checked before any row is walked**, so a refusal cannot depend on which pull request
  // happened to be read first.
  if (rule.id === 'chain') {
    // **A chain of the caller's own steps needs no record of the run's**, which is the whole point: the hypothesis is
    // scored on the same rows and the same verdicts, with one step changed.
    if (rule.steps !== undefined && !Array.isArray(rule.steps)) {
      throw new RetableRefusal(
        RECUT_REFUSALS.INVALID_ARGUMENT,
        `a chain's steps must be an array, received ${JSON.stringify(rule.steps)}`,
      );
    }
    if (rule.steps === undefined) recordedSteps(artifact);
    // **A chain replays rows, so it needs the rows.** A v1 artifact has no emission record and `retable` fills the gaps
    // with unlocated placeholders; replaying a cut over those would keep the first *k* placeholders and report a figure
    // about comments nothing wrote down - the quiet wrong number this module refuses everywhere else.
    if (!table.every((pull) => pull.labelled)) {
      throw new RetableRefusal(
        RECUT_REFUSALS.NEEDS_FIELD,
        'the chain rule reads `scoring.emission`, which this artifact did not record for every pull request; a replay ' +
          'over unlocated placeholder rows is a figure about nothing',
      );
    }
    if (typeof options.applyPolicy !== 'function') {
      throw new RetableRefusal(
        RECUT_REFUSALS.NEEDS_POLICY,
        'the chain rule needs the product policy (`applyEmissionPolicy`); a replay that kept every row would agree ' +
          'with a bitmap that kept every row and disagree with every other one',
      );
    }
  }
  if (rule.id === 'identity' && !hasField(table, 'kept')) {
    throw new RetableRefusal(
      RECUT_REFUSALS.NEEDS_FIELD,
      'the identity rule reads `kept`, which this artifact did not record; the emission record must carry the keep ' +
        'bitmap beside the coordinate (emission record v2)',
    );
  }
  if (rule.id === 'only-in-diff' && !hasField(table, 'inDiff')) {
    throw new RetableRefusal(
      RECUT_REFUSALS.NEEDS_FIELD,
      'the only-in-diff rule reads `inDiff`, which this artifact did not record for every row; a v2 record carries it ' +
        'only where the engine resolved the line against the change',
    );
  }
  if (rule.id === 'drop-path-class') {
    if (!hasField(table, 'path')) {
      throw new RetableRefusal(
        RECUT_REFUSALS.NEEDS_FIELD,
        'the drop-path-class rule reads `path`, which this artifact did not record',
      );
    }
    if (typeof options.pathClass !== 'function') {
      throw new RetableRefusal(
        RECUT_REFUSALS.NEEDS_CLASSIFIER,
        'the drop-path-class rule needs the product classifier (`reviewPathClass`); a second classifier here would ' +
          'price a different rule from the one the command applies',
      );
    }
  }

  const classifier = options.pathClass;
  const applies = {
    classifier,
    applyPolicy: options.applyPolicy,
    // **A caller-supplied chain is a hypothesis; the recorded one is what the run did.** Both go through the product's
    // policy, so a hypothesis is priced by the same five-step engine that posts the comments.
    steps:
      rule.id === 'chain'
        ? Array.isArray(rule.steps)
          ? rule.steps
          : recordedSteps(artifact)
        : undefined,
  };
  const pulls = table.map((pull) => {
    const keep = keptIndices(pull, rule, applies);
    return {
      pr: pull.pr,
      findings: pull.findings.filter((_, at) => keep.has(at)),
      goldens: pull.goldens,
      matches: pull.matches.filter((_, at) => keep.has(at)),
    };
  });

  return { rule: rule.id, ...scoreCorpusFileSemantic({ pulls }) };
}

/**
 * **Every rule that can be scored on this artifact, and the refusals for the ones that cannot.**
 *
 * A caller that has to try rules one at a time to find out which the artifact supports will stop trying, and the
 * refusals are the interesting half: they say which fact the next run has to record.
 */
export function priceEveryRule(artifact, options = {}) {
  const rules = [
    { id: 'all-emission' },
    { id: 'cap', k: 12 },
    { id: 'identity' },
    { id: 'chain' },
    { id: 'only-in-diff' },
  ];
  if (typeof options.pathClass === 'function') {
    rules.push({ id: 'drop-path-class', pathClass: 'test' });
  }
  const scored = [];
  const refused = [];
  for (const rule of rules) {
    try {
      scored.push(recut(artifact, rule, options));
    } catch (error) {
      if (!(error instanceof RetableRefusal)) throw error;
      refused.push({ rule: rule.id, code: error.code, message: error.message });
    }
  }
  return { scored, refused };
}

/** The fields a record would have to carry for every rule above to be scorable. Exported so a plan can name them. */
export const REQUIRED_ROW_FIELDS = ROW_FIELDS;

/** The fields a comparison reads, and the only ones: a rate is a consequence of a count and comparing both is a tautology. */
const COMPARED_FIELDS = ['findings', 'coveredGoldens', 'hitNewGt', 'precision', 'recall', 'f1'];

/** How close two numbers have to be to be the same number. A float division is not an identity. */
const TOLERANCE = 1e-9;

/**
 * **Whether the record can be read against itself.**
 *
 * §232 keeps two facts that should describe the same set of rows - the keep bitmap (`identity`) and the emission steps the
 * run says it applied (`chain`) - and a third that should be their consequence (the published `fileSemantic.our`). **A
 * record holding three statements about one set is a record that can be audited; one holding a single statement can only
 * be believed.** This function is the audit:
 *
 * | comparison | recorded | computed | what a disagreement means |
 * | --- | --- | --- | --- |
 * | `bitmap-vs-replay` | what the run kept | what its own rule keeps | the rule changed after the figure was bought, or the record's rows are not the rows that were scored |
 * | `bitmap-vs-published` | what the run kept | what the artifact publishes | the published figure is about a different set of rows than the one the file carries |
 *
 * **A side that cannot be computed is a refusal and not a pass.** The most expensive version of this defect is a check
 * that silently reports agreement because the thing it compares against was never built.
 */
export function recordAgrees(artifact, options = {}) {
  const refused = [];
  const price = (rule) => {
    try {
      return recut(artifact, rule, options);
    } catch (error) {
      if (!(error instanceof RetableRefusal)) throw error;
      refused.push({ rule: rule.id, code: error.code, message: error.message });
      return null;
    }
  };

  const bitmap = price({ id: 'identity' });
  const replay = price({ id: 'chain' });
  const figure = artifact?.scoring?.fileSemantic?.our;
  const published = figure !== null && typeof figure === 'object' ? figure : null;

  const agreements = [];
  const drift = [];
  const compare = (against, recorded, computed) => {
    let same = true;
    for (const field of COMPARED_FIELDS) {
      const left = recorded?.[field];
      const right = computed?.[field];
      if (typeof left !== 'number' || typeof right !== 'number') continue;
      if (Math.abs(left - right) <= TOLERANCE) continue;
      same = false;
      drift.push({ against, field, recorded: left, computed: right });
    }
    if (same) agreements.push(against);
  };

  if (bitmap !== null && replay !== null) compare('bitmap-vs-replay', bitmap, replay);
  if (bitmap !== null && published !== null) {
    /**
     * **A figure computed over banked cross-file verdicts is not comparable with one that refuses them**, and comparing
     * them would report a 4.4-point precision gap as a drift in the artifact. The record says which it is: v3 carries
     * the goldens' paths, v2 does not.
     */
    const located = retable(artifact).every((pull) => pull.goldensLocated);
    if (located) compare('bitmap-vs-published', bitmap, published);
    else {
      refused.push({
        rule: 'bitmap-vs-published',
        code: RECUT_REFUSALS.NEEDS_FIELD,
        message:
          'the published figure is computed over located goldens and this record does not carry their paths, so the ' +
          'two are not comparable: a re-cut would bank every cross-file verdict (emission record v3 records ' +
          '`goldenPaths`)',
      });
    }
  }

  return { bitmap, replay, published, agreements, drift, refused };
}

/**
 * **Whether a `--check` report is a pass.** A drift is always a failure; a refusal is a failure unless the caller
 * explicitly accepts the one refusal an unlocated legacy record cannot avoid - `bitmap-vs-published` refused with
 * `needs-field` - because a v2 record carries no golden paths by construction (R-226's artifact 47766601703 is kept for
 * the bitmap-vs-replay measurement it proves). Even then the bitmap-vs-replay comparison must have run clean: a
 * refusal about the missing policy, a missing ledger or a malformed row still fails.
 */
export function recordAuditClean(report, { allowUnlocatedPublished = false } = {}) {
  if (report.drift.length > 0) return false;
  return report.refused.every(
    (refusal) =>
      allowUnlocatedPublished &&
      refusal.rule === 'bitmap-vs-published' &&
      refusal.code === RECUT_REFUSALS.NEEDS_FIELD,
  );
}

/** One value's population: how many rows carry it, how many of them reached anything, and how many goldens that is. */
function emptyGroup(value) {
  return { value, rows: 0, reaching: 0, goldens: new Set(), hitRate: 0 };
}

/**
 * **Which population each recorded fact carries.**
 *
 * The precision gap this project is closing is a statement about *rows*: 408 comments reach 84 reference comments and the
 * other 327 reach nothing, so the next rule has to be a statement about which rows to drop. **This function is the table
 * that statement is read from** - rows per value of each recorded fact, and how many of those rows the judge found
 * addressing at least one reference comment of their file.
 *
 * **`reaching` is not a precision and `hitRate` is not the figure the corpus publishes.** The corpus's precision walk is
 * greedy: the second row to reach a reference comment already covered is a duplicate and counts against us, so a group
 * whose every row reaches something would still score below its `hitRate` once two of them point at one reference. The
 * number is an **upper bound on what keeping that group alone would buy**, and it is labelled as one rather than being
 * called precision.
 *
 * **A fact the record does not carry is omitted, not filled in.** A v1 artifact has no `category`, and reporting its rows
 * under a value named `(unknown)` would put them in a population that was never measured.
 */
export function rowProfile(artifact, options = {}) {
  const table = retable(artifact);
  const recordsCategory = hasField(table, 'category');
  const recordsInDiff = hasField(table, 'inDiff');
  const classifies = hasField(table, 'path') && typeof options.pathClass === 'function';

  const missing = [];
  if (!recordsCategory) missing.push('category');
  if (!recordsInDiff) missing.push('inDiff');
  if (!classifies) missing.push('pathClass');

  const groups = { category: new Map(), pathClass: new Map(), inDiff: new Map() };
  let rows = 0;
  let reaching = 0;

  for (const pull of table) {
    pull.findings.forEach((row, at) => {
      rows += 1;
      const matched = pull.matches[at] ?? [];
      const reached = matched.length > 0;
      if (reached) reaching += 1;

      const keys = [];
      if (recordsCategory) keys.push(['category', String(row.category)]);
      if (recordsInDiff) keys.push(['inDiff', row.inDiff === true ? 'in-diff' : 'not-in-diff']);
      if (classifies) keys.push(['pathClass', String(options.pathClass(row.path))]);

      for (const [field, value] of keys) {
        const bucket = groups[field];
        const group = bucket.get(value) ?? emptyGroup(value);
        group.rows += 1;
        if (reached) group.reaching += 1;
        // **A golden's index is local to the walk that scored it**, so two pull requests' first golden are two goldens
        // and a set of bare indices would collapse them into one.
        for (const golden of matched) group.goldens.add(`${String(pull.pr)}#${String(golden)}`);
        bucket.set(value, group);
      }
    });
  }

  const finish = (bucket) => {
    const values = [...bucket.values()]
      .map((group) => ({
        value: group.value,
        rows: group.rows,
        reaching: group.reaching,
        goldens: group.goldens.size,
        // **No zero guard, because a group exists only once it holds a row.** The divisor is at least one by
        // construction; a `rows === 0 ? 0 :` here would be a branch no artifact could take.
        hitRate: group.reaching / group.rows,
      }))
      // **Largest population first, then by value**, so two reads of the same artifact print the same table.
      .sort((left, right) => right.rows - left.rows || left.value.localeCompare(right.value));
    return values;
  };

  return {
    rows,
    reaching,
    groups: {
      category: finish(groups.category),
      pathClass: finish(groups.pathClass),
      inDiff: finish(groups.inDiff),
    },
    missing,
  };
}
