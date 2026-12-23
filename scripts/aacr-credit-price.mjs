#!/usr/bin/env node
// @code-analyzer — What a credit-raising device has to convert before the promotion rule would accept it
//
// **The queue after R-324 carries one product question, and it has always been stated as a sentence rather than as a
// bar**: 676 of the 1,406 reference comments the shipped cut touches are not credited, 430 of them sit on a line the
// run already comments on, and a device is supposed to earn some of them back. **"Some" is not a number a device can
// be built against.** `packages/intelligence/config/promotion-rule.json` already says what a challenger must clear -
// `pullRequestArm.f1` by at least `0.0281` - and `2·TP/(C+G)` says what one credited reference comment is worth, so
// the question *how many of the absent goldens must a device convert, and at what comment cost* is arithmetic over
// three committed files.
//
// **The answer has two halves and the second is the one that shapes a device.**
//
// 1. **A device that folds its claims into comments already emitted costs no comments**, so every credit is pure gain:
//    34 credits clear the bar at 990 comments - 5.03 % of the 676 absent goldens.
// 2. **A device that writes one extra comment per absent golden pays for each one in the denominator.** At one comment
//    per at-line absent golden it writes 430 comments and has to convert 128 of them (29.77 %) just to reach the bar -
//    almost six times the conversion a fold needs, because the comments it adds are counted whether they credit or
//    not.
//
// **What this instrument is not.** It does not say a device can convert any of them: the 40-row sample (§267) read
// 1 same claim in 38 re-readable rows and 39 different, so the bar is a distance and the conversion is a build. It
// prices the destination; it does not build the road. The verdicts are fixed, so nothing computed here can be paid for
// with another cut.

import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const OPERATING_POINT_PATH = 'benchmarks/aacr-pool-operating-point.json';
export const ANATOMY_PATH = 'benchmarks/aacr-absent-anatomy.json';
export const RULE_PATH = 'packages/intelligence/config/promotion-rule.json';
export const READING_VERSION = 'aacr-credit-price-v1';

const rate = (value) => Math.round(value * 10_000) / 10_000;

/** The rule, flattened to the four things this reading cites. */
function barFrom(rule) {
  const minimumDelta = Number(rule?.minimumDelta);
  const guards = rule?.guards ?? {};
  const sample = rule?.minimumSample ?? {};
  if (!Number.isFinite(minimumDelta) || minimumDelta < 0)
    throw new Error(
      'the promotion rule has no minimumDelta, so no credit bar can be computed against it',
    );
  for (const key of ['precision', 'recall']) {
    if (!Number.isFinite(Number(guards[key])))
      throw new Error(`the promotion rule has no ${key} floor`);
  }
  for (const key of ['pullRequests', 'goldens']) {
    if (!Number.isInteger(sample[key]) || sample[key] < 1)
      throw new Error(`the promotion rule has no minimum sample of ${key}`);
  }
  return {
    version: Number(rule?.version ?? 0),
    metric: String(rule?.metric ?? ''),
    primary: String(rule?.primary ?? ''),
    minimumDelta,
    guards: { precision: Number(guards.precision), recall: Number(guards.recall) },
    minimumSample: { pullRequests: Number(sample.pullRequests), goldens: Number(sample.goldens) },
  };
}

/** The anatomy's reach tally, keyed by reach name, with the absent total checked against the rows. */
function reachesFrom(anatomy, goldens) {
  const byReach = Array.isArray(anatomy?.byReach) ? anatomy.byReach : [];
  if (byReach.length === 0) throw new Error('the absent anatomy holds no byReach table');
  const rowSet = anatomy?.rowSet ?? {};
  if (Number(rowSet.goldens ?? 0) !== goldens)
    throw new Error(
      `the anatomy describes ${String(rowSet.goldens ?? 0)} goldens and the operating point ${String(goldens)}, ` +
        'so the two files are not about one pool',
    );
  const absent = Number(rowSet.absent ?? 0);
  if (!Number.isInteger(absent) || absent < 0)
    throw new Error('the absent anatomy has no integer absent count');
  const reaches = byReach.map((row) => ({
    name: String(row?.name ?? ''),
    count: Number(row?.count ?? 0),
  }));
  if (reaches.some((row) => row.name === '' || !Number.isInteger(row.count) || row.count < 0))
    throw new Error('the absent anatomy has a reach row with no name or no integer count');
  const sum = reaches.reduce((total, row) => total + row.count, 0);
  if (sum !== absent)
    throw new Error(
      `the reach counts sum to ${String(sum)} and the anatomy says ${String(absent)} are absent`,
    );
  return { absent, reaches };
}

