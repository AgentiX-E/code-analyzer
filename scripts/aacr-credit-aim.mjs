#!/usr/bin/env node
// @code-analyzer — Which family of at-line absent goldens can pay the credit bar, and at what conversion
//
// **R-325 priced the credit bar; it did not say which part of the loss a device should aim at.** The price
// (`benchmarks/aacr-credit-price.json`, §366) says a fold needs 34 credits at no extra comments and that one comment per
// at-line absent golden writes 433 comments and needs 129 of them (29.79 %). The anatomy
// (`benchmarks/aacr-absent-anatomy.json`, §267 + R-325) says where the absent goldens sit and carries the **hand-read
// sample of forty seats** with a family and a relation each. **Neither file says a family can pay the bar**, and that
// is the question a device is built against: a device aimed at conventions writes only convention comments, so it pays
// for its comments and must convert a share of its own family, not of the whole reach.
//
// **The answer is a stratified estimate and a conversion bar per family, from committed files only.** The sample is
// drawn from the at-line absent goldens stratified by context level (14 Diff Level, 14 File Level, 12 Repo Level) and
// the pool holds the three context populations (205 / 162 / 66), so each family's at-line count is
// `Σ_h N_h · m_h / n_h` and its 95 % interval is the Wilson interval of each stratum scaled by that stratum's
// population - the same `wilson` the anatomy publishes for the one same-claim seat. **No model is called.**
//
// **What it cannot do.** Forty seats carry intervals that are wide by construction: the point estimate of a family is
// a direction, the interval is its uncertainty, and neither is a conversion any producer has shown it can reach. The
// file sizes the aim; it does not build the device.
//
// **Why the fold arm is computed separately.** A matcher that credits the same-claim seats adds no comments, so its
// bar is the fold's 34 credits, not a conversion rate: the script prices the one same-claim seat against that bar at
// the point estimate and at the lower bound.

import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { FAMILIES, RELATIONS, wilson } from './aacr-absent-anatomy.mjs';

/** The artifact that prices the bar (R-325). */
export const PRICE_PATH = 'benchmarks/aacr-credit-price.json';

/** The artifact that places the absent reference comments and carries the labelled sample. */
export const ANATOMY_PATH = 'benchmarks/aacr-absent-anatomy.json';

export const READING_VERSION = 'aacr-credit-aim-v1';

const rate = (value) => Math.round(value * 10_000) / 10_000;
const tenth = (value) => Math.round(value * 10) / 10;
const fixed1 = (value) => Number(value).toFixed(1);

/** The priced bar, held to the incumbent's own counts and to the fold the price file publishes. */
function barFrom(price) {
  const incumbent = price?.incumbent ?? {};
  const rowSet = price?.rowSet ?? {};
  const emitted = Number(incumbent.emitted ?? NaN);
  const tp = Number(incumbent.tp ?? NaN);
  const goldens = Number(rowSet.goldens ?? NaN);
  const target = Number(price?.target ?? NaN);
  if (
    !Number.isInteger(emitted) ||
    !Number.isInteger(tp) ||
    !Number.isInteger(goldens) ||
    goldens < 1
  )
    throw new Error('the credit price has no integer comment, credit or golden count');
  if (!Number.isFinite(target) || target <= 0)
    throw new Error('the credit price carries no positive target, so there is no bar to aim at');
  if (tp > emitted) throw new Error('the credit price credits more goldens than comments');
  const foldCreditsRequired = Math.max(
    0,
    Math.ceil((Math.round(target * 10_000) * (emitted + goldens)) / 20_000) - tp,
  );
  if (Number(price?.fold?.creditsRequired) !== foldCreditsRequired)
    throw new Error(
      `the credit price's fold says ${String(price?.fold?.creditsRequired)} credits and its own target and ` +
        `counts give ${String(foldCreditsRequired)}`,
    );
  return {
    cut: String(incumbent.cut ?? ''),
    emitted,
    tp,
    f1: rate(Number(incumbent.f1 ?? 0)),
    goldens,
    target,
    foldCreditsRequired,
  };
}

