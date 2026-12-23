#!/usr/bin/env node
// @code-analyzer — The credit bar read a second way: calibrated on the corpus category every golden carries
//
// **The aim of §369 rests on forty hand-read seats stratified by context level.** That is one estimator, not the only
// one: every at-line absent golden also carries the corpus's own `category` - `Maintainability and Readability`,
// `Code Defect`, `Performance`, `Security Vulnerability` - counted over the whole reach in `byReachAndCategory` and
// present on each labelled seat. **So a second estimator exists that never touches the context strata**: post-stratify
// the sample on category, `Σ_c N_c · m_c / n_c`, with the category's own Wilson interval scaled to its population. The
// category is known for all 433 at-line goldens; the label is known for forty.
//
// **Why it is worth a second reading rather than a replacement.** The sample was drawn stratified by context and not
// by category, so a category can hold one seat (Performance) or three (Security Vulnerability) and its calibration
// interval is correspondingly wide. But the two auxiliary variables are not the same variable, and where they disagree
// they disagree about a count, not about a verdict: the one performance seat sits in a category that holds 37 at-line
// goldens, so the context estimate (5.5) and the category estimate (37.0) are 31.5 goldens apart **and both fail the
// bar** - a performance-only device writes one comment per golden of its family and the credits the bar then asks for
// exceed the family either way. Publishing one number would hide that the aim's smallest family is the one the context
// strata know least about.
//
// **What it cannot do.** It does not say the category measures the same thing as the hand-read family: the sample
// records that a `Maintainability and Readability` golden can be a defect (1 of 17) and a `Code Defect` golden a
// convention (3 of 19), which is why the calibration is a ratio estimator over the labels rather than a crosswalk of
// categories to families. And it does not pool the two estimators: they use the same forty labels, so averaging them
// would double-count the same seats. It prints both and says whether their verdicts agree.

import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { FAMILIES, wilson } from './aacr-absent-anatomy.mjs';
import { creditAim } from './aacr-credit-aim.mjs';

/** The artifact that prices the bar (R-325). */
export const PRICE_PATH = 'benchmarks/aacr-credit-price.json';

/** The artifact that places the absent reference comments and carries the labelled sample. */
export const ANATOMY_PATH = 'benchmarks/aacr-absent-anatomy.json';

export const READING_VERSION = 'aacr-credit-calibrate-v1';

const rate = (value) => Math.round(value * 10_000) / 10_000;
const tenth = (value) => Math.round(value * 10) / 10;
const fixed1 = (value) => Number(value).toFixed(1);

/**
 * **The at-line category populations, checked against the at-line reach and the labelled seats.**
 *
 * A category with no seat cannot be calibrated (its ratio is 0/0) and a seat in an unknown category has no population
 * to be scaled to, so both fail closed rather than being dropped from a denominator.
 */
function categoriesFrom(anatomy, rowSet, rows) {
  const crossed = Array.isArray(anatomy?.byReachAndCategory) ? anatomy.byReachAndCategory : [];
  const population = crossed
    .filter((row) => row?.reach === 'at-line')
    .map((row) => ({
      category: String(row?.axis ?? ''),
      atLine: Number(row?.count ?? 0),
      sampled: 0,
    }));
  if (population.length === 0)
    throw new Error(
      'the anatomy holds no at-line category table, so the sample cannot be calibrated on it',
    );
  if (
    population.some((row) => row.category === '' || !Number.isInteger(row.atLine) || row.atLine < 1)
  )
    throw new Error('the anatomy has an at-line category row with no name or no integer count');
  const summed = population.reduce((total, row) => total + row.atLine, 0);
  if (summed !== rowSet.atLine)
    throw new Error(
      `the at-line category rows sum to ${String(summed)} and the at-line reach says ${String(rowSet.atLine)}`,
    );
  const byName = new Map(population.map((row) => [row.category, row]));
  for (const seat of rows) {
    const key = String(seat?.key ?? 'a seat');
    const category = String(seat?.category ?? '');
    const row = byName.get(category);
    if (row === undefined)
      throw new Error(
        `${key} sits in category ${category || '(none)'}, which is not an at-line category of this pool`,
      );
    row.sampled += 1;
  }
  for (const row of population)
    if (row.sampled < 1)
      throw new Error(
        `the at-line category ${row.category} has no sampled seat, so its calibration weight is undefined`,
      );
  return population;
}

/** One seat, projected to the axis a ratio estimator reads: its context or its category. */
const seatsOn = (rows, axis) => rows.map((seat) => ({ axis: String(seat?.[axis] ?? ''), seat }));

