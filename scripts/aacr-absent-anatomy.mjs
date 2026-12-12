// @code-analyzer — Where the 645 absent reference comments actually are, and which of them a comment can still earn
//
// **The pool's own split is `463 credited + 125 absorbed + 110 cut away + 645 absent`, and the 645 has never been
// described.** §266 named the other three and left this one as a number, on the ground that it is the only bucket that
// needs a model. That is true of *fixing* it and false of *sizing* it: the pool carries the finding list, the corpus
// carries every reference comment's path, line and context level, and the verdict table carries which goldens were
// credited - so **"where does an absent golden sit relative to what we wrote" is a join over three committed files.**
//
// **Three places, and they need three different devices.**
//
// 1. **`at-line`** - a finding of ours covers the reference comment's line (or within three of it) and the judge did not
//    credit it. **A comment is already at that line**; nothing about generation is missing, and a device that emits more
//    comments cannot help unless it says something else at the same place.
// 2. **`elsewhere-on-file`** - we commented on that file, at another line. A new comment at *that* line is a new comment,
//    so a credit is available there; the device is placement, not volume.
// 3. **`no-finding-on-file`** - no finding on that path at all. This is the only bucket that is a generation gap in the
//    ordinary sense.
//
// **The distribution is the finding, and it inverts the campaign's assumption.** 418 of 645 sit at a line we already
// comment on (64.8 %), 171 on the same file (26.5 %), and **56 on a file we never touched (8.7 %)**. Every device this
// repository has built to raise recall - the fold, the unfold, the remarks lane, the reach lane, the budget sweep - was
// aimed at generating or keeping more comments. **The bucket that needs more comments is the smallest one.**
//
// **And the 418 is not a wording problem, which had to be measured rather than assumed.** The four committed artifacts
// cannot say whether our comment at that line makes the same claim in other words (a judge loss) or a different claim (a
// producer loss), so `benchmarks/aacr/absent-sample-labels.json` reads a stratified sample of forty by hand. **One of the
// forty makes the same claim; thirty-nine make another.** The families say which other: twenty are defects, fourteen are
// mechanical conventions (rename, annotate, hoist, include, simplify), four ask for a comment, two are performance. **So
// the loss is a producer gap with a shape, not a phrasing gap with a knob.**
//
// **What the shape implies, and why it is not this file's verdict.** `emission-policy.ts` already records that dropping
// the remark categories costs AACR `36.51 → 31.29` and gains Martian `27.57 → 30.17`: *the two corpora disagree by ten
// points about whether remarks are a device or a defect*, because AACR's answer key is made of reviewer remarks and
// Martian's is made of defects. The sample puts a number on the same disagreement from the other side - **half of the
// at-line loss is convention work no producer of ours attempts** - which is a fact a product decides about, not a fact
// that decides the product. This file publishes the split; the policy choice is §267.6's, and it is a choice.
//
// **What it cannot do.** It cannot tell whether a convention remark, if we wrote it, would be credited: §53 measured a
// lane that writes them at `+0.22` F1 on a hundred rows, inside the instrument's own noise, and §101 measured a lane that
// reads the whole file as *the supply worked and the corpus could not consume it*. **Those two dispatches are the
// reason this file stops at the split** rather than registering a third lane on the strength of a description.

import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/** How many reference comments the hand-read sample holds, and how it is stratified. **Frozen, and checked.** */
export const SAMPLE_STRATA = Object.freeze([
  Object.freeze({ context: 'Diff Level', size: 14 }),
  Object.freeze({ context: 'File Level', size: 14 }),
  Object.freeze({ context: 'Repo Level', size: 12 }),
]);

/** How far from the reference comment's line one of our findings still counts as *at* it. */
const NEAR_LINES = 3;

/** The three reach classes, spelled once because the artifact, the tests and the prose all quote them. */
export const REACH = Object.freeze({
  atLine: 'at-line',
  elsewhere: 'elsewhere-on-file',
  none: 'no-finding-on-file',
});

/** The families a producer could be built for. **Not the corpus's categories**, which file two of these together. */
export const FAMILIES = Object.freeze(['docs', 'convention', 'defect', 'performance', 'security']);

/** The two readings `relation` can take: the same claim in other words, or another claim. */
export const RELATIONS = Object.freeze(['same', 'different']);