/** The at-line context strata and the labelled seats, checked against the reach they were drawn from. */
function strataFrom(anatomy, bar) {
  const rowSet = anatomy?.rowSet ?? {};
  if (Number(rowSet.goldens ?? 0) !== bar.goldens)
    throw new Error(
      `the anatomy describes ${String(rowSet.goldens ?? 0)} goldens and the price ${String(bar.goldens)}, ` +
        'so the two files are not about one pool',
    );
  const absent = Number(rowSet.absent ?? 0);
  if (!Number.isInteger(absent) || absent < 1)
    throw new Error('the anatomy has no integer absent count');
  const byReach = Array.isArray(anatomy?.byReach) ? anatomy.byReach : [];
  const atLineRow = byReach.find((row) => row?.name === 'at-line');
  if (atLineRow === undefined) throw new Error('the anatomy holds no at-line reach');
  const atLine = Number(atLineRow.count ?? 0);
  if (!Number.isInteger(atLine) || atLine < 1)
    throw new Error('the anatomy at-line reach has no integer count');

  const crossed = Array.isArray(anatomy?.byReachAndContext) ? anatomy.byReachAndContext : [];
  const population = crossed
    .filter((row) => row?.reach === 'at-line')
    .map((row) => ({
      context: String(row?.axis ?? ''),
      atLine: Number(row?.count ?? 0),
      sampled: 0,
    }));
  if (population.length === 0)
    throw new Error('the anatomy holds no at-line context table, so the sample cannot be weighted');
  if (
    population.some((row) => row.context === '' || !Number.isInteger(row.atLine) || row.atLine < 1)
  )
    throw new Error('the anatomy has an at-line context row with no name or no integer count');
  const summed = population.reduce((total, row) => total + row.atLine, 0);
  if (summed !== atLine)
    throw new Error(
      `the at-line context rows sum to ${String(summed)} and the at-line reach says ${String(atLine)}`,
    );

  const sample = anatomy?.sample ?? {};
  const rows = Array.isArray(sample.rows) ? sample.rows : [];
  const strata = Array.isArray(sample.strata) ? sample.strata : [];
  if (rows.length === 0 || Number(sample.size ?? 0) !== rows.length)
    throw new Error(
      `the anatomy sample says ${String(sample.size ?? 0)} seats and holds ${String(rows.length)}`,
    );
  if (strata.length === 0) throw new Error('the anatomy sample holds no strata');

  const contextNames = new Set(population.map((row) => row.context));
  const sampled = new Map();
  for (const row of rows) {
    const key = String(row?.key ?? 'a seat');
    const context = String(row?.context ?? '');
    const family = String(row?.family ?? '');
    const relation = String(row?.relation ?? '');
    if (!contextNames.has(context))
      throw new Error(`${key} sits at ${context}, which is not an at-line context stratum`);
    if (!FAMILIES.includes(family))
      throw new Error(`${key} is labelled ${family}, which is not one of ${FAMILIES.join(', ')}`);
    if (!RELATIONS.includes(relation))
      throw new Error(
        `${key} has relation ${relation}, which is not one of ${RELATIONS.join(', ')}`,
      );
    sampled.set(context, (sampled.get(context) ?? 0) + 1);
  }
  let seats = 0;
  for (const stratum of strata) {
    const context = String(stratum?.context ?? '');
    const size = Number(stratum?.size ?? 0);
    if (!contextNames.has(context))
      throw new Error(`the sample stratum ${context} is not an at-line context`);
    if (!Number.isInteger(size) || size < 1 || (sampled.get(context) ?? 0) !== size)
      throw new Error(
        `the sample stratum ${context} says ${String(size)} seats and holds ${String(sampled.get(context) ?? 0)}`,
      );
    seats += size;
    const target = population.find((row) => row.context === context);
    if (size > (target?.atLine ?? 0))
      throw new Error(
        `the sample stratum ${context} says ${String(size)} seats and its at-line population holds ` +
          `${String(target?.atLine ?? 0)}`,
      );
    if (target !== undefined) target.sampled = size;
  }
  if (seats !== rows.length)
    throw new Error(
      `the sample strata sum to ${String(seats)} seats and the sample holds ${String(rows.length)}`,
    );
  if (population.some((row) => row.sampled < 1))
    throw new Error('an at-line context stratum has no sampled seat, so its weight is undefined');
  return { absent, atLine, population, rows, strata, sampleSize: rows.length };
}