/**
 * **One shape of credit-raising device, priced at the promotion rule's bar.**
 *
 * `extraComments` is what the shape writes beyond the comments the run already emits; `creditsRequired` is the
 * smallest credited count that reaches `target` at that comment count (`2·TP/(C+G)` solved for `TP`). `creditsAvailable`
 * is the population it draws credits from, and `reachable` says whether the required count fits inside it at all.
 */
function priceShape({
  label,
  reach,
  extraComments,
  creditsAvailable,
  incumbent,
  goldens,
  target,
  absent,
}) {
  const emittedAfter = incumbent.emitted + extraComments;
  // **Integer arithmetic on the four-decimal target**, because `0.54 * 1800 / 2` rounds to `486.00000000000006`
  // in binary floating point and `Math.ceil` would turn a exact boundary into one more credit.
  const creditsRequired = Math.max(
    0,
    Math.ceil((Math.round(target * 10_000) * (emittedAfter + goldens)) / 20_000) - incumbent.tp,
  );
  const shareOfAvailable = rate(creditsRequired / Math.max(creditsAvailable, 1));
  return {
    label,
    reach,
    extraComments,
    commentsAfter: emittedAfter,
    creditsRequired,
    creditsAvailable,
    shareOfAvailable,
    shareOfAbsent: rate(creditsRequired / Math.max(absent, 1)),
    creditsPerExtraComment: extraComments === 0 ? null : rate(creditsRequired / extraComments),
    reachable: creditsRequired <= creditsAvailable,
  };
}

/**
 * **The bar every credit-raising device has to clear, priced in the unit a device is built in: credits.**
 *
 * Throws rather than returning a reading with no incumbent, no reaches, or a target that is not the bar added to the
 * shipped F1 - a file answering a question it could not compute is worse than one that exits.
 */
export function creditPrice({ operatingPoint, anatomy, rule }) {
  const bar = barFrom(rule);
  const shipped = operatingPoint?.shipped;
  const rowSet = operatingPoint?.rowSet ?? {};
  if (shipped === undefined || typeof shipped?.cut !== 'string')
    throw new Error(
      'the operating point has no shipped cut, so there is no incumbent to measure from',
    );

  const goldens = Number(rowSet.goldens ?? 0);
  if (!Number.isInteger(goldens) || goldens < 1)
    throw new Error('the operating point holds no goldens, so there is no denominator');
  const emitted = Number(shipped.emitted ?? 0);
  const tp = Number(shipped.tp ?? 0);
  if (!Number.isInteger(emitted) || !Number.isInteger(tp))
    throw new Error('the shipped cut has no integer comment or credit count');
  if (tp > emitted) throw new Error('the shipped cut credits more goldens than it emits comments');

  const incumbent = {
    cut: String(shipped.cut),
    emitted,
    tp,
    precision: rate(Number(shipped.precision ?? 0)),
    recall: rate(Number(shipped.recall ?? 0)),
    f1: rate(Number(shipped.f1 ?? 0)),
  };
  const target = rate(incumbent.f1 + bar.minimumDelta);
  const { absent, reaches } = reachesFrom(anatomy, goldens);
  if (absent === 0)
    throw new Error('the anatomy says every golden is credited, so there is nothing to price');

  const samplesSufficient =
    Number(rowSet.pullRequests ?? 0) >= bar.minimumSample.pullRequests &&
    goldens >= bar.minimumSample.goldens;

  const shapes = [
    priceShape({
      label: 'fold',
      reach: 'existing comments',
      extraComments: 0,
      creditsAvailable: absent,
      incumbent,
      goldens,
      target,
      absent,
    }),
    ...reaches.map((reach) =>
      priceShape({
        label: `one-comment-per-${reach.name}`,
        reach: reach.name,
        extraComments: reach.count,
        creditsAvailable: reach.count,
        incumbent,
        goldens,
        target,
        absent,
      }),
    ),
    priceShape({
      label: 'one-comment-per-absent',
      reach: 'all-absent',
      extraComments: absent,
      creditsAvailable: absent,
      incumbent,
      goldens,
      target,
      absent,
    }),
  ];

  const fold = shapes[0];
  const perReach = shapes.filter(
    (shape) => shape.extraComments > 0 && shape.reach !== 'all-absent',
  );

  const why = [
    `the promotion rule asks for ${bar.minimumDelta.toFixed(4)} of ${bar.metric}, so the shipped ` +
      `${incumbent.cut} at ${incumbent.f1.toFixed(4)} has to reach ${target.toFixed(4)}`,
    `folding ${String(fold.creditsRequired)} credits into comments already emitted clears the bar at ` +
      `${String(fold.commentsAfter)} comments - ${(fold.shareOfAbsent * 100).toFixed(2)} % of the ` +
      `${String(absent)} absent goldens`,
    ...perReach.map(
      (shape) =>
        `one comment per ${shape.reach} absent golden adds ${String(shape.extraComments)} comments and needs ` +
        `${String(shape.creditsRequired)} credits - ${(shape.shareOfAvailable * 100).toFixed(2)} % of that reach`,
    ),
  ];

  return {
    version: READING_VERSION,
    comment: [
      '**What a credit-raising device must convert before the promotion rule would accept it.**',
      '',
      `The inputs are \`benchmarks/aacr-pool-operating-point.json\` (the shipped cut on the ${Number(rowSet.pullRequests ?? 0)}-row pool),`,
      '`benchmarks/aacr-absent-anatomy.json` (where the absent reference comments sit) and',
      '`packages/intelligence/config/promotion-rule.json` (the bar a challenger clears). No model is called.',
      '',
      "`creditsRequired` solves `2·TP/(C+G) >= target` for `TP` at each shape's comment count: `fold` adds no",
      'comments, a `one-comment-per-<reach>` shape adds one per absent golden in that reach and pays for each in the',
      'denominator, and `reachable` says whether that many credits fit inside the population it draws from.',
    ],
    rule: bar,
    rowSet: {
      pullRequests: Number(rowSet.pullRequests ?? 0),
      goldens,
      findings: Number(rowSet.findings ?? 0),
      absent,
      sampleSufficient: samplesSufficient,
    },
    incumbent,
    resolution: bar.minimumDelta,
    target,
    shapes,
    fold,
    why,
  };
}