/**
 * **The languages this product says it supports first, and the axis the next device has to be aimed along.**
 *
 * §268 closed the cut axis: no cut of the verdicts a run already bought is admissible, so the remaining loss is emission.
 * Emission has a shape the placement axis cannot express - *what to read* - and the only property of a reference comment
 * that says what to read is the language of the file it sits in. **This is the list `README.md` promises**, in the order
 * it promises it, so a later round cannot aim at a language the product does not claim.
 */
export const PRIORITY_LANGUAGES = Object.freeze([
  'java',
  'javascript',
  'typescript',
  'python',
  'groovy',
  'xml',
  'yaml',
  'json',
  'kotlin',
  'swift',
  'arkts',
]);

/**
 * **One file extension, one language - and the extensions that cannot be read from the extension alone.**
 *
 * A header is the only ambiguous case in the corpus and it is a real one: FreeCAD's `.h` files are C++ and SDL's are C.
 * Guessing from the extension would put 48 headers in one camp and be wrong about a third of them, so a header resolves
 * through **its own pull request's other files** - see `languageOf` - and a header whose pull request names no other
 * C-family file is a header this file refuses rather than places.
 */
const EXTENSION_LANGUAGE = Object.freeze({
  '.ts': 'typescript',
  '.tsx': 'typescript',
  '.mts': 'typescript',
  '.cts': 'typescript',
  '.js': 'javascript',
  '.jsx': 'javascript',
  '.mjs': 'javascript',
  '.cjs': 'javascript',
  '.java': 'java',
  '.py': 'python',
  '.pyi': 'python',
  '.groovy': 'groovy',
  '.gradle': 'groovy',
  '.kt': 'kotlin',
  '.kts': 'kotlin',
  '.swift': 'swift',
  '.ets': 'arkts',
  '.xml': 'xml',
  '.yml': 'yaml',
  '.yaml': 'yaml',
  '.json': 'json',
  '.cpp': 'cpp',
  '.cc': 'cpp',
  '.cxx': 'cpp',
  '.hpp': 'cpp',
  '.c': 'c',
  '.go': 'go',
  '.rs': 'rust',
  '.cs': 'csharp',
  '.php': 'php',
  '.phtml': 'php',
  '.rb': 'ruby',
  '.scala': 'scala',
  '.sh': 'shell',
  '.sql': 'sql',
  '.proto': 'protobuf',
  '.md': 'markdown',
  '.mdx': 'markdown',
  '.rst': 'markdown',
  '.svelte': 'svelte',
  '.ipynb': 'notebook',
  '.tcl': 'tcl',
});

/** The headers, which carry no language of their own. */
const HEADER_EXTENSIONS = new Set(['.h', '.hh', '.hpp', '.hxx']);

/** What a file this table cannot name is counted as. **Not `other` in the sense of "not a language"** - in the sense of
 * "this file cannot say", which is a class the tally must be able to show rather than hide in a total. */
export const OTHER_LANGUAGE = '(other)';

const extensionOf = (path) => {
  const normalised = String(path ?? '')
    .replace(/\\/gu, '/')
    .toLowerCase();
  const base = normalised.slice(normalised.lastIndexOf('/') + 1);
  const dot = base.lastIndexOf('.');
  return dot < 0 ? '' : base.slice(dot);
};

/**
 * **Which language a reference comment sits in, resolved from the path and - for a header - from its pull request.**
 *
 * `pullExtensions` is every extension the same pull request's comments carry. A `.h` in a pull request that also touches
 * `.cpp` is a C++ header; in one that touches only `.c` it is a C header. **The refusal is the point**: a header whose
 * pull request names neither is a file this instrument has no basis to place, and a default would put it somewhere and
 * call the placement a measurement.
 */
export function languageOf(path, pullExtensions) {
  const extension = extensionOf(path);
  if (HEADER_EXTENSIONS.has(extension)) {
    for (const candidate of ['.cpp', '.cc', '.cxx', '.hpp', '.hh', '.hxx']) {
      if (pullExtensions.has(candidate)) return 'cpp';
    }
    if (pullExtensions.has('.c')) return 'c';
    throw new Error(
      `the header ${String(path)} sits in a pull request with no other C-family file, so its language is not ` +
        'derivable from the corpus and this instrument will not guess one',
    );
  }
  return EXTENSION_LANGUAGE[extension] ?? OTHER_LANGUAGE;
}

