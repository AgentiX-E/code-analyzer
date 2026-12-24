#!/usr/bin/env node
// @code-analyzer — The at-line absent goldens read from the comment that covers them, and the price of a blind pass
//
// **The bucket every earlier device aimed at, read on the other side of the table.** §266/§267 placed the 434 at-line
// absent goldens - reference comments the judge did not credit and whose path and line one of our comments covers - and
// a forty-seat hand read said thirty-nine of them ask for a different claim. Every round since asked the *generator*
// a question ("write another claim", "write a remark"); none asked what the **covering comment** looks like. That is
// the question this instrument joins from files the repository already paid for: the pool's findings carry the lane,
// the category, the severity, the fold size and the actionability of each comment, the corpus index carries each
// golden's path, line, context level and category, and the labels carry the hand-read family of forty seats.
//
// **Three facts it publishes, in the order the queue reads them:**
//
// 1. **Who covers the 434 seats.** Lane, category, severity, fold size, actionability - and whether the covering
//    comment is a folded comment, because a folded comment carries three concerns and can only be credited once.
// 2. **The seat's own corpus facts**: the golden's category (Maintainability and Readability is the largest) and its
//    context level (Diff / File / Repo), crossed with the lane that covers it.
// 3. **The price of a blind pass.** A device that cannot see the answer key writes one comment per site it fires on;
//    this section solves the credit bar for each candidate site class (`one comment per folded site`, per three-concern
//    site, per architecture-led site, per commented site) and prints how many of its sites hold any at-line absent
//    golden at all. A class whose sites mostly hold none needs a conversion close to one hundred per cent of the
//    goldens it touches, which is the arithmetic that says a blind second-claim pass cannot pay the bar.
//
// **What it cannot do.** It reads verdicts and metadata, not comment text: the labels are forty seats drawn by hand
// from a population of 434, and the ratios published here are exact counts over the 185-row / 1 419-golden pool that
// both the record and the pool hold. It invents nothing, buys nothing, and calls no model: the gate that keeps the
// file true costs $0.

import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/** The artifact this instrument's answer is written to and checked against. */
export const READING_VERSION = 'aacr-atline-cover-v1';

/** The unioned pool of the two AACR slices: every finding, its verdicts and the goldens per pull request. */
export const POOL_PATH = 'benchmarks/aacr-pool-196.json';

/** The competitor record: its `pulls` keys define the rows the record and the pool both hold. */
export const RECORD_PATH = 'benchmarks/aacr/competitor-baseline.json';

/** The corpus projection: per golden its path, its two line numbers, its context level and its category, never text. */
export const CORPUS_PATH = 'benchmarks/aacr/corpus-index.json';

/** The hand-read labels: forty at-line absent seats, each a family and a relation. */
export const LABELS_PATH = 'benchmarks/aacr/absent-sample-labels.json';

/** The priced credit bar: the incumbent point and the promotion target every device is solved against. */
export const PRICE_PATH = 'benchmarks/aacr-credit-price.json';

/** How close to a golden's line a comment counts as covering it, the same window `aacr-absent-anatomy.mjs` uses. */
const NEAR_LINES = 3;

const rate = (value) => Math.round(value * 10_000) / 10_000;
const pct = (value) => `${(value * 100).toFixed(2)} %`;

/** The golden's own line: `from_line`, or the only line it has when it is written as a range end. */
const lineOf = (comment) => comment?.from_line ?? comment?.to_line ?? null;

/** Whether one of our findings sits on the golden's line or within `NEAR_LINES` of it. */
const covers = (finding, line) => {
  if (line === null) return true;
  const start = Number(finding?.startLine ?? 0);
  const end = Number(finding?.endLine ?? start);
  return (start <= line && end >= line) || Math.abs(start - line) <= NEAR_LINES;
};

/** A stable order in which the covering comment is picked when two findings cover one seat. */
const byPick = (left, right) =>
  Number(right?.score ?? 0) - Number(left?.score ?? 0) ||
  Number(left?.startLine ?? 0) - Number(right?.startLine ?? 0) ||
  Number(left?.endLine ?? 0) - Number(right?.endLine ?? 0);