/**
 * **The identities, asserted where a test can reach them.**
 *
 * Every one of them is arithmetic the file publishes about itself: the target is the bar added to the incumbent, each
 * shape's required credits are the target solved for TP at its own comment count, and the shares are those credits
 * over the population they came from. **A file that quotes a distance it did not compute is a plan pretending to be a
 * measurement**, which is why the last check reads the generated prose for the figures it claims.
 */
export function assertCreditPrice(reading) {
  if (reading?.version !== READING_VERSION)
    throw new Error(
      `the reading says ${String(reading?.version)}, which is not this instrument's version`,
    );
  const { rule, rowSet, incumbent, shapes, fold, resolution, target } = reading;
  if (resolution !== rule.minimumDelta)
    throw new Error(
      'the resolution the file publishes and the bar it applies are two different numbers',
    );
  if (target !== rate(incumbent.f1 + rule.minimumDelta))
    throw new Error(
      'the target the file publishes is not the bar added to the incumbent it measures from',
    );
  if (incumbent.f1 !== rate((2 * incumbent.tp) / (incumbent.emitted + rowSet.goldens)))
    throw new Error('the incumbent F1 is not 2·TP/(C+G) over its own counts');
  if (!Array.isArray(shapes) || shapes.length === 0)
    throw new Error('the reading prices no shape, so it answers nothing');

  const absent = Number(rowSet.absent ?? 0);
  for (const shape of shapes) {
    const expected = Math.max(
      0,
      Math.ceil((Math.round(target * 10_000) * (shape.commentsAfter + rowSet.goldens)) / 20_000) -
        incumbent.tp,
    );
    if (shape.commentsAfter !== incumbent.emitted + shape.extraComments)
      throw new Error(`${shape.label} publishes a comment count its own shape denies`);
    if (shape.creditsRequired !== expected)
      throw new Error(
        `${shape.label} publishes ${String(shape.creditsRequired)} credits where its own counts and the target ` +
          `produce ${String(expected)}`,
      );
    if (shape.reachable !== shape.creditsRequired <= shape.creditsAvailable)
      throw new Error(`${shape.label} is marked reachable against a population it exceeds`);
    if (shape.shareOfAbsent !== rate(shape.creditsRequired / Math.max(absent, 1)))
      throw new Error(
        `${shape.label} publishes a share of the absent goldens its own count denies`,
      );
    if (
      shape.shareOfAvailable !== rate(shape.creditsRequired / Math.max(shape.creditsAvailable, 1))
    )
      throw new Error(`${shape.label} publishes a conversion of its reach its own count denies`);
    if (shape.extraComments === 0) {
      if (shape.creditsPerExtraComment !== null)
        throw new Error(`${shape.label} prices a comment it does not write`);
    } else if (shape.creditsPerExtraComment !== rate(shape.creditsRequired / shape.extraComments)) {
      throw new Error(`${shape.label} publishes a per-comment rate its own counts deny`);
    }
  }
  const first = shapes[0];
  if (
    fold.extraComments !== 0 ||
    fold.label !== first.label ||
    fold.creditsRequired !== first.creditsRequired ||
    fold.commentsAfter !== first.commentsAfter
  )
    throw new Error('the fold is not the first shape and it is not the zero-comment shape');

  const opening = String(reading.why?.[0] ?? '');
  for (const figure of [rule.minimumDelta.toFixed(4), incumbent.f1.toFixed(4), target.toFixed(4)])
    if (!opening.includes(figure))
      throw new Error(
        `the opening sentence does not quote ${figure}, so the prose and the table are two claims about one fact`,
      );
  const second = String(reading.why?.[1] ?? '');
  for (const figure of [String(fold.creditsRequired), String(fold.commentsAfter)])
    if (!second.includes(figure)) throw new Error(`the fold sentence does not quote ${figure}`);
  for (const shape of shapes.filter((row) => row.extraComments > 0 && row.reach !== 'all-absent')) {
    const sentence = String(
      reading.why?.find((line) => line.includes(`one comment per ${shape.reach} absent golden`)) ??
        '',
    );
    for (const figure of [String(shape.extraComments), String(shape.creditsRequired)])
      if (!sentence.includes(figure))
        throw new Error(`the ${shape.reach} sentence does not quote ${figure}`);
  }

  return (
    `credit price green: target ${target.toFixed(4)}; fold needs ${String(fold.creditsRequired)} credits ` +
    `(${(fold.shareOfAbsent * 100).toFixed(2)} % of ${String(absent)} absent) at ${String(fold.commentsAfter)} ` +
    `comments; ` +
    shapes
      .filter((shape) => shape.extraComments > 0 && shape.reach !== 'all-absent')
      .map(
        (shape) =>
          `${shape.reach} ${String(shape.creditsRequired)}/${String(shape.extraComments)} ` +
          `(${(shape.shareOfAvailable * 100).toFixed(2)} %)`,
      )
      .join(', ')
  );
}