/** The category populations as ratio-estimator rows: name, count, seats. */
const categoriesOn = (population) =>
  population.map((row) => ({ name: row.category, atLine: row.atLine, sampled: row.sampled }));

/** The context populations the aim already holds, in the same shape. */
const contextsOn = (population) =>
  population.map((row) => ({
    name: row.context,
    atLine: Number(row.atLine),
    sampled: Number(row.sampled),
  }));

/**
 * **The stratified estimate of one subset of seats along one axis, with the strata's Wilson bounds scaled to their
 * populations.** `Σ (N_h / n_h) · m_h` and `Σ N_h · wilson(m_h, n_h)`; never a normal interval on the pooled sample.
 */
function estimateOn(seats, population, pick) {
  let estimate = 0;
  let low = 0;
  let high = 0;
  let count = 0;
  const byAxis = [];
  for (const row of population) {
    const hits = seats.filter((entry) => entry.axis === row.name && pick(entry.seat)).length;
    const bounds = wilson(hits, row.sampled);
    const weight = row.atLine / row.sampled;
    estimate += weight * hits;
    low += weight * bounds.low * row.sampled;
    high += weight * bounds.high * row.sampled;
    count += hits;
    byAxis.push({ axis: row.name, count: hits });
  }
  return { seats: count, byAxis, estimate: tenth(estimate), low: tenth(low), high: tenth(high) };
}

/** One family-only device shape: one comment per at-line golden of that family, priced at the bar. */
function shapeOf(bar, estimate) {
  const extraComments = Math.round(estimate);
  const commentsAfter = bar.emitted + extraComments;
  const creditsRequired = Math.max(
    0,
    Math.ceil((Math.round(bar.target * 10_000) * (commentsAfter + bar.goldens)) / 20_000) - bar.tp,
  );
  return {
    extraComments,
    commentsAfter,
    creditsRequired,
    conversion: rate(creditsRequired / Math.max(extraComments, 1)),
    reachable: creditsRequired <= extraComments,
  };
}

/** The named axis on a `byAxis` table, so the reading says `context` and `category` rather than `axis`. */
const namedOn = (byAxis, key) => byAxis.map((row) => ({ [key]: row.axis, count: row.count }));

/**
 * **The credit bar read a second way: the at-line family counts calibrated on the corpus category, beside the
 * context-stratified aim and the verdict both reach.**
 *
 * Throws rather than returning a reading whose calibration does not follow from the seats it quotes, whose context
 * arm disagrees with `creditAim` on the same inputs, or whose prose does not quote the figures it publishes.
 */
