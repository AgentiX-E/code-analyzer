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
  let goldens = 0;
  let credited = 0;
  for (const pull of rows) {
    const comments = corpusByUrl.get(pull)?.comments ?? [];
    const claimed = claimedByPull.get(pull) ?? new Set();
    const findings = findingsByPull.get(pull) ?? [];
    for (let index = 0; index < comments.length; index += 1) {
      goldens += 1;
      if (claimed.has(index)) {
        credited += 1;
        continue;
      }
      const comment = comments[index];
      const line = lineOf(comment);
      const path = String(comment?.path ?? '');
      const onPath = findings.filter((finding) => String(finding?.path ?? '') === path);
      const atLine = onPath.filter((finding) => covers(finding, line));
      const reach =
        atLine.length > 0 ? REACH.atLine : onPath.length > 0 ? REACH.elsewhere : REACH.none;
      absent.push({
        key: `${pull}#${String(index)}`,
        pull,
        index,
        reach,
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

  return {
    version: 'aacr-absent-anatomy-v1',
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
  const { rowSet, byReach, byContext, byCategory, byReachAndContext, byReachAndCategory, sample } =
    reading;
  if (reading.version !== 'aacr-absent-anatomy-v1')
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

  return (
    `absent anatomy green: ${String(rowSet.absent)} absent of ${String(rowSet.goldens)} goldens on ` +
    `${String(rowSet.pullRequests)} rows; at-line ${String(reach.get(REACH.atLine))}, ` +
    `elsewhere-on-file ${String(reach.get(REACH.elsewhere))}, ` +
    `no-finding-on-file ${String(reach.get(REACH.none))}; ${String(count)} of ${String(of)} read make the same claim ` +
    `(${low.toFixed(4)} to ${high.toFixed(4)})`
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