/**
 * **The stratified estimate of a subset of at-line seats and its 95 % interval.**
 *
 * Each stratum contributes `N_h · m_h / n_h` to the count and `N_h · wilson(m_h, n_h)` to the bounds: the interval is
 * the strata's own Wilson intervals scaled to their populations, never a normal interval on the pooled forty, which
 * would run below zero at one same-claim seat and publish a negative count.
 */
function estimateOf({ rows, strata }, population, pick) {
  let estimate = 0;
  let low = 0;
  let high = 0;
  let seats = 0;
  const byStratum = [];
  for (const row of population) {
    const size =
      strata.find((stratum) => String(stratum?.context ?? '') === row.context)?.size ?? 0;
    const count = rows.filter((seat) => seat?.context === row.context && pick(seat)).length;
    const bounds = wilson(count, Number(size));
    const weight = row.atLine / Number(size);
    estimate += weight * count;
    low += weight * bounds.low * Number(size);
    high += weight * bounds.high * Number(size);
    seats += count;
    byStratum.push({ context: row.context, count });
  }
  return { seats, byStratum, estimate: tenth(estimate), low: tenth(low), high: tenth(high) };
}

/** One family-only device shape: one comment per at-line golden of that family, priced at the bar. */
function shapeOf(bar, extraComments) {
  const commentsAfter = bar.emitted + extraComments;
  const creditsRequired = Math.max(
    0,
    Math.ceil((Math.round(bar.target * 10_000) * (commentsAfter + bar.goldens)) / 20_000) - bar.tp,
  );
  return {
    extraComments,
    commentsAfter,
    creditsRequired,
    conversion: rate(creditsRequired / extraComments),
    reachable: creditsRequired <= extraComments,
  };
}

/**
 * **Which family of at-line absent goldens a credit-raising device should aim at, and what conversion it must show.**
 *
 * Throws rather than returning a reading whose estimate does not follow from the seats it quotes or whose shape does
 * not solve the priced bar.
 */