/* ---------------------------------------------------------------------------------------------------------------- */
/* CLI                                                                                                               */
/* ---------------------------------------------------------------------------------------------------------------- */

function argumentsOf(argv) {
  const options = { operatingPoint: '', anatomy: '', rule: '', out: '', check: '', assert: '' };
  for (let at = 0; at < argv.length; at += 1) {
    const flag = argv[at];
    const value = argv[at + 1] ?? '';
    if (flag === '--operating-point') options.operatingPoint = value;
    else if (flag === '--anatomy') options.anatomy = value;
    else if (flag === '--rule') options.rule = value;
    else if (flag === '--out') options.out = value;
    else if (flag === '--check') options.check = value;
    else if (flag === '--assert') options.assert = value;
    else continue;
    at += 1;
  }
  return options;
}

function main(argv) {
  const options = argumentsOf(argv);
  if (options.operatingPoint === '' || options.anatomy === '' || options.rule === '') {
    process.stderr.write(
      'usage: node scripts/aacr-credit-price.mjs --operating-point <point.json> --anatomy <anatomy.json> ' +
        '--rule <rule.json> [--out <file.json>] [--check <file.json>] [--assert <file.json>]\n',
    );
    process.exit(2);
  }

  const reading = creditPrice({
    operatingPoint: JSON.parse(readFileSync(options.operatingPoint, 'utf8')),
    anatomy: JSON.parse(readFileSync(options.anatomy, 'utf8')),
    rule: JSON.parse(readFileSync(options.rule, 'utf8')),
  });
  const rendered = `${JSON.stringify(reading, null, 2)}\n`;

  if (options.out !== '') {
    writeFileSync(options.out, rendered);
    process.stdout.write(`AACR-CREDIT-PRICE ${options.out} written\n`);
  }

  if (options.check !== '') {
    const committed = readFileSync(options.check, 'utf8');
    if (committed !== rendered) {
      process.stderr.write(
        `${options.check} is not the recomputation: the committed pool, anatomy and rule applied to this reading ` +
          'differ, so one of them moved without the others\n',
      );
      process.exit(1);
    }
    process.stdout.write(`${options.check} is the recomputation, byte for byte (idem)\n`);
  }

  if (options.assert !== '') {
    // **Two different questions**: `--check` says the committed bytes are this run's, `--assert` says the bytes are true
    // of each other. A job that ran only the first would pass a file whose own credits required do not add up.
    try {
      process.stdout.write(
        `${assertCreditPrice(JSON.parse(readFileSync(options.assert, 'utf8')))}\n`,
      );
    } catch (error) {
      process.stderr.write(
        `${options.assert} failed its own arithmetic: ${String(error?.message ?? error)}\n`,
      );
      process.exit(1);
    }
  }

  process.stdout.write(
    `AACR-CREDIT-PRICE target ${reading.target.toFixed(4)}: fold ${String(reading.fold.creditsRequired)} credits ` +
      `(${(reading.fold.shareOfAbsent * 100).toFixed(2)} % of ${String(reading.rowSet.absent)} absent) at ` +
      `${String(reading.fold.commentsAfter)} comments\n`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main(process.argv.slice(2));