const lineOf = (comment) => comment?.from_line ?? comment?.to_line ?? null;

const covers = (finding, line) => {
  if (line === null) return true;
  const start = Number(finding?.startLine ?? 0);
  const end = Number(finding?.endLine ?? start);
  return (start <= line && end >= line) || Math.abs(start - line) <= NEAR_LINES;
};

/**
 * **The rank that makes the sample reproducible.**
 *
 * A `Math.random` sample would make this artifact a different file every time it ran, and a reviewer would have no way to
 * re-read the rows the tally came from. Hashing the golden's key gives an order that depends on nothing but the key, so
 * the same 40 rows come out of the same three files for anyone who runs it.
 */
const rankOf = (key) => createHash('sha256').update(key).digest('hex');

/**
 * **A proportion with the interval that belongs to it, because 1 in 40 is not 2.5 %.**
 *
 * The Wilson interval is the one to publish here rather than the normal approximation: at one success in forty the
 * normal interval runs through zero and produces a negative lower bound, which is a sentence no reading of forty rows
 * can support. The bounds are what keep the sentence *one of the forty makes the same claim* from becoming *2.5 % of
 * them do*.
 */
export function wilson(successes, total) {
  if (total === 0) return { low: 0, high: 1 };
  const z = 1.959_963_984_540_054;
  const p = successes / total;
  const denominator = 1 + (z * z) / total;
  const centre = p + (z * z) / (2 * total);
  const spread = z * Math.sqrt((p * (1 - p)) / total + (z * z) / (4 * total * total));
  return {
    low: Math.max(0, (centre - spread) / denominator),
    high: Math.min(1, (centre + spread) / denominator),
  };
}

/** Round to four places, which is the precision every reading in this repository is published at. */
const round = (value) => Math.round(value * 10_000) / 10_000;

/**
 * **Which reference comments the run did not earn, and where they sit relative to what it wrote.**
 *
 * The input is three committed files plus the corpus, and the output is a tally - **no model is called, and nothing in
 * the result has a variance on top of it** beyond the one the forty-row reading carries, which is published beside it
 * rather than inside it.
 *
 * `labels` is required rather than optional. A tally of where the absent goldens sit is a fact about the pool; a tally of
 * *what kind* they are is a reading of forty of them, and an artifact that published the second without the first would
 * be publishing an opinion with a count's authority.
 */