export function creditAim({ price, anatomy }) {
  const bar = barFrom(price);
  const strata = strataFrom(anatomy, bar);

  const aims = [];
  const unseen = [];
  for (const family of FAMILIES) {
    const found = estimateOf(strata, strata.population, (seat) => seat?.family === family);
    if (found.seats === 0) {
      unseen.push(family);
      continue;
    }
    // **The stratum weight is `N_h / n_h >= 1`** (a stratum cannot sample more seats than its population holds), so
    // any observed family estimates to at least one golden and the rounded comment count is never zero.
    const extraComments = Math.round(found.estimate);
    aims.push({
      family,
      seats: found.seats,
      strata: found.byStratum,
      estimate: found.estimate,
      low: found.low,
      high: found.high,
      share: rate(found.estimate / strata.atLine),
      ...shapeOf(bar, extraComments),
    });
  }
  aims.sort(
    (left, right) =>
      right.extraComments - left.extraComments || (left.family < right.family ? -1 : 1),
  );

  const same = estimateOf(strata, strata.population, (seat) => seat?.relation === 'same');
  const sameClaim = {
    relation: 'same',
    seats: same.seats,
    strata: same.byStratum,
    estimate: same.estimate,
    low: same.low,
    high: same.high,
    creditsRequired: bar.foldCreditsRequired,
    clearsAtPoint: same.estimate >= bar.foldCreditsRequired,
    clearsAtLow: same.low >= bar.foldCreditsRequired,
  };

  const why = [
    `the bar is ${bar.target.toFixed(4)} at ${String(bar.emitted)} comments and ${String(bar.goldens)} goldens; ` +
      `the fold needs ${String(bar.foldCreditsRequired)} credits at no new comment, and a family-only device writes ` +
      'one comment per at-line golden of its family',
    ...aims.map(
      (aim) =>
        `the ${aim.family} family holds ${fixed1(aim.estimate)} at-line goldens (${fixed1(aim.low)} to ` +
        `${fixed1(aim.high)} at 95 %), so a device aimed at it writes ${String(aim.extraComments)} comments and ` +
        `must convert ${String(aim.creditsRequired)} of them (${(aim.conversion * 100).toFixed(2)} %) - ` +
        `${aim.reachable ? 'inside the family' : 'more credits than the family holds'}`,
    ),
    `the ${String(sameClaim.seats)} same-claim ${sameClaim.seats === 1 ? 'seat' : 'seats'} among ` +
      `${String(strata.sampleSize)} ${sameClaim.seats === 1 ? 'projects' : 'project'} to ` +
      `${fixed1(sameClaim.estimate)} at-line credits (${fixed1(sameClaim.low)} to ${fixed1(sameClaim.high)}) ` +
      `against the fold bar of ${String(sameClaim.creditsRequired)}`,
  ];

  return {
    version: READING_VERSION,
    comment: [
      '**Which family of at-line absent goldens can pay the credit bar, and what conversion a device aimed at it needs.**',
      '',
      'The inputs are `benchmarks/aacr-credit-price.json` (the priced bar and the incumbent) and',
      '`benchmarks/aacr-absent-anatomy.json` (the at-line context populations and the labelled sample of forty',
      'seats drawn from them). No model is called.',
      '',
      'Each family is estimated by stratum: `Σ_h N_h · m_h / n_h` over the three context levels, with the strata’s own',
      'Wilson intervals scaled to their populations. `conversion` is the credits the priced bar asks for at the comments',
      'that device writes, over the comments it writes; `reachable` says whether that many credits fit inside the family.',
    ],
    rowSet: {
      pullRequests: Number(price?.rowSet?.pullRequests ?? 0),
      goldens: bar.goldens,
      findings: Number(price?.rowSet?.findings ?? 0),
      absent: strata.absent,
      atLine: strata.atLine,
      sample: strata.sampleSize,
    },
    incumbent: { cut: bar.cut, emitted: bar.emitted, tp: bar.tp, f1: bar.f1 },
    target: bar.target,
    foldCreditsRequired: bar.foldCreditsRequired,
    population: strata.population,
    aims,
    sameClaim,
    unseen,
    why,
  };
}

/**
 * **The identities, asserted where a test can reach them.**
 *
 * Every number is recomputed from the seats and populations the file quotes: the estimate and bounds are the strata's
 * own arithmetic, the shape solves the target at its own comment count, and the prose is read for the figures it
 * claims.
 */