export function creditCalibrate({ price, anatomy }) {
  const aim = creditAim({ price, anatomy });
  const rows = anatomy.sample.rows;
  const rowSet = aim.rowSet;
  const bar = {
    cut: aim.incumbent.cut,
    emitted: aim.incumbent.emitted,
    tp: aim.incumbent.tp,
    f1: aim.incumbent.f1,
    goldens: rowSet.goldens,
    target: aim.target,
    foldCreditsRequired: aim.foldCreditsRequired,
  };

  const population = categoriesFrom(anatomy, rowSet, rows);
  const contextPopulation = aim.population.map((row) => ({
    context: String(row.context),
    atLine: Number(row.atLine),
    sampled: Number(row.sampled),
  }));
  const contextSeats = contextsOn(aim.population);
  const seatsByContext = seatsOn(rows, 'context');
  const seatsByCategory = seatsOn(rows, 'category');
  const categories = categoriesOn(population);

  const families = [];
  const unseen = [];
  for (const family of FAMILIES) {
    const pick = (seat) => seat?.family === family;
    const context = estimateOn(seatsByContext, contextSeats, pick);
    if (context.seats === 0) {
      unseen.push(family);
      continue;
    }
    const category = estimateOn(seatsByCategory, categories, pick);
    const aimed = aim.aims.find((row) => row.family === family);
    if (aimed === undefined)
      throw new Error(
        `the aim holds no row for ${family}, which holds ${String(context.seats)} seat(s) in the sample`,
      );
    if (
      context.estimate !== aimed.estimate ||
      context.low !== aimed.low ||
      context.high !== aimed.high ||
      context.seats !== aimed.seats
    )
      throw new Error(
        `the context strata recompute ${family} to ${fixed1(context.estimate)} (${String(context.low)} to ` +
          `${String(context.high)}) with ${String(context.seats)} seats and the aim publishes ` +
          `${fixed1(aimed.estimate)} (${String(aimed.low)} to ${String(aimed.high)}) with ` +
          `${String(aimed.seats)}, so the two files disagree about the same seats`,
      );
    const contextShape = shapeOf(bar, context.estimate);
    if (
      contextShape.extraComments !== aimed.extraComments ||
      contextShape.creditsRequired !== aimed.creditsRequired ||
      contextShape.reachable !== aimed.reachable
    )
      throw new Error(
        `the context shape recompute of ${family} disagrees with the aim it was read from`,
      );
    const categoryShape = shapeOf(bar, category.estimate);
    families.push({
      family,
      seats: context.seats,
      context: {
        estimate: context.estimate,
        low: context.low,
        high: context.high,
        ...contextShape,
      },
      category: {
        estimate: category.estimate,
        low: category.low,
        high: category.high,
        ...categoryShape,
      },
      byContext: namedOn(context.byAxis, 'context'),
      byCategory: namedOn(category.byAxis, 'category'),
      verdictAgrees: contextShape.reachable === categoryShape.reachable,
    });
  }
  families.sort(
    (left, right) =>
      right.category.extraComments - left.category.extraComments ||
      (left.family < right.family ? -1 : 1),
  );
  if (unseen.join(',') !== aim.unseen.join(','))
    throw new Error(
      `the sample reads ${unseen.join(',') || '(none)'} unseen and the aim reads ` +
        `${aim.unseen.join(',') || '(none)'}, so the two readings counted different seats`,
    );

  const agreed = families.filter((row) => row.verdictAgrees).length;
  const against = families.filter((row) => !row.verdictAgrees).map((row) => row.family);
  const closing =
    against.length === 0
      ? `the two readings agree on the verdict for every family: ${families
          .filter((row) => row.context.reachable)
          .map((row) => row.family)
          .join(', ')} reachable, ${families
          .filter((row) => !row.context.reachable)
          .map((row) => row.family)
          .join(', ')} not`
      : `the two readings agree on the verdict for ${String(agreed)} of ${String(families.length)} families and ` +
        `differ on ${against.join(', ')}`;

  const why = [
    `the bar is ${bar.target.toFixed(4)} at ${String(bar.emitted)} comments and ${String(bar.goldens)} goldens; ` +
      `the context strata and the ${String(population.length)} corpus categories read the same ` +
      `${String(rowSet.sample)} labelled seats two ways`,
    ...families.map(
      (row) =>
        `the ${row.family} family holds ${fixed1(row.category.estimate)} at-line goldens calibrated on category ` +
        `(${fixed1(row.category.low)} to ${fixed1(row.category.high)} at 95 %), against ` +
        `${fixed1(row.context.estimate)} from the context strata; a device aimed at it writes ` +
        `${String(row.category.extraComments)} comments and must convert ` +
        `${String(row.category.creditsRequired)} of them ` +
        `(${(row.category.conversion * 100).toFixed(2)} %) - ` +
        `${row.category.reachable ? 'inside the family' : 'more credits than the family holds'}`,
    ),
    closing,
  ];

  return {
    version: READING_VERSION,
    comment: [
      '**The credit bar read a second way: the at-line family counts calibrated on the corpus category beside the context-stratified aim.**',
      '',
      'The inputs are `benchmarks/aacr-credit-price.json` (the priced bar and the incumbent) and',
      '`benchmarks/aacr-absent-anatomy.json` (the at-line context and category populations and the labelled sample of',
      'forty seats). No model is called; the context arm is recomputed from the same seats and checked against',
      '`benchmarks/aacr-credit-aim.json`.',
      '',
      'The category calibration is `Σ_c N_c · m_c / n_c` over the at-line categories, with each category’s Wilson',
      'interval scaled to its population. `verdictAgrees` says whether a family-only device reaches the bar at the',
      'category estimate and at the context estimate alike.',
    ],
    rowSet: { ...rowSet },
    incumbent: { cut: bar.cut, emitted: bar.emitted, tp: bar.tp, f1: bar.f1 },
    target: bar.target,
    foldCreditsRequired: bar.foldCreditsRequired,
    contextPopulation,
    population,
    families,
    unseen,
    why,
  };
}

/**
 * **The identities, asserted where a test can reach them.**
 *
 * Every estimate and bound is recomputed from the per-axis counts the file quotes and the populations it names; every
 * shape is re-solved against the bar at its own comment count; the prose is read for the figures it claims.
 */