/** One partition of the seats: count and share, largest first, ties broken by name so the file is stable. */
function partition(rows, valueOf) {
  const counts = new Map();
  for (const row of rows) {
    const key = valueOf(row);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([key, count]) => ({ key, count, share: rate(count / rows.length) }))
    .sort((left, right) => right.count - left.count || left.key.localeCompare(right.key));
}

/**
 * **The four classes a blind second-claim pass could fire on.**
 *
 * Each class is a predicate over the covering comment, because a device that cannot see the answer key fires on every
 * comment of that class and not on the seats alone. `sites` is therefore counted over the pool's comments and
 * `atLineOnSites` over the seats - the ratio between them is how much of what the device writes lands anywhere near a
 * golden it could possibly earn.
 */
function deviceClasses() {
  return [
    { label: 'one-comment-per-folded-site', predicate: (comment) => comment.folded > 1 },
    { label: 'one-comment-per-three-concern-site', predicate: (comment) => comment.folded >= 3 },
    {
      label: 'one-comment-per-architecture-led-site',
      predicate: (comment) => comment.lane === 'architecture',
    },
    { label: 'one-comment-per-commented-site', predicate: () => true },
  ];
}

/** The credits the bar asks for after `extraComments` more comments at the incumbent point. */
function creditsFor(point, extraComments) {
  const scaled =
    Math.round(point.target * 10_000) * (point.comments + extraComments + point.goldens);
  return Math.max(0, Math.ceil(scaled / 20_000) - point.truePositives);
}

/**
 * **The reading, computed from the five committed files.**
 *
 * The row set is the record's `pulls` keys intersected with the pool's `goldensByPull`; the covering comment is picked
 * by score and then by line so the join is a function of the files and not of an iteration order; a golden the judge
 * credited anywhere in its pull request is credited and therefore never a seat.
 */
