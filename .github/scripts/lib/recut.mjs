// **The same arithmetic, over a different set of rows, without buying a verdict again.**
//
// `docs/EVAL-CONTRACT.md` §230.4 ends with a promise: the next selection device is priced from one artifact plus a
// script, at ¥0, and only a device that survives that arithmetic is worth a run. This file is the arithmetic.
//
// **It is deliberately not a scorer.** The score is `scoreCorpusFileSemantic` - the corpus's file-level protocol, already
// the one every published figure is quoted under. Re-implementing it here would create the second implementation this
// repository has paid for most often (§226, §229, §230.5). What this file owns is one thing only: **choosing rows**.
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
    for (const pull of emission.pulls) labels.set(pull.pr, pull.findings ?? []);
  }

  return ledger.map((entry) => {
    /**
     * **The version and order are written once, above the rows, and the decoder wants them beside the cells.** The
     * harness stores them at the block level because fifty copies of a constant is a file that can disagree with itself;
     * the merge here is the reader's job, and it is done in one place so a row that carries its own version still wins.
     */
    const row = { version: declared?.version, order: declared?.order, ...entry };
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
    const recorded = labels.get(pr);
    return {
      pr,
      // **`labelled` is a property of the pull request, not of a row.** A pull request whose labels are missing cannot
      // answer a field question for *any* of its rows, and a partial label set would answer it for some.
      labelled: Array.isArray(recorded) && recorded.length === findings,
      findings: Array.from({ length: findings }, (_, at) => rowFrom(recorded?.[at])),
      // **Goldens keep their count and lose their paths**, because the artifact records the count. An empty path is the
      // corpus's `noPath` population, which is how the published figure already counts goldens whose path was not kept.
      goldens: Array.from({ length: goldens }, () => ({ path: '' })),
      matches: matchesFromVerdictLedger({ findings, goldens, verdicts }),
    };
  });
}

/** Whether every row of every pull request carries `field`. */
function hasField(table, field) {
  return table.every((pull) => pull.labelled && pull.findings.every((row) => field in row));
}

/** The rule ids this file implements. Anything else is refused rather than defaulted. */
const KNOWN_RULES = new Set(['all-emission', 'identity', 'only-in-diff', 'cap', 'drop-path-class']);

/**
 * **The indices a rule keeps, per pull request.**
 *
 * Each rule returns a `Set` so the subset is applied in one pass and in the reviewer's own order: the precision walk is
 * defined over emission order, and a rule that returned a sorted list would score a reviewer who reordered their
 * comments.
 */
function keptIndices(pull, rule, classifier) {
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
        if (rule.id === 'drop-path-class' && classifier(row.path) !== rule.pathClass)
          indices.add(at);
      }
      return indices;
    case 'cap': {
      const limit = rule.k === 0 ? pull.findings.length : Math.min(rule.k, pull.findings.length);
      for (let at = 0; at < limit; at += 1) indices.add(at);
      return indices;
    }
    default:
      throw new RetableRefusal(RECUT_REFUSALS.UNKNOWN_RULE, `unknown rule ${String(rule.id)}`);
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
      'the only-in-diff rule reads `inDiff`, which this artifact did not record; a v1 emission record has no coordinates',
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
  const pulls = table.map((pull) => {
    const keep = keptIndices(pull, rule, classifier);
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