export function assertCreditCalibrate(reading) {
  if (reading?.version !== READING_VERSION)
    throw new Error(
      `the reading says ${String(reading?.version)}, which is not this instrument's version`,
    );
  const {
    rowSet,
    incumbent,
    target,
    foldCreditsRequired,
    contextPopulation,
    population,
    families,
  } = reading;
  const atLine = Number(rowSet?.atLine ?? 0);
  const sample = Number(rowSet?.sample ?? 0);

  const checkPopulation = (rows, key, label) => {
    if (!Array.isArray(rows) || rows.length === 0)
      throw new Error(`the reading holds no ${label} population table`);
    const names = rows.map((row) => String(row?.[key] ?? ''));
    if (names.some((name) => name === ''))
      throw new Error(`the ${label} population has a row with no name`);
    if (new Set(names).size !== names.length)
      throw new Error(`two ${label} population rows share a name`);
    for (const row of rows) {
      if (!Number.isInteger(row?.atLine) || row.atLine < 1)
        throw new Error(`the ${label} row ${String(row?.[key])} has no integer population`);
      if (!Number.isInteger(row?.sampled) || row.sampled < 1)
        throw new Error(`the ${label} row ${String(row?.[key])} has no sampled seat`);
      if (row.sampled > row.atLine)
        throw new Error(
          `the ${label} row ${String(row?.[key])} samples ${String(row.sampled)} of ${String(row.atLine)}`,
        );
    }
    const populationSum = rows.reduce((total, row) => total + row.atLine, 0);
    if (populationSum !== atLine)
      throw new Error(
        `the ${label} rows sum to ${String(populationSum)} and the rowSet says ${String(atLine)}`,
      );
    const sampledSum = rows.reduce((total, row) => total + row.sampled, 0);
    if (sampledSum !== sample)
      throw new Error(
        `the ${label} sampled seats sum to ${String(sampledSum)} and the sample says ${String(sample)}`,
      );
    return new Map(rows.map((row) => [String(row[key]), row]));
  };

  const byContext = checkPopulation(contextPopulation, 'context', 'context');
  const byCategory = checkPopulation(population, 'category', 'category');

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
  if (!Array.isArray(families) || families.length === 0)
    throw new Error('the reading holds no family table, so it answers nothing');
  if (new Set(families.map((row) => row.family)).size !== families.length)
    throw new Error('two family rows share a name');

  const recheck = (row, arm, table, key, label) => {
    let seats = 0;
    let estimate = 0;
    let low = 0;
    let high = 0;
    for (const entry of row[key] ?? []) {
      const node = table.get(String(entry?.[key === 'byContext' ? 'context' : 'category'] ?? ''));
      if (node === undefined) throw new Error(`${row.family} quotes an unknown ${label} stratum`);
      const held = Number(entry.count ?? 0);
      const bounds = wilson(held, node.sampled);
      const weight = node.atLine / node.sampled;
      seats += held;
      estimate += weight * held;
      low += weight * bounds.low * node.sampled;
      high += weight * bounds.high * node.sampled;
    }
    if (seats !== row.seats)
      throw new Error(
        `${row.family}'s ${label} counts sum to ${String(seats)} and its seats say ${String(row.seats)}`,
      );
    if (arm.estimate !== tenth(estimate) || arm.low !== tenth(low) || arm.high !== tenth(high))
      throw new Error(
        `${row.family} publishes a ${label} estimate or interval its own counts deny`,
      );
  };

  let seatsCounted = 0;
  let reachableCounted = 0;
  for (const row of families) {
    if (!FAMILIES.includes(row.family)) throw new Error(`${String(row.family)} is not a family`);
    recheck(row, row.context, byContext, 'byContext', 'context');
    recheck(row, row.category, byCategory, 'byCategory', 'category');
    seatsCounted += row.seats;
    for (const arm of [row.context, row.category]) {
      if (arm.extraComments !== Math.round(arm.estimate))
        throw new Error(`${row.family} writes a comment count its own estimate denies`);
      if (arm.commentsAfter !== incumbent.emitted + arm.extraComments)
        throw new Error(`${row.family} publishes a comment count its own shape denies`);
      const expected = Math.max(
        0,
        Math.ceil((Math.round(target * 10_000) * (arm.commentsAfter + rowSet.goldens)) / 20_000) -
          incumbent.tp,
      );
      if (arm.creditsRequired !== expected)
        throw new Error(
          `${row.family} publishes ${String(arm.creditsRequired)} credits where its own counts and the target ` +
            `produce ${String(expected)}`,
        );
      if (arm.conversion !== rate(arm.creditsRequired / Math.max(arm.extraComments, 1)))
        throw new Error(`${row.family} publishes a conversion its own counts deny`);
      if (arm.reachable !== arm.creditsRequired <= arm.extraComments)
        throw new Error(`${row.family} is marked reachable against a family it exceeds`);
    }
    if (row.verdictAgrees !== (row.context.reachable === row.category.reachable))
      throw new Error(`${row.family} publishes a verdict agreement its own arms deny`);
    if (row.verdictAgrees) reachableCounted += 1;
  }
  if (seatsCounted !== sample)
    throw new Error(
      `the family seats sum to ${String(seatsCounted)} and the sample holds ${String(sample)}`,
    );

  const opening = String(reading.why?.[0] ?? '');
  for (const figure of [
    target.toFixed(4),
    String(incumbent.emitted),
    String(rowSet.goldens),
    String(sample),
  ])
    if (!opening.includes(figure))
      throw new Error(
        `the opening sentence does not quote ${figure}, so the prose and the table are two claims about one fact`,
      );
  for (const row of families) {
    const sentence = String(
      reading.why?.find((line) => line.startsWith(`the ${row.family} family holds`)) ?? '',
    );
    for (const figure of [
      fixed1(row.category.estimate),
      fixed1(row.category.low),
      fixed1(row.category.high),
      fixed1(row.context.estimate),
      String(row.category.extraComments),
      String(row.category.creditsRequired),
    ])
      if (!sentence.includes(figure))
        throw new Error(`the ${row.family} sentence does not quote ${figure}`);
  }
  const closing = String(reading.why?.[reading.why.length - 1] ?? '');
  const agreed = reachableCounted;
  if (agreed === families.length) {
    if (!closing.includes('agree on the verdict for every family'))
      throw new Error('the closing sentence does not say the two readings agree on every family');
  } else if (!closing.includes(`${String(agreed)} of ${String(families.length)} families`))
    throw new Error('the closing sentence does not quote how many families agree');

  return (
    `credit calibrate green: bar ${target.toFixed(4)} (fold ${String(foldCreditsRequired)} credits); ` +
    families
      .map(
        (row) =>
          `${row.family} ${fixed1(row.category.estimate)} cal / ${fixed1(row.context.estimate)} ctx -> ` +
          `${String(row.category.extraComments)} comments, ${String(row.category.creditsRequired)} credits ` +
          `(${(row.category.conversion * 100).toFixed(2)} %)`,
      )
      .join('; ') +
    `; ${String(agreed)} of ${String(families.length)} agree`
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
      'usage: node scripts/aacr-credit-calibrate.mjs --price <price.json> --anatomy <anatomy.json> ' +
        '[--out <file.json>] [--check <file.json>] [--assert <file.json>]\n',
    );
    process.exit(2);
  }

  const reading = creditCalibrate({
    price: JSON.parse(readFileSync(options.price, 'utf8')),
    anatomy: JSON.parse(readFileSync(options.anatomy, 'utf8')),
  });
  const rendered = `${JSON.stringify(reading, null, 2)}\n`;

  if (options.out !== '') {
    writeFileSync(options.out, rendered);
    process.stdout.write(`AACR-CREDIT-CALIBRATE ${options.out} written\n`);
  }

  if (options.check !== '') {
    const committed = readFileSync(options.check, 'utf8');
    if (committed !== rendered) {
      process.stderr.write(
        `${options.check} is not the recomputation: the committed price and anatomy applied to this calibration ` +
          'differ, so one of them moved without the other\n',
      );
      process.exit(1);
    }
    process.stdout.write(`${options.check} is the recomputation, byte for byte (idem)\n`);
  }

  if (options.assert !== '') {
    try {
      process.stdout.write(
        `${assertCreditCalibrate(JSON.parse(readFileSync(options.assert, 'utf8')))}\n`,
      );
    } catch (error) {
      process.stderr.write(
        `${options.assert} failed its own arithmetic: ${String(error?.message ?? error)}\n`,
      );
      process.exit(1);
    }
  }

  process.stdout.write(
    `AACR-CREDIT-CALIBRATE bar ${reading.target.toFixed(4)}: ` +
      reading.families
        .map(
          (row) =>
            `${row.family} ${fixed1(row.category.estimate)} cal / ${fixed1(row.context.estimate)} ctx needs ` +
            `${String(row.category.creditsRequired)} of ${String(row.category.extraComments)} ` +
            `(${(row.category.conversion * 100).toFixed(2)} %)`,
        )
        .join('; ') +
      '\n',
  );
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2));
}