export function atLineCover({ pool, record, corpus, labels, price }) {
  const recorded = new Set(Object.keys(record?.pulls ?? {}));
  if (recorded.size === 0)
    throw new Error('the record holds no pull requests, so there is no row set');
  const rows = Object.keys(pool?.goldensByPull ?? {})
    .filter((key) => recorded.has(key))
    .sort();
  if (rows.length === 0) throw new Error('the pool and the record share no pull request');

  const corpusByUrl = new Map((corpus?.entries ?? []).map((entry) => [entry?.githubPrUrl, entry]));
  const findingsByPull = new Map();
  const claimedByPull = new Map();
  let findings = 0;
  for (const finding of pool?.rankedFindings ?? []) {
    const pull = String(finding?.pr ?? '');
    if (!findingsByPull.has(pull)) findingsByPull.set(pull, []);
    findingsByPull.get(pull).push(finding);
    if (!claimedByPull.has(pull)) claimedByPull.set(pull, new Set());
    for (const index of finding?.matchedGoldens ?? []) claimedByPull.get(pull).add(Number(index));
  }
  for (const row of rows) findings += (findingsByPull.get(row) ?? []).length;

  let goldens = 0;
  let absent = 0;
  const seats = [];
  const comments = [];
  for (const row of rows) {
    const entry = corpusByUrl.get(row);
    if (entry === undefined) throw new Error(`the corpus index does not carry ${row}`);
    const rowComments = Array.isArray(entry?.comments) ? entry.comments : [];
    goldens += rowComments.length;
    for (const finding of findingsByPull.get(row) ?? [])
      comments.push({
        lane: String(finding?.lane ?? ''),
        folded: Number(finding?.foldedConcerns ?? 1),
      });
    const claimed = claimedByPull.get(row) ?? new Set();
    const onPull = findingsByPull.get(row) ?? [];
    for (let index = 0; index < rowComments.length; index += 1) {
      if (claimed.has(index)) continue;
      absent += 1;
      const comment = rowComments[index];
      const line = lineOf(comment);
      const path = String(comment?.path ?? '');
      const covering = onPull
        .filter((finding) => String(finding?.path ?? '') === path && covers(finding, line))
        .sort(byPick)[0];
      if (covering === undefined) continue;
      seats.push({
        key: `${row}#${String(index)}`,
        lane: String(covering?.lane ?? ''),
        category: String(covering?.category ?? ''),
        severity: String(covering?.severity ?? ''),
        actionable: covering?.actionable === true,
        folded: Number(covering?.foldedConcerns ?? 1),
        goldenCategory: String(comment?.category ?? ''),
        context: String(comment?.context ?? ''),
      });
    }
  }
  if (seats.length === 0)
    throw new Error('no absent golden sits on a comment, so there is no at-line bucket');

  const lanes = partition(seats, (seat) => seat.lane);
  const categories = partition(seats, (seat) => seat.category);
  const severities = partition(seats, (seat) => seat.severity);
  const goldenCategories = partition(seats, (seat) => seat.goldenCategory);
  const contexts = partition(seats, (seat) => seat.context);
  const actionable = [
    { value: true, count: 0 },
    { value: false, count: 0 },
  ].map((entry) => {
    const count = seats.filter((seat) => seat.actionable === entry.value).length;
    return { value: entry.value, count, share: rate(count / seats.length) };
  });
  const folded = [...new Set(seats.map((seat) => seat.folded))]
    .sort((left, right) => right - left)
    .map((concerns) => {
      const count = seats.filter((seat) => seat.folded === concerns).length;
      return { concerns, count, share: rate(count / seats.length) };
    });
  const foldedCount = seats.filter((seat) => seat.folded > 1).length;
  const foldedTogether = {
    folded: foldedCount,
    single: seats.length - foldedCount,
    share: rate(foldedCount / seats.length),
  };

  const crossed = (keyOf, label) => {
    const counts = new Map();
    for (const seat of seats) {
      const key = `${keyOf(seat)}\u0000${seat.lane}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return [...counts.entries()]
      .map(([key, count]) => {
        const [first, lane] = key.split('\u0000');
        return { [label]: first, lane, count };
      })
      .sort(
        (left, right) =>
          right.count - left.count || String(left.lane).localeCompare(String(right.lane)),
      );
  };
  const goldenCategoryByLane = crossed((seat) => seat.goldenCategory, 'goldenCategory');
  const contextByLane = crossed((seat) => seat.context, 'context');
  const foldedByLane = crossed((seat) => (seat.folded > 1 ? 'folded' : 'single'), 'fold');

  const labelRows = Array.isArray(labels?.labels) ? labels.labels : [];
  if (labelRows.length === 0)
    throw new Error('the labels file holds no seat, so the sample cannot be joined');
  const seatByKey = new Map(seats.map((seat) => [seat.key, seat]));
  const sampleSeats = [];
  for (const label of labelRows) {
    const key = String(label?.key ?? '');
    const seat = seatByKey.get(key);
    if (seat === undefined)
      throw new Error(`${key} is labelled and is not an at-line absent seat of this pool`);
    sampleSeats.push({
      key,
      family: String(label?.family ?? ''),
      relation: String(label?.relation ?? ''),
      lane: seat.lane,
      folded: seat.folded,
      goldenCategory: seat.goldenCategory,
      context: seat.context,
    });
  }
  const samplePartition = (valueOf) => partition(sampleSeats, valueOf);
  const familyByLane = (() => {
    const counts = new Map();
    for (const seat of sampleSeats) {
      const key = `${seat.family}\u0000${seat.lane}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return [...counts.entries()]
      .map(([key, count]) => {
        const [family, lane] = key.split('\u0000');
        return { family, lane, count, share: rate(count / sampleSeats.length) };
      })
      .sort((left, right) => right.count - left.count || left.family.localeCompare(right.family));
  })();
  const familyByFolded = (() => {
    const counts = new Map();
    for (const seat of sampleSeats) {
      const key = `${seat.family}\u0000${seat.folded > 1 ? 'folded' : 'single'}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return [...counts.entries()]
      .map(([key, count]) => {
        const [family, fold] = key.split('\u0000');
        return { family, fold, count, share: rate(count / sampleSeats.length) };
      })
      .sort((left, right) => right.count - left.count || left.family.localeCompare(right.family));
  })();

  const point = {
    comments: Number(price?.incumbent?.emitted ?? 0),
    truePositives: Number(price?.incumbent?.tp ?? 0),
    goldens: Number(price?.rowSet?.goldens ?? 0),
    target: Number(price?.target ?? 0),
  };
  if (
    !Number.isInteger(point.comments) ||
    point.comments < 1 ||
    !Number.isInteger(point.truePositives) ||
    point.truePositives < 0 ||
    !Number.isInteger(point.goldens) ||
    point.goldens < 1 ||
    !(point.target > 0 && point.target < 1)
  )
    throw new Error('the price file does not carry a usable incumbent point and target');
  if (point.goldens !== goldens)
    throw new Error(
      `the price was solved on ${String(point.goldens)} goldens and the shared rows hold ${String(goldens)}`,
    );
  const devices = deviceClasses().map(({ label, predicate }) => {
    const sites = comments.filter(predicate).length;
    const atLineOnSites = seats.filter(predicate).length;
    if (sites < 1) throw new Error(`${label} fires on no comment of this pool`);
    if (atLineOnSites < 1) throw new Error(`${label} covers none of the at-line seats`);
    const extraComments = sites;
    const creditsRequired = creditsFor(point, extraComments);
    return {
      label,
      sites,
      atLineOnSites,
      extraComments,
      creditsRequired,
      conversion: rate(creditsRequired / extraComments),
      coverage: rate(atLineOnSites / sites),
      needsShare: rate(creditsRequired / atLineOnSites),
      reachable: creditsRequired <= atLineOnSites,
    };
  });

  const top = lanes[0];
  const foldedDevice = devices[0];
  const threeConcern = devices[1];
  const threeSeats = folded.find((row) => row.concerns >= 3)?.count ?? 0;
  const notActionable = actionable.find((row) => row.value === false)?.count ?? 0;
  const foldCredits = creditsFor(point, 0);
  const perComment = rate(point.target / 2);
  const atComment = Number(
    ((point.target * (point.comments + point.goldens)) / 2 - point.truePositives).toFixed(2),
  );

  const why = [
    `The ${String(seats.length)} at-line absent goldens sit on ${String(seats.length)} covering comments among the ` +
      `${String(findings)} this pool emits on ${String(rows.length)} pull requests: the largest lane is ${String(top?.key)} ` +
      `with ${String(top?.count)} (${pct(Number(top?.share ?? 0))}).`,
    `Of the ${String(seats.length)} seats ${String(foldedTogether.folded)} (${pct(foldedTogether.share)}) sit on a comment ` +
      `carrying more than one concern and ${String(threeSeats)} (${pct(Number(folded.find((row) => row.concerns >= 3)?.share ?? 0))}) ` +
      `on one carrying three; ${String(notActionable)} (${pct(Number(actionable.find((row) => row.value === false)?.share ?? 0))}) ` +
      'sit on a comment the actionability gate would remove.',
    `Priced against the bar at ${point.target.toFixed(4)}, a blind pass that writes one comment per folded site writes ` +
      `${String(foldedDevice?.extraComments)} comments to reach ${String(foldedDevice?.atLineOnSites)} at-line goldens ` +
      `(${pct(Number(foldedDevice?.coverage ?? 0))} of its sites) and has to convert ${String(foldedDevice?.creditsRequired)} ` +
      `of them: ${pct(Number(foldedDevice?.needsShare ?? 0))} of the goldens on its sites against ` +
      `${pct(Number(foldedDevice?.conversion ?? 0))} of its own comments.`,
    `A three-concern-site pass writes ${String(threeConcern?.extraComments)} comments for ${String(threeConcern?.atLineOnSites)} ` +
      `goldens and needs ${String(threeConcern?.creditsRequired)} credits (${pct(Number(threeConcern?.needsShare ?? 0))}); the bar ` +
      `needs ${String(foldCredits)} credits at no extra comments, and a per-comment device needs at least ${pct(perComment)} of ` +
      `its added comments plus ${String(atComment)} at no volume.`,
  ];

  return {
    version: READING_VERSION,
    comment: [
      '**The at-line absent goldens read from the comment that covers them, and the price of a blind pass.**',
      '',
      'The pool (`benchmarks/aacr-pool-196.json`), the record, the corpus index and the labels are joined at $0: no',
      'model is called, no finding invented. A seat is an absent golden whose path and line one of our comments covers',
      '(the same window the absent anatomy uses); the covering comment is picked by score and then by line, so the join',
      'is a function of the files. The price section solves the credit bar (`benchmarks/aacr-credit-price.json`) for the',
      'comment count each candidate site class would write, because a blind device fires on every site of its class and',
      'not on the seats alone.',
    ],
    rowSet: { pullRequests: rows.length, goldens, findings, absent, atLine: seats.length },
    covering: {
      lanes: lanes.map((row) => ({ name: row.key, count: row.count, share: row.share })),
      categories: categories.map((row) => ({ name: row.key, count: row.count, share: row.share })),
      severities: severities.map((row) => ({ name: row.key, count: row.count, share: row.share })),
      actionable,
      folded,
      foldedTogether,
      goldenCategories: goldenCategories.map((row) => ({
        name: row.key,
        count: row.count,
        share: row.share,
      })),
      contexts: contexts.map((row) => ({ name: row.key, count: row.count, share: row.share })),
    },
    crossed: { goldenCategoryByLane, contextByLane, foldedByLane },
    sample: {
      size: sampleSeats.length,
      families: samplePartition((seat) => seat.family).map((row) => ({
        name: row.key,
        count: row.count,
        share: row.share,
      })),
      relations: samplePartition((seat) => seat.relation).map((row) => ({
        name: row.key,
        count: row.count,
        share: row.share,
      })),
      familyByLane,
      familyByFolded,
      seats: sampleSeats,
    },
    price: { point, devices },
    why,
  };
}

/**
 * **The identities, asserted where a test can reach them.**
 *
 * Every count is recomputed from the partitions the file publishes, every share from its own count, every device's
 * credits from the bar solved at its own comment count and every prose figure from the table it came from.
 */
export function assertAtLineCover(reading) {
  if (reading?.version !== READING_VERSION)
    throw new Error(`the reading says ${String(reading?.version)}, not ${READING_VERSION}`);
  const { rowSet, covering, crossed, sample, price } = reading;
  const atLine = Number(rowSet?.atLine ?? 0);
  if (!Number.isInteger(atLine) || atLine < 1)
    throw new Error('the reading publishes no at-line count');

  const checkPartition = (rows, key, label) => {
    if (!Array.isArray(rows) || rows.length === 0)
      throw new Error(`the reading holds no ${label} partition`);
    const names = rows.map((row) => String(row?.[key] ?? ''));
    if (new Set(names).size !== names.length) throw new Error(`two ${label} rows share a name`);
    let total = 0;
    for (const row of rows) {
      if (!Number.isInteger(row?.count) || row.count < 1)
        throw new Error(`the ${label} row ${String(row?.[key])} has no positive count`);
      if (row.share !== rate(row.count / atLine))
        throw new Error(
          `the ${label} row ${String(row?.[key])} publishes a share its own count denies`,
        );
      total += row.count;
    }
    if (total !== atLine)
      throw new Error(
        `the ${label} rows sum to ${String(total)} and the at-line count is ${String(atLine)}`,
      );
  };

  checkPartition(covering?.lanes, 'name', 'lane');
  checkPartition(covering?.categories, 'name', 'category');
  checkPartition(covering?.severities, 'name', 'severity');
  checkPartition(covering?.goldenCategories, 'name', 'golden category');
  checkPartition(covering?.contexts, 'name', 'context');
  if (!Array.isArray(covering?.folded) || covering.folded.length === 0)
    throw new Error('the reading holds no fold partition');
  let foldedSeats = 0;
  for (const row of covering.folded) {
    if (!Number.isInteger(row?.concerns) || row.concerns < 1)
      throw new Error('a fold row carries no concern count');
    if (!Number.isInteger(row?.count) || row.count < 1)
      throw new Error(`the fold row ${String(row.concerns)} has no positive count`);
    if (row.share !== rate(row.count / atLine))
      throw new Error(
        `the fold row ${String(row.concerns)} publishes a share its own count denies`,
      );
    foldedSeats += row.count;
  }
  if (foldedSeats !== atLine)
    throw new Error(
      `the fold rows sum to ${String(foldedSeats)} and the at-line count is ${String(atLine)}`,
    );
  const together = covering.foldedTogether;
  const foldedSum = covering.folded
    .filter((row) => row.concerns > 1)
    .reduce((sum, row) => sum + row.count, 0);
  if (together?.folded !== foldedSum)
    throw new Error('the folded-together count is not the sum of the rows above one concern');
  if (together?.single !== atLine - foldedSum)
    throw new Error('the single-concern count is not the rest of the at-line count');
  if (together?.share !== rate(foldedSum / atLine))
    throw new Error('the folded-together share is not its own count over the at-line count');
  const actionable = (covering?.actionable ?? []).filter((row) => row?.value === false)[0];
  const actionableTrue = (covering?.actionable ?? []).filter((row) => row?.value === true)[0];
  if (actionable === undefined || actionableTrue === undefined)
    throw new Error('the actionability partition is missing a value');
  if (actionable.count + actionableTrue.count !== atLine)
    throw new Error('the actionability partition does not sum to the at-line count');
  for (const row of [actionable, actionableTrue])
    if (row.share !== rate(row.count / atLine))
      throw new Error('the actionability share is not its own count over the at-line count');

  for (const [label, table, key] of [
    ['golden category by lane', crossed?.goldenCategoryByLane, 'goldenCategory'],
    ['context by lane', crossed?.contextByLane, 'context'],
    ['fold by lane', crossed?.foldedByLane, 'fold'],
  ]) {
    if (!Array.isArray(table) || table.length === 0)
      throw new Error(`the reading holds no ${label} table`);
    if (
      table.some(
        (row) => typeof row?.[key] !== 'string' || row[key] === '' || typeof row?.lane !== 'string',
      )
    )
      throw new Error(`the ${label} table has a row without its axes`);
    const total = table.reduce((sum, row) => sum + Number(row?.count ?? 0), 0);
    if (total !== atLine)
      throw new Error(
        `the ${label} table sums to ${String(total)} and the at-line count is ${String(atLine)}`,
      );
  }
  const goldenByLane = new Map();
  for (const row of crossed.goldenCategoryByLane) {
    const name = String(row.goldenCategory);
    goldenByLane.set(name, (goldenByLane.get(name) ?? 0) + Number(row.count));
  }
  for (const row of covering.goldenCategories)
    if (goldenByLane.get(row.name) !== row.count)
      throw new Error(`the golden category ${row.name} does not agree with its lane cross-tab`);
  const contextByLane = new Map();
  for (const row of crossed.contextByLane) {
    const name = String(row.context);
    contextByLane.set(name, (contextByLane.get(name) ?? 0) + Number(row.count));
  }
  for (const row of covering.contexts)
    if (contextByLane.get(row.name) !== row.count)
      throw new Error(`the context ${row.name} does not agree with its lane cross-tab`);
  const foldByLane = new Map();
  for (const row of crossed.foldedByLane) {
    const name = String(row.fold);
    foldByLane.set(name, (foldByLane.get(name) ?? 0) + Number(row.count));
  }
  if (foldByLane.get('folded') !== together.folded || foldByLane.get('single') !== together.single)
    throw new Error('the fold cross-tab does not agree with the fold partition');

  const seats = sample?.seats;
  if (!Array.isArray(seats) || seats.length === 0)
    throw new Error('the reading holds no labelled seat');
  if (sample.size !== seats.length) throw new Error('the sample size is not its own seat count');
  if (new Set(seats.map((seat) => seat?.key)).size !== seats.length)
    throw new Error('two labelled seats share a key');
  for (const seat of seats)
    for (const field of ['key', 'family', 'relation', 'lane', 'goldenCategory', 'context'])
      if (typeof seat?.[field] !== 'string' || seat[field] === '')
        throw new Error(`a labelled seat has no ${field}`);
  if (seats.some((seat) => !Number.isInteger(seat?.folded) || seat.folded < 1))
    throw new Error('a labelled seat has no fold size');
  const checkSample = (rows, key, label) => {
    if (!Array.isArray(rows) || rows.length === 0)
      throw new Error(`the sample holds no ${label} table`);
    if (rows.reduce((sum, row) => sum + Number(row?.count ?? 0), 0) !== seats.length)
      throw new Error(`the ${label} table does not sum to the sample size`);
    for (const row of rows)
      if (row.share !== rate(row.count / seats.length))
        throw new Error(
          `the ${label} row ${String(row?.[key])} publishes a share its own count denies`,
        );
  };
  checkSample(sample.families, 'name', 'family');
  checkSample(sample.relations, 'name', 'relation');
  checkSample(sample.familyByLane, 'lane', 'family-by-lane');
  checkSample(sample.familyByFolded, 'fold', 'family-by-fold');
  const familyOf = new Map();
  for (const seat of seats) familyOf.set(seat.family, (familyOf.get(seat.family) ?? 0) + 1);
  for (const row of sample.families)
    if (familyOf.get(row.name) !== row.count)
      throw new Error(`the family ${row.name} does not agree with its labelled seats`);

  const point = price?.point ?? {};
  if (
    !Number.isInteger(point.comments) ||
    point.comments < 1 ||
    !Number.isInteger(point.truePositives) ||
    point.truePositives < 0 ||
    !Number.isInteger(point.goldens) ||
    point.goldens < 1 ||
    !(point.target > 0 && point.target < 1)
  )
    throw new Error('the price point is not a usable incumbent and target');
  if (point.goldens !== rowSet.goldens)
    throw new Error('the price point was solved on a different number of goldens');
  const devices = price?.devices;
  if (!Array.isArray(devices) || devices.length === 0)
    throw new Error('the reading prices no device');
  for (const device of devices) {
    if (!Number.isInteger(device?.sites) || device.sites < 1)
      throw new Error(`${String(device?.label)} fires on no site`);
    if (
      !Number.isInteger(device?.atLineOnSites) ||
      device.atLineOnSites < 1 ||
      device.atLineOnSites > atLine
    )
      throw new Error(`${String(device?.label)} covers an at-line count its own bucket denies`);
    if (device.extraComments !== device.sites)
      throw new Error(`${String(device?.label)} writes a comment count other than its site count`);
    const expected = creditsFor(point, device.extraComments);
    if (device.creditsRequired !== expected)
      throw new Error(
        `${String(device?.label)} publishes credits its own counts and the target deny`,
      );
    if (device.conversion !== rate(device.creditsRequired / device.extraComments))
      throw new Error(`${String(device?.label)} publishes a conversion its own counts deny`);
    if (device.coverage !== rate(device.atLineOnSites / device.sites))
      throw new Error(`${String(device?.label)} publishes a coverage its own counts deny`);
    if (device.needsShare !== rate(device.creditsRequired / device.atLineOnSites))
      throw new Error(`${String(device?.label)} publishes a need share its own counts deny`);
    if (device.reachable !== device.creditsRequired <= device.atLineOnSites)
      throw new Error(`${String(device?.label)} is marked reachable against its own goldens`);
  }
  if (devices[0]?.label !== 'one-comment-per-folded-site')
    throw new Error('the prose prices the folded-site class, which is not the first device');

  const why = Array.isArray(reading.why) ? reading.why.map(String) : [];
  if (why.length < 4) throw new Error('the reading carries fewer than four prose lines');
  const figuresIn = (index, figures, label) => {
    for (const figure of figures)
      if (!why[index].includes(figure))
        throw new Error(`the ${label} sentence does not quote ${figure}`);
  };
  const top = covering.lanes[0];
  figuresIn(
    0,
    [
      String(atLine),
      String(rowSet.findings),
      String(rowSet.pullRequests),
      String(top.count),
      pct(top.share),
    ],
    'opening',
  );
  figuresIn(
    1,
    [String(together.folded), pct(together.share), String(actionable.count), pct(actionable.share)],
    'fold',
  );
  const foldedDevice = devices[0];
  figuresIn(
    2,
    [
      point.target.toFixed(4),
      String(foldedDevice.extraComments),
      String(foldedDevice.atLineOnSites),
      pct(foldedDevice.coverage),
      String(foldedDevice.creditsRequired),
      pct(foldedDevice.needsShare),
      pct(foldedDevice.conversion),
    ],
    'price',
  );
  figuresIn(
    3,
    [
      String(devices[1].extraComments),
      String(devices[1].atLineOnSites),
      String(devices[1].creditsRequired),
      pct(devices[1].needsShare),
      pct(rate(point.target / 2)),
    ],
    'shape',
  );

  return (
    `at-line cover green: ${String(atLine)} seats on ${String(seats.length)} labelled seats; top lane ` +
    `${top.name} ${String(top.count)} (${pct(top.share)}); folded ${String(together.folded)}; ` +
    devices
      .map(
        (device) =>
          `${device.label} ${String(device.extraComments)} sites -> ${String(device.creditsRequired)} credits ` +
          `(${(device.conversion * 100).toFixed(2)} % of comments, ${(device.needsShare * 100).toFixed(2)} % of goldens)`,
      )
      .join('; ')
  );
}

/* ---------------------------------------------------------------------------------------------------------------- */
/* CLI                                                                                                               */
/* ---------------------------------------------------------------------------------------------------------------- */

function argumentsOf(argv) {
  const options = {
    pool: '',
    record: '',
    corpus: '',
    labels: '',
    price: '',
    out: '',
    check: '',
    assert: '',
  };
  for (let at = 0; at < argv.length; at += 1) {
    const flag = argv[at];
    const value = argv[at + 1] ?? '';
    if (flag === '--pool') options.pool = value;
    else if (flag === '--record') options.record = value;
    else if (flag === '--corpus') options.corpus = value;
    else if (flag === '--labels') options.labels = value;
    else if (flag === '--price') options.price = value;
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
  if (
    options.pool === '' ||
    options.record === '' ||
    options.corpus === '' ||
    options.labels === '' ||
    options.price === ''
  ) {
    process.stderr.write(
      'usage: node scripts/aacr-atline-cover.mjs --pool <pool.json> --record <baseline.json> --corpus <index.json> ' +
        '--labels <labels.json> --price <price.json> [--out <file.json>] [--check <file.json>] [--assert <file.json>]\n',
    );
    process.exit(2);
  }

  const reading = atLineCover({
    pool: JSON.parse(readFileSync(options.pool, 'utf8')),
    record: JSON.parse(readFileSync(options.record, 'utf8')),
    corpus: JSON.parse(readFileSync(options.corpus, 'utf8')),
    labels: JSON.parse(readFileSync(options.labels, 'utf8')),
    price: JSON.parse(readFileSync(options.price, 'utf8')),
  });
  const rendered = `${JSON.stringify(reading, null, 2)}\n`;

  if (options.out !== '') {
    writeFileSync(options.out, rendered);
    process.stdout.write(`AACR-ATLINE-COVER ${options.out} written\n`);
  }

  if (options.check !== '') {
    const committed = readFileSync(options.check, 'utf8');
    if (committed !== rendered) {
      process.stderr.write(
        `${options.check} is not the recomputation: the committed pool, record, corpus, labels and price applied ` +
          'to this join differ, so one of them moved without the other\n',
      );
      process.exit(1);
    }
    process.stdout.write(`${options.check} is the recomputation, byte for byte (idem)\n`);
  }

  if (options.assert !== '') {
    try {
      process.stdout.write(
        `${assertAtLineCover(JSON.parse(readFileSync(options.assert, 'utf8')))}\n`,
      );
    } catch (error) {
      process.stderr.write(
        `${options.assert} failed its own arithmetic: ${String(error?.message ?? error)}\n`,
      );
      process.exit(1);
    }
  }

  const top = reading.covering.lanes[0];
  process.stdout.write(
    `AACR-ATLINE-COVER ${String(reading.rowSet.atLine)} at-line absent goldens on ${String(reading.rowSet.findings)} ` +
      `comments (${String(reading.rowSet.pullRequests)} pull requests): top lane ${top.name} ${String(top.count)}; ` +
      `folded ${String(reading.covering.foldedTogether.folded)}; blind folded-site pass ` +
      `${String(reading.price.devices[0].extraComments)} comments -> ` +
      `${String(reading.price.devices[0].creditsRequired)} credits\n`,
  );
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2));
}