export function absentAnatomy({ pool, baseline, corpus, labels }) {
  const recorded = new Set(Object.keys(baseline?.pulls ?? {}));
  const rows = Object.keys(pool?.goldensByPull ?? {})
    .filter((key) => recorded.has(key))
    .sort();

  const corpusByUrl = new Map((corpus?.entries ?? []).map((row) => [row?.githubPrUrl, row]));
  const findingsByPull = new Map();
  const claimedByPull = new Map();
  for (const finding of pool?.rankedFindings ?? []) {
    const pull = String(finding?.pr ?? '');
    if (!findingsByPull.has(pull)) findingsByPull.set(pull, []);
    findingsByPull.get(pull).push(finding);
    if (!claimedByPull.has(pull)) claimedByPull.set(pull, new Set());
    for (const index of finding?.matchedGoldens ?? []) claimedByPull.get(pull).add(Number(index));
  }

  /** Every absent golden, with the reach class and the corpus facts the tally needs. */
  const absent = [];
  /** Every golden, absent or credited, with its language - the denominator the credit rate is taken against. */
  const every = [];
  let goldens = 0;
  let credited = 0;
  for (const pull of rows) {
    const comments = corpusByUrl.get(pull)?.comments ?? [];
    /**
     * **The pull request's own extension set, read before any comment is placed.**
     *
     * A header resolves through its siblings, so the set has to exist before the first placement - and it is built from
     * the whole pull request rather than from the findings, because a reference comment's language is a fact about the
     * answer key and not about what the reviewer happened to read.
     */
    const pullExtensions = new Set(comments.map((comment) => extensionOf(comment?.path)));
    const claimed = claimedByPull.get(pull) ?? new Set();
    const findings = findingsByPull.get(pull) ?? [];
    for (let index = 0; index < comments.length; index += 1) {
      goldens += 1;
      const comment = comments[index];
      const line = lineOf(comment);
      const path = String(comment?.path ?? '');
      const language = languageOf(path, pullExtensions);
      every.push({ pull, index, language });
      if (claimed.has(index)) {
        credited += 1;
        continue;
      }
      const onPath = findings.filter((finding) => String(finding?.path ?? '') === path);
      const atLine = onPath.filter((finding) => covers(finding, line));
      const reach =
        atLine.length > 0 ? REACH.atLine : onPath.length > 0 ? REACH.elsewhere : REACH.none;
      absent.push({
        key: `${pull}#${String(index)}`,
        pull,
        index,
        reach,
        language,
        context: String(comment?.context ?? '(none)'),
        category: String(comment?.category ?? '(none)'),
        note: String(comment?.note ?? ''),
      });
    }
  }

  /**
   * **The sample, drawn by rank and stratified by context level.**
   *
   * Stratified because the three context levels are three different questions - a Diff Level comment can be answered from
   * the hunk, a Repo Level one cannot - and a sample proportional to the pool would be two thirds Diff Level and would
   * say nothing about the third of the loss that lives outside the diff.
   */
  const atLineRows = absent
    .filter((row) => row.reach === REACH.atLine)
    .map((row) => ({ ...row, rank: rankOf(row.key) }));
  const sample = SAMPLE_STRATA.flatMap((stratum) =>
    atLineRows
      .filter((row) => row.context === stratum.context)
      .sort((left, right) => (left.rank < right.rank ? -1 : 1))
      .slice(0, stratum.size),
  );

  const labelByKey = new Map((labels?.labels ?? []).map((label) => [label?.key, label]));
  if (labelByKey.size !== sample.length) {
    throw new Error(
      `the labels cover ${String(labelByKey.size)} keys and the sample holds ${String(sample.length)}; ` +
        'a reading that covers a different set of rows than the one the sampler draws is a reading of another sample',
    );
  }
  const labelled = sample.map((row) => {
    const label = labelByKey.get(row.key);
    if (label === undefined) {
      throw new Error(
        `${row.key} is in the sample and has no label, so the tally would be of the rows somebody got to`,
      );
    }
    if (!FAMILIES.includes(label.family)) {
      throw new Error(
        `${row.key} is labelled ${String(label.family)}, which is not one of ${FAMILIES.join(', ')}`,
      );
    }
    if (!RELATIONS.includes(label.relation)) {
      throw new Error(
        `${row.key} is labelled ${String(label.relation)}, which is not a relation this file reads`,
      );
    }
    return {
      key: row.key,
      language: row.language,
      context: row.context,
      category: row.category,
      family: label.family,
      relation: label.relation,
      /// **The excerpt is capped at 160 characters** so the artifact stays a tally: a reader who wants the whole comment
      /// re-derives it from the corpus, and a reader who wants the gist gets it without a second file open.
      excerpt: row.note.replace(/\s+/gu, ' ').trim().slice(0, 160),
    };
  });

  const tally = (rows_, pick) => {
    const counts = new Map();
    for (const row of rows_) counts.set(pick(row), (counts.get(pick(row)) ?? 0) + 1);
    return [...counts.entries()]
      .map(([name, count]) => ({ name, count, share: round(count / Math.max(rows_.length, 1)) }))
      .sort((left, right) => right.count - left.count || (left.name < right.name ? -1 : 1));
  };

  const familyTally = tally(labelled, (row) => row.family);
  const relationTally = tally(labelled, (row) => row.relation);
  const sameRelation = labelled.filter((row) => row.relation === 'same').length;

  const reachTally = tally(absent, (row) => row.reach);
  const withShare = (entries) =>
    entries.map((entry) => ({
      ...entry,
      shareOfAbsent: round(entry.count / Math.max(absent.length, 1)),
    }));

  /**
   * **The two axes crossed, because a bucket is a device only where the two agree.**
   *
   * A Diff Level golden at a line we already comment on is a producer problem; a Repo Level golden on a file we never
   * touched is a placement problem; and the cross-tab is what stops either from being read as the whole.
   */
  const cross = (left, right) => {
    const counts = new Map();
    for (const row of absent) {
      const name = `${left(row)} | ${right(row)}`;
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    return [...counts.entries()]
      .map(([name, count]) => {
        const [leftName, rightName] = name.split(' | ');
        return {
          reach: leftName,
          axis: rightName,
          count,
          shareOfAbsent: round(count / Math.max(absent.length, 1)),
        };
      })
      .sort((a, b) => b.count - a.count);
  };

  /**
   * **The language axis, which is the only property of a reference comment that says what to read.**
   *
   * Two counters per language rather than one, because the two answer different questions: `goldens` is how much of the
   * answer key lives in that language, and `credited` is how much of it the run earned. **A language with a large
   * `absent` and a small `goldens` is a language we barely read; a language with a large `absent` and a small credit rate
   * is one we read and did not find things in** - and the device that fixes the second is not the device that fixes the
   * first.
   */
  const languageTable = () => {
    const byName = new Map();
    const bucket = (name) => {
      let entry = byName.get(name);
      if (entry === undefined) {
        entry = { name, goldens: 0, credited: 0, absent: 0, atLine: 0, elsewhere: 0, none: 0 };
        byName.set(name, entry);
      }
      return entry;
    };
    for (const row of every) bucket(row.language).goldens += 1;
    for (const row of absent) {
      const entry = bucket(row.language);
      entry.absent += 1;
      if (row.reach === REACH.atLine) entry.atLine += 1;
      else if (row.reach === REACH.elsewhere) entry.elsewhere += 1;
      else entry.none += 1;
    }
    for (const entry of byName.values()) entry.credited = entry.goldens - entry.absent;
    return [...byName.values()]
      .map((entry) => ({
        ...entry,
        creditRate: round(entry.credited / Math.max(entry.goldens, 1)),
        shareOfGoldens: round(entry.goldens / Math.max(goldens, 1)),
        shareOfAbsent: round(entry.absent / Math.max(absent.length, 1)),
        prioritised: PRIORITY_LANGUAGES.includes(entry.name),
      }))
      .sort((left, right) => right.absent - left.absent || left.name.localeCompare(right.name));
  };

  /** How much of the answer key, and how much of the loss, sits in the languages the product promises first. */
  let priorityGoldens = 0;
  let priorityAbsent = 0;
  for (const row of every) if (PRIORITY_LANGUAGES.includes(row.language)) priorityGoldens += 1;
  for (const row of absent) if (PRIORITY_LANGUAGES.includes(row.language)) priorityAbsent += 1;

  return {
    version: 'aacr-absent-anatomy-v2',
    comment: [
      '**Every reference comment this run did not earn, placed against what it wrote.**',
      '',
      'The input is `benchmarks/aacr-pool-196.json` (what the run emitted and what the judge credited),',
      '`benchmarks/aacr/competitor-baseline.json` (which pull requests are in the record) and the corpus (each reference',
      "comment's path, line and context level). **No model is called**: the placement is a join, and the only reading in",
      'the file is the forty-row sample, which publishes its own interval.',
      '',
      `**The split is \`${String(absent.length)}\` absent = ${withShare(reachTally)
        .map((entry) => `\`${String(entry.count)}\` ${entry.name}`)
        .join(
          ' + ',
        )}.** Every device this repository has built to raise recall emits or keeps more comments; the bucket`,
      'that needs one is the smallest of the three.',
      '',
      '**And the largest bucket is a producer gap rather than a phrasing gap**: of forty read by hand, one makes the same',
      'claim as the reference comment in other words and thirty-nine make another one. The families say which other -',
      'half defects, nearly half the mechanical conventions no lane of ours writes.',
      '',
      '**`reach` is what a later device can do**: `at-line` needs a different claim at a place already commented,',
      '`elsewhere-on-file` needs the comment placed at another line of a file already read, and `no-finding-on-file` needs',
      'the file read at all.',
      '',
      '**`byLanguage` is the axis a device has to be aimed along**, because §268 closed the cut axis: no cut of these',
      'verdicts is admissible, so what is left is emission, and emission needs a target. `priority` says how much of the',
      'answer key and how much of the loss sit in the languages the product promises first - **a number that can',
      'contradict the roadmap**, which is the point of publishing it.',
    ],
    rowSet: { pullRequests: rows.length, goldens, credited, absent: absent.length },
    corpus: {
      file: String(corpus?.source ?? ''),
      sha256: String(corpus?.sourceSha256 ?? ''),
      rows: Number(corpus?.rows ?? 0),
    },
    byReach: withShare(reachTally),
    byContext: withShare(tally(absent, (row) => row.context)),
    byCategory: withShare(tally(absent, (row) => row.category)),
    byReachAndContext: cross(
      (row) => row.reach,
      (row) => row.context,
    ),
    byReachAndCategory: cross(
      (row) => row.reach,
      (row) => row.category,
    ),
    byReachAndLanguage: cross(
      (row) => row.reach,
      (row) => row.language,
    ),
    byLanguage: languageTable(),
    priority: {
      languages: [...PRIORITY_LANGUAGES],
      goldens: priorityGoldens,
      absent: priorityAbsent,
      shareOfGoldens: round(priorityGoldens / Math.max(goldens, 1)),
      shareOfAbsent: round(priorityAbsent / Math.max(absent.length, 1)),
      /**
       * **The languages the product promises that this corpus does not test at all.**
       *
       * A priority list is a claim about what the product supports, and a corpus that holds no reference comment in
       * kotlin, swift, groovy or arkTS cannot support or refute that claim. **Naming the gap is the difference between a
       * roadmap and a wish**: four of eleven promised languages are unmeasured here, and the largest single source of
       * loss - C++ - is not on the list at all.
       */
      unrepresented: PRIORITY_LANGUAGES.filter(
        (language) => ![...every].some((row) => row.language === language),
      ),
    },
    sample: {
      size: labelled.length,
      strata: SAMPLE_STRATA.map((stratum) => ({ context: stratum.context, size: stratum.size })),
      drawnBy: 'sha256 of the golden key, ascending, within each context level',
      family: familyTally,
      relation: relationTally,
      sameRelation: {
        count: sameRelation,
        of: labelled.length,
        ...wilson(sameRelation, labelled.length),
      },
      rows: labelled,
    },
  };
}

/**
 * **The identities, asserted where a test can reach them.**
 *
 * §266.6 learned this the expensive way: the operating point's identities lived in a workflow heredoc, a rename left a
 * `ReferenceError` in the one line no test executed, and the job went red *after* every check it ran had passed. **An
 * assertion no test can reach has a typo for a failure mode**, so the same three questions are a function here, the
 * workflow calls `--assert`, and the suite calls it on the committed file and on a tampered copy.
 */
export function assertAnatomy(reading) {
  const {
    rowSet,
    byReach,
    byContext,
    byCategory,
    byReachAndContext,
    byReachAndCategory,
    byReachAndLanguage,
    byLanguage,
    priority,
    sample,
  } = reading;
  if (reading.version !== 'aacr-absent-anatomy-v2')
    throw new Error(
      `the reading says ${String(reading.version)}, which is not this instrument's version`,
    );

  if (rowSet.credited + rowSet.absent !== rowSet.goldens)
    throw new Error(
      `the identity does not close: ${String(rowSet.credited)} credited + ${String(rowSet.absent)} absent is not ` +
        `${String(rowSet.goldens)} goldens, so a reference comment is neither`,
    );

  const reach = new Map(byReach.map((entry) => [entry.name, entry.count]));
  const placed = [...reach.values()].reduce((sum, count) => sum + count, 0);
  if (placed !== rowSet.absent)
    throw new Error(
      'the three placements do not sum to the absent count, so one golden is in two buckets or none',
    );
  for (const name of [REACH.atLine, REACH.elsewhere, REACH.none]) {
    if (!reach.has(name)) throw new Error(`the reach tally has no ${name} bucket`);
  }
  if (
    reach.get(REACH.atLine) < reach.get(REACH.elsewhere) ||
    reach.get(REACH.elsewhere) < reach.get(REACH.none)
  )
    throw new Error(
      'the placements are not ordered at-line > elsewhere-on-file > no-finding-on-file, which is the shape the ' +
        'artifact exists to publish; a later run may invert it, and that inversion has to be a decision and not a drift',
    );

  for (const [label, cross] of [
    ['context', byReachAndContext],
    ['category', byReachAndCategory],
    ['language', byReachAndLanguage],
  ]) {
    const sum = cross.reduce((total, entry) => total + entry.count, 0);
    if (sum !== rowSet.absent)
      throw new Error(
        `the reach x ${String(label)} cross sums to ${String(sum)}, not to ${String(rowSet.absent)}`,
      );
  }
  for (const tally of [byContext, byCategory]) {
    const sum = tally.reduce((total, entry) => total + entry.count, 0);
    if (sum !== rowSet.absent) throw new Error('an axis does not sum to the absent count');
  }

  /**
   * **The language table has two identities, and both are the kind a total hides.**
   *
   * `credited + absent = goldens` per language, because a reference comment is one or the other - and
   * `at-line + elsewhere + none = absent` per language, because the placement axis is a partition of the same rows. A
   * row that satisfied the first and not the second would publish a credit rate and a reach split that describe
   * different sets of comments.
   */
  let languageGoldens = 0;
  let languageAbsent = 0;
  for (const entry of byLanguage) {
    if (entry.credited + entry.absent !== entry.goldens)
      throw new Error(
        `${entry.name} says ${String(entry.credited)} credited + ${String(entry.absent)} absent is not ` +
          `${String(entry.goldens)} goldens`,
      );
    if (entry.atLine + entry.elsewhere + entry.none !== entry.absent)
      throw new Error(
        `${entry.name} places its absent goldens in three buckets that do not sum to them`,
      );
    languageGoldens += entry.goldens;
    languageAbsent += entry.absent;
  }
  if (languageGoldens !== rowSet.goldens || languageAbsent !== rowSet.absent)
    throw new Error(
      'the language table covers a different set of reference comments than the row set, so one of them is a ' +
        'subset presented as the whole',
    );

  let priorityGoldens = 0;
  let priorityAbsent = 0;
  for (const entry of byLanguage) {
    if (entry.prioritised !== PRIORITY_LANGUAGES.includes(entry.name))
      throw new Error(`${entry.name} carries a priority flag its own name denies`);
    if (!entry.prioritised) continue;
    priorityGoldens += entry.goldens;
    priorityAbsent += entry.absent;
  }
  if (priority.goldens !== priorityGoldens || priority.absent !== priorityAbsent)
    throw new Error(
      'the priority summary is not the sum of the prioritised rows, so the roadmap and the table disagree',
    );
  const unrepresented = PRIORITY_LANGUAGES.filter(
    (language) => !byLanguage.some((entry) => entry.name === language),
  );
  if (unrepresented.join(',') !== [...(priority.unrepresented ?? [])].join(','))
    throw new Error(
      'the unrepresented languages the file publishes are not the promised ones the table has no row for',
    );

  if (sample.rows.length !== sample.size)
    throw new Error('the sample publishes a size its own rows deny');
  const strata = sample.strata.reduce((total, stratum) => total + stratum.size, 0);
  if (strata !== sample.size) throw new Error('the strata do not sum to the sample size');
  for (const entry of [...sample.family, ...sample.relation]) {
    if (!Number.isInteger(entry.count) || entry.count < 0)
      throw new Error('a tally carries a count that is not one');
  }
  for (const tally of [sample.family, sample.relation]) {
    const sum = tally.reduce((total, entry) => total + entry.count, 0);
    if (sum !== sample.size) throw new Error('a sample tally does not sum to the sample size');
  }
  for (const row of sample.rows) {
    if (!FAMILIES.includes(row.family))
      throw new Error(`${row.key} carries a family this file does not read`);
    if (!RELATIONS.includes(row.relation))
      throw new Error(`${row.key} carries a relation this file cannot tally`);
  }
  const { count, of, low, high } = sample.sameRelation;
  if (of !== sample.size || count < low * of || count > high * of)
    throw new Error(
      'the same-claim interval does not contain the same-claim count, so the bounds are decoration',
    );

  const worstLanguage = byLanguage[0];
  return (
    `absent anatomy green: ${String(rowSet.absent)} absent of ${String(rowSet.goldens)} goldens on ` +
    `${String(rowSet.pullRequests)} rows; at-line ${String(reach.get(REACH.atLine))}, ` +
    `elsewhere-on-file ${String(reach.get(REACH.elsewhere))}, ` +
    `no-finding-on-file ${String(reach.get(REACH.none))}; ${String(count)} of ${String(of)} read make the same claim ` +
    `(${low.toFixed(4)} to ${high.toFixed(4)}); worst language ${worstLanguage.name} holds ` +
    `${String(worstLanguage.absent)} absent of ${String(worstLanguage.goldens)} goldens; the languages the product ` +
    `promises first hold ${String(priority.absent)} of ${String(rowSet.absent)} absent ` +
    `(${(priority.shareOfAbsent * 100).toFixed(1)} %)`
  );
}