export function assertCreditAim(reading) {
  if (reading?.version !== READING_VERSION)
    throw new Error(
      `the reading says ${String(reading?.version)}, which is not this instrument's version`,
    );
  const { rowSet, incumbent, target, foldCreditsRequired, population, aims, sameClaim } = reading;
  const atLine = Number(rowSet?.atLine ?? 0);
  const sample = Number(rowSet?.sample ?? 0);
  if (!Array.isArray(population) || population.length === 0)
    throw new Error('the reading holds no at-line population table');
  const summed = population.reduce((total, row) => total + Number(row.atLine ?? 0), 0);
  if (summed !== atLine)
    throw new Error(
      `the at-line population rows sum to ${String(summed)} and the rowSet says ${String(atLine)}`,
    );
  const sampled = population.reduce((total, row) => total + Number(row.sampled ?? 0), 0);
  if (sampled !== sample)
    throw new Error(
      `the sampled seats sum to ${String(sampled)} and the sample says ${String(sample)}`,
    );
  if (incumbent.f1 !== rate((2 * incumbent.tp) / (incumbent.emitted + rowSet.goldens)))
    throw new Error('the incumbent F1 is not 2·TP/(C+G) over its own counts');
  const foldExpected = Math.max(
    0,
    Math.ceil((Math.round(target * 10_000) * (incumbent.emitted + rowSet.goldens)) / 20_000) -
      incumbent.tp,
  );
  if (foldCreditsRequired !== foldExpected)
    throw new Error(
      `the fold bar says ${String(foldCreditsRequired)} credits and the target over its own counts gives ` +
        `${String(foldExpected)}`,
    );
  if (!Array.isArray(aims) || aims.length === 0)
    throw new Error('the reading aims at no family, so it answers nothing');
  if (new Set(aims.map((aim) => aim.family)).size !== aims.length)
    throw new Error('two family aims share a name');

  const recheck = (row) => {
    let seats = 0;
    let estimate = 0;
    let low = 0;
    let high = 0;
    for (const stratum of row.strata ?? []) {
      const pop = population.find((entry) => entry.context === stratum.context);
      if (pop === undefined)
        throw new Error(`${row.family ?? row.relation} quotes an unknown stratum`);
      const held = Number(stratum.count ?? 0);
      const bounds = wilson(held, Number(pop.sampled));
      const weight = Number(pop.atLine) / Number(pop.sampled);
      seats += held;
      estimate += weight * held;
      low += weight * bounds.low * Number(pop.sampled);
      high += weight * bounds.high * Number(pop.sampled);
    }
    if (seats !== row.seats)
      throw new Error(
        `${row.family ?? row.relation} counts ${String(row.seats)} seats and its strata hold ${String(seats)}`,
      );
    if (row.estimate !== tenth(estimate) || row.low !== tenth(low) || row.high !== tenth(high))
      throw new Error(
        `${row.family ?? row.relation} publishes an estimate or interval its own strata deny`,
      );
    return seats;
  };

  let counted = 0;
  for (const aim of aims) {
    if (!FAMILIES.includes(aim.family)) throw new Error(`${String(aim.family)} is not a family`);
    counted += recheck(aim);
    if (aim.share !== rate(aim.estimate / Math.max(atLine, 1)))
      throw new Error(`${aim.family} publishes a share of the reach its own estimate denies`);
    if (aim.extraComments !== Math.round(aim.estimate))
      throw new Error(`${aim.family} writes a comment count its own estimate denies`);
    if (aim.commentsAfter !== incumbent.emitted + aim.extraComments)
      throw new Error(`${aim.family} publishes a comment count its own shape denies`);
    const expected = Math.max(
      0,
      Math.ceil((Math.round(target * 10_000) * (aim.commentsAfter + rowSet.goldens)) / 20_000) -
        incumbent.tp,
    );
    if (aim.creditsRequired !== expected)
      throw new Error(
        `${aim.family} publishes ${String(aim.creditsRequired)} credits where its own counts and the target ` +
          `produce ${String(expected)}`,
      );
    if (aim.conversion !== rate(aim.creditsRequired / Math.max(aim.extraComments, 1)))
      throw new Error(`${aim.family} publishes a conversion its own counts deny`);
    if (aim.reachable !== aim.creditsRequired <= aim.extraComments)
      throw new Error(`${aim.family} is marked reachable against a family it exceeds`);
  }
  recheck(sameClaim);
  if (counted !== sample)
    throw new Error(
      `the family seats sum to ${String(counted)} and the sample holds ${String(sample)}`,
    );
  if (sameClaim.creditsRequired !== foldCreditsRequired)
    throw new Error('the same-claim arm is priced against a bar that is not the fold bar');
  if (sameClaim.clearsAtPoint !== sameClaim.estimate >= foldCreditsRequired)
    throw new Error(
      'the same-claim arm clears the fold at the point estimate its own numbers deny',
    );
  if (sameClaim.clearsAtLow !== sameClaim.low >= foldCreditsRequired)
    throw new Error('the same-claim arm clears the fold at the lower bound its own numbers deny');

  const opening = String(reading.why?.[0] ?? '');
  for (const figure of [
    target.toFixed(4),
    String(incumbent.emitted),
    String(rowSet.goldens),
    String(foldCreditsRequired),
  ])
    if (!opening.includes(figure))
      throw new Error(
        `the opening sentence does not quote ${figure}, so the prose and the table are two claims about one fact`,
      );
  for (const aim of aims) {
    const sentence = String(
      reading.why?.find((line) => line.startsWith(`the ${aim.family} family holds`)) ?? '',
    );
    for (const figure of [
      fixed1(aim.estimate),
      fixed1(aim.low),
      fixed1(aim.high),
      String(aim.extraComments),
      String(aim.creditsRequired),
    ])
      if (!sentence.includes(figure))
        throw new Error(`the ${aim.family} sentence does not quote ${figure}`);
  }
  const sameSentence = String(reading.why?.[reading.why.length - 1] ?? '');
  for (const figure of [fixed1(sameClaim.estimate), String(sameClaim.creditsRequired)])
    if (!sameSentence.includes(figure))
      throw new Error(`the same-claim sentence does not quote ${figure}`);

  return (
    `credit aim green: bar ${target.toFixed(4)} (fold ${String(foldCreditsRequired)} credits); ` +
    aims
      .map(
        (aim) =>
          `${aim.family} ${fixed1(aim.estimate)} at-line -> ${String(aim.extraComments)} comments, ` +
          `${String(aim.creditsRequired)} credits (${(aim.conversion * 100).toFixed(2)} %)`,
      )
      .join('; ') +
    `; same-claim ${fixed1(sameClaim.estimate)} against ${String(sameClaim.creditsRequired)}`
  );
}

/* ---------------------------------------------------------------------------------------------------------------- */
/* CLI                                                                                                               */
/* ---------------------------------------------------------------------------------------------------------------- */

function argumentsOf(argv) {
  const options = { price: '', anatomy: '', out: '', check: '', assert: '' };
  for (let at = 0; at < argv.length; at += 1) {
    const flag = argv[at];
    const value = argv[at + 1] ?? '';
    if (flag === '--price') options.price = value;
    else if (flag === '--anatomy') options.anatomy = value;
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
  if (options.price === '' || options.anatomy === '') {
    process.stderr.write(
      'usage: node scripts/aacr-credit-aim.mjs --price <price.json> --anatomy <anatomy.json> ' +
        '[--out <file.json>] [--check <file.json>] [--assert <file.json>]\n',
    );
    process.exit(2);
  }

  const reading = creditAim({
    price: JSON.parse(readFileSync(options.price, 'utf8')),
    anatomy: JSON.parse(readFileSync(options.anatomy, 'utf8')),
  });
  const rendered = `${JSON.stringify(reading, null, 2)}\n`;

  if (options.out !== '') {
    writeFileSync(options.out, rendered);
    process.stdout.write(`AACR-CREDIT-AIM ${options.out} written\n`);
  }

  if (options.check !== '') {
    const committed = readFileSync(options.check, 'utf8');
    if (committed !== rendered) {
      process.stderr.write(
        `${options.check} is not the recomputation: the committed price and anatomy applied to this reading ` +
          'differ, so one of them moved without the other\n',
      );
      process.exit(1);
    }
    process.stdout.write(`${options.check} is the recomputation, byte for byte (idem)\n`);
  }

  if (options.assert !== '') {
    try {
      process.stdout.write(
        `${assertCreditAim(JSON.parse(readFileSync(options.assert, 'utf8')))}\n`,
      );
    } catch (error) {
      process.stderr.write(
        `${options.assert} failed its own arithmetic: ${String(error?.message ?? error)}\n`,
      );
      process.exit(1);
    }
  }

  process.stdout.write(
    `AACR-CREDIT-AIM bar ${reading.target.toFixed(4)}: ` +
      reading.aims
        .map(
          (aim) =>
            `${aim.family} ${fixed1(aim.estimate)} at-line needs ${String(aim.creditsRequired)} of ` +
            `${String(aim.extraComments)} (${(aim.conversion * 100).toFixed(2)} %)`,
        )
        .join('; ') +
      '\n',
  );
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2));
}