/* ---------------------------------------------------------------------------------------------------------------- */
/* CLI                                                                                                               */
/* ---------------------------------------------------------------------------------------------------------------- */

function argumentsOf(argv) {
  const options = {
    pool: '',
    baseline: '',
    corpus: '',
    labels: '',
    out: '',
    check: '',
    assert: '',
  };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    const value = argv[index + 1] ?? '';
    if (flag === '--pool') options.pool = value;
    else if (flag === '--baseline') options.baseline = value;
    else if (flag === '--corpus') options.corpus = value;
    else if (flag === '--labels') options.labels = value;
    else if (flag === '--out') options.out = value;
    else if (flag === '--check') options.check = value;
    else if (flag === '--assert') options.assert = value;
    else continue;
    index += 1;
  }
  return options;
}

function main(argv) {
  const options = argumentsOf(argv);
  if (
    options.pool === '' ||
    options.baseline === '' ||
    options.corpus === '' ||
    options.labels === ''
  ) {
    process.stderr.write(
      'usage: node scripts/aacr-absent-anatomy.mjs --pool <pool.json> --baseline <record.json> ' +
        '--corpus <corpus-index.json> --labels <labels.json> [--out <file.json>] [--check <file.json>] ' +
        '[--assert <file.json>]\n',
    );
    process.exit(2);
  }

  const corpus = JSON.parse(readFileSync(options.corpus, 'utf8'));
  const labels = JSON.parse(readFileSync(options.labels, 'utf8'));
  /**
   * **The corpus fingerprint is read where the corpus is, not typed into a comment.**
   *
   * The reading is a join over four committed files, and a corpus swapped for another version would move every count in
   * the file without moving a single line of code. Recording the digest beside the tallies is what makes "these numbers
   * are about that corpus" checkable rather than asserted - and it travels with the index, which is the file this reads.
   */
  const reading = absentAnatomy({
    pool: JSON.parse(readFileSync(options.pool, 'utf8')),
    baseline: JSON.parse(readFileSync(options.baseline, 'utf8')),
    corpus,
    labels,
  });
  const rendered = `${JSON.stringify(reading, null, 2)}\n`;

  if (options.out !== '') {
    writeFileSync(options.out, rendered);
    process.stdout.write(`AACR-ABSENT-ANATOMY ${options.out} written\n`);
  }

  if (options.check !== '') {
    const committed = readFileSync(options.check, 'utf8');
    if (committed !== rendered) {
      process.stderr.write(
        `${options.check} is not the recomputation: the committed anatomy and the join over these four files differ, ` +
          'so one of them moved without the others\n',
      );
      process.exit(1);
    }
    process.stdout.write(`${options.check} is the recomputation, byte for byte (idem)\n`);
  }

  if (options.assert !== '') {
    // **Two different questions**: `--check` says the committed bytes are this run's, `--assert` says the bytes are true
    // of each other. A job that ran only the first would pass a file whose counts deny its own headline.
    try {
      process.stdout.write(`${assertAnatomy(JSON.parse(readFileSync(options.assert, 'utf8')))}\n`);
    } catch (error) {
      process.stderr.write(
        `${options.assert} failed its own arithmetic: ${String(error?.message ?? error)}\n`,
      );
      process.exit(1);
    }
  }

  const reach = new Map(reading.byReach.map((entry) => [entry.name, entry.count]));
  process.stdout.write(
    `AACR-ABSENT-ANATOMY ${String(reading.rowSet.absent)} absent of ${String(reading.rowSet.goldens)} goldens on ` +
      `${String(reading.rowSet.pullRequests)} rows: at-line ${String(reach.get(REACH.atLine))}, ` +
      `elsewhere-on-file ${String(reach.get(REACH.elsewhere))}, ` +
      `no-finding-on-file ${String(reach.get(REACH.none))}; of ${String(reading.sample.size)} read, ` +
      `${String(reading.sample.sameRelation.count)} make the same claim and ` +
      `${String(reading.sample.size - reading.sample.sameRelation.count)} another one\n`,
  );
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2));
}
