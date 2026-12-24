#!/usr/bin/env node
// @code-analyzer — The claim-rewriting and coverage devices priced at $0: could a pass over the sites we already
// comment, or over the diff's unmentioned symbols, convert the credits the Martian floor asks for?
//
// **The question §393 leaves behind.** The folded reading agent at emission budget 7 missed 110 goldens in the
// four-round run (R-336, run `51567938800`, 160 / 63, 0.3784 / 0.3899) and 111 in the six-round run (R-337, run
// `51589771126`, 165 / 62, 0.3669 / 0.3653). §393 placed every miss in one of three buckets — cut by the budget, named
// by a comment the judge did not credit to it, or named by no comment — and priced the gap as 2 and 4 existing
// comments becoming credited (all-173) with no comment added. The queued P2 asks whether a **claim-rewriting device**
// (rewrite the comment that already sits on the golden's symbol) or a **coverage device** (write at a symbol no comment
// names) can buy those credits. Both are priced here before either is bought.
//
// **Half A — rewriting.** A missed golden in the named-not-credited bucket has a comment that names one of its
// diff-named symbols. The device under price rewrites that sentence, so the question is whether the sentence already
// states the golden's claim in other words: a golden is **reachable** when an emitted false-positive comment names one
// of its diff-named symbols, and **near-worded** when that comment also names at least half of the golden's specific
// symbols. Near-worded is the rewriting device's addressable set; a comment that names a minority of the subject's
// names is about a different claim, and no rewording of it becomes this one.
//
// **Half B — coverage.** A missed golden in the never-named bucket is named by no comment at all. The device under
// price writes once per unmentioned symbol of the diff, so its site count is the class size: every identifier the
// pull request's own added lines write that no emitted comment names. The credits that fires for are the floor's
// replacement count at `k + sites`, compared against the never-named goldens whose errors are diff-named.
//
// **The rules are fixed before the record.** The rewriting device is `rewrite-open` when the near-worded share of the
// named-not-credited bucket is at least 0.50 on both draws; `rewrite-closed` otherwise. The coverage device is
// `coverage-open` when the credits a pass firing on every unmentioned diff symbol would need are at most the
// never-named diff-named goldens on both draws; `coverage-closed` otherwise. Two controls sit beside each reading:
// the same reach and near-worded rates among the credited goldens (a base rate that does not discriminate) and a
// wrong-pull-request control against a sibling pull request in the same repository (§392.3).
//
//     node scripts/martian-rewrite-price.mjs --out benchmarks/martian-rewrite-price.json
//     node scripts/martian-rewrite-price.mjs --check benchmarks/martian-rewrite-price.json
//     node scripts/martian-rewrite-price.mjs --assert benchmarks/martian-rewrite-price.json

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { FLOORS, readingAt } from './martian-agent-floor.mjs';
import {
  BUDGET,
  CHANGED_PATH,
  CORPUS_PATH,
  DRAWS,
  POSITIVE_PATH,
  frequencyOf,
  readReadSideInputs,
  siblingByPullRequest,
} from './martian-read-side-price.mjs';
import { matchingOf } from './lib/judge-matrix.mjs';
import {
  conversionsNeeded,
  identifiersOf,
  namesSymbol,
  specificSymbols,
  symbolsTheDiffNames,
} from './lib/symbol-anatomy.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

export const REWRITE_VERSION = 'martian-rewrite-price-v1';

/** The near-worded threshold fixed in the pre-registration: half the golden's specific symbols named by the comment. */
export const NEAR_WORDED = 0.5;

/** The thresholds the near-worded decision is swept over, so a reader sees where it flips. */
export const NEAR_SWEEP = Object.freeze([0.02, 0.05, 0.1, 0.25, 0.5]);

/** The comment counts the additive table is printed at. */
export const ADDITIONS = Object.freeze([4, 10, 20, 50, 100, 180, 200]);

/** The two verdicts each half can publish. */
export const VERDICTS = Object.freeze({
  rewriteOpen: 'rewrite-open',
  rewriteClosed: 'rewrite-closed',
  coverageOpen: 'coverage-open',
  coverageClosed: 'coverage-closed',
});

/** The combined verdict when neither half opens. */
export const BOTH_CLOSED = 'devices-closed';

/** The counts each committed draw is pinned at, read at cap 1 (§393's buckets and §394's arithmetic). */
export const PINS = Object.freeze({
  'R-336': {
    comments: 160,
    truePositives: 63,
    f1: 0.3784,
    coreF1: 0.3899,
    credited: 63,
    cutByBudget: 4,
    namedNotCredited: 49,
    neverNamed: 57,
    reach: 35,
    nearWorded: 2,
    namedByCreditedComments: 14,
    namedByLaterRows: 0,
    distinctFalsePositives: 36,
    wrongReach: 0,
    wrongDenominator: 35,
    wrongUncontrolled: 0,
    creditedReach: 21,
    creditedNearWorded: 0,
    creditsAll: 2,
    creditsCore: 0,
    neverNamedDiffNamed: 48,
    diffNames: 8917,
    namedBySlice: 898,
    uncoveredDiffNames: 8019,
    blindCreditsNeeded: 1549,
  },
  'R-337': {
    comments: 165,
    truePositives: 62,
    f1: 0.3669,
    coreF1: 0.3653,
    credited: 62,
    cutByBudget: 4,
    namedNotCredited: 62,
    neverNamed: 45,
    reach: 48,
    nearWorded: 1,
    namedByCreditedComments: 14,
    namedByLaterRows: 0,
    distinctFalsePositives: 48,
    wrongReach: 3,
    wrongDenominator: 48,
    wrongUncontrolled: 0,
    creditedReach: 24,
    creditedNearWorded: 3,
    creditsAll: 4,
    creditsCore: 2,
    neverNamedDiffNamed: 38,
    diffNames: 8917,
    namedBySlice: 904,
    uncoveredDiffNames: 8013,
    blindCreditsNeeded: 1549,
  },
});

const rate = (value) => Math.round(value * 10_000) / 10_000;

/** The median of a non-empty list, or 0 when nothing was read. */
export function medianOf(values) {
  if (!Array.isArray(values) || values.length === 0) return 0;
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.floor(sorted.length / 2)];
}

/** The Jaccard share of the identifiers two sentences name. */
export function identifierOverlapOf(left, right) {
  const a = new Set(left);
  const b = new Set(right);
  if (a.size === 0 && b.size === 0) return 0;
  let shared = 0;
  for (const token of a) if (b.has(token)) shared += 1;
  return shared / (a.size + b.size - shared);
}

/**
 * **One draw priced at both halves.** Every golden of the 173 is either credited by the budget-7 slice or placed in
 * one of §393's three missed buckets; the named-not-credited bucket is measured for rewriting reach, near-wording and
 * the two controls, the never-named bucket and the diff's names for the coverage class size, and the credits each
 * device would need are computed at `k` and at `k + sites`.
 */
export function rewriteAt({
  matrix,
  notes,
  names,
  frequency,
  siblings,
  nearWorded = NEAR_WORDED,
  additions = ADDITIONS,
}) {
  const urls = Object.keys(matrix?.prs ?? {});
  if (urls.length === 0) throw new Error('the matrix holds no pull requests');
  const census = {
    credited: 0,
    cutByBudget: 0,
    namedNotCredited: 0,
    neverNamed: 0,
    reach: 0,
    nearWorded: 0,
    namedByCreditedComments: 0,
    namedByLaterRows: 0,
    wrongReach: 0,
    wrongDenominator: 0,
    wrongUncontrolled: 0,
    creditedReach: 0,
    creditedNearWorded: 0,
    neverNamedDiffNamed: 0,
    diffNames: 0,
    namedBySlice: 0,
  };
  const distinctFalsePositives = new Set();
  const coverages = [];
  const overlaps = [];
  let comments = 0;
  let truePositives = 0;
  for (const url of urls) {
    const rows = matrix.prs[url]?.tools?.['agentix-e']?.rows;
    if (!Array.isArray(rows)) throw new Error(`the matrix holds no agentix-e rows for ${url}`);
    const sentences = notes.get(url);
    if (!Array.isArray(sentences))
      throw new Error(`the matrix names ${url}, which the golden corpus does not hold`);
    const slice = rows.slice(0, BUDGET);
    const sliceOwners = matchingOf(slice).owners;
    const poolOwners = matchingOf(rows).owners;
    const owningRows = new Set(sliceOwners.values());
    const falsePositives = slice.filter((_, index) => !owningRows.has(index));
    comments += slice.length;
    truePositives += sliceOwners.size;
    const own = names.get(url) ?? new Set();
    const sibling = siblings.get(url);
    const siblingRows =
      sibling === undefined
        ? undefined
        : matrix.prs[sibling]?.tools?.['agentix-e']?.rows?.slice(0, BUDGET);
    const namedSlice = new Set();
    for (const row of slice)
      for (const token of identifiersOf(row.text)) if (own.has(token)) namedSlice.add(token);
    census.diffNames += own.size;
    census.namedBySlice += namedSlice.size;
    sentences.forEach((sentence, golden) => {
      const symbols = specificSymbols(sentence, frequency, 1);
      const diffNamed = symbolsTheDiffNames(symbols, own);
      const namesDiff = (row) => diffNamed.some((symbol) => namesSymbol(row.text, symbol));
      const coverageOf = (row) =>
        diffNamed.filter((symbol) => namesSymbol(row.text, symbol)).length /
        Math.max(symbols.length, 1);
      if (sliceOwners.has(golden)) {
        census.credited += 1;
        const naming = falsePositives.filter(namesDiff);
        if (naming.length > 0) census.creditedReach += 1;
        if (naming.some((row) => coverageOf(row) >= nearWorded)) census.creditedNearWorded += 1;
        return;
      }
      if (poolOwners.has(golden)) {
        census.cutByBudget += 1;
        return;
      }
      const namedAnywhere = diffNamed.some((symbol) =>
        rows.some((row) => namesSymbol(row.text, symbol)),
      );
      if (!namedAnywhere) {
        census.neverNamed += 1;
        if (diffNamed.length > 0) census.neverNamedDiffNamed += 1;
        return;
      }
      census.namedNotCredited += 1;
      const naming = falsePositives.filter(namesDiff);
      if (naming.length === 0) {
        if (slice.some(namesDiff)) census.namedByCreditedComments += 1;
        else census.namedByLaterRows += 1;
        return;
      }
      census.reach += 1;
      for (const row of naming)
        distinctFalsePositives.add(
          `${url}|${String(row.path)}:${String(row.line)}|${String(row.i)}`,
        );
      const best = naming
        .map((row) => ({
          coverage: coverageOf(row),
          overlap: identifierOverlapOf(identifiersOf(sentence), identifiersOf(row.text)),
        }))
        .sort((left, right) => right.coverage - left.coverage || right.overlap - left.overlap)[0];
      coverages.push(best.coverage);
      overlaps.push(best.overlap);
      if (best.coverage >= nearWorded) census.nearWorded += 1;
      if (siblingRows === undefined) census.wrongUncontrolled += 1;
      else {
        census.wrongDenominator += 1;
        if (siblingRows.some(namesDiff)) census.wrongReach += 1;
      }
    });
  }
  const prize = conversionsNeeded({
    truePositives,
    emitted: comments,
    goldens: 173,
    target: FLOORS.all,
  });
  const blindCreditsNeeded = conversionsNeeded({
    truePositives,
    emitted: comments + (census.diffNames - census.namedBySlice),
    goldens: 173,
    target: FLOORS.all,
  }).replacement;
  const table = additions.map((added) => ({
    added,
    creditsNeeded: conversionsNeeded({
      truePositives,
      emitted: comments + added,
      goldens: 173,
      target: FLOORS.all,
    }).replacement,
  }));
  const creditsAt = (added) =>
    conversionsNeeded({
      truePositives,
      emitted: comments + added,
      goldens: 173,
      target: FLOORS.all,
    }).replacement;
  let maxAdditionsPayable = creditsAt(0) <= census.neverNamedDiffNamed ? 0 : null;
  if (maxAdditionsPayable !== null)
    for (let added = 1; added <= 2000; added += 1) {
      if (creditsAt(added) > census.neverNamedDiffNamed) break;
      maxAdditionsPayable = added;
    }
  return {
    comments,
    truePositives,
    buckets: {
      credited: census.credited,
      cutByBudget: census.cutByBudget,
      namedNotCredited: census.namedNotCredited,
      neverNamed: census.neverNamed,
    },
    rewrite: {
      named: census.namedNotCredited,
      reach: census.reach,
      reachShare: rate(census.reach / Math.max(census.namedNotCredited, 1)),
      namedByCreditedComments: census.namedByCreditedComments,
      namedByLaterRows: census.namedByLaterRows,
      distinctFalsePositives: distinctFalsePositives.size,
      nearWorded: census.nearWorded,
      nearWordedShare: rate(census.nearWorded / Math.max(census.namedNotCredited, 1)),
      maxSymbolCoverage: rate(Math.max(0, ...coverages)),
      medianSymbolCoverage: rate(medianOf(coverages)),
      maxIdentifierOverlap: rate(Math.max(0, ...overlaps)),
      medianIdentifierOverlap: rate(medianOf(overlaps)),
      wrongPullRequest: {
        reach: census.wrongReach,
        denominator: census.wrongDenominator,
        uncontrolled: census.wrongUncontrolled,
        rate: census.wrongDenominator === 0 ? 0 : rate(census.wrongReach / census.wrongDenominator),
      },
      creditedBaseRate: {
        credited: census.credited,
        reach: census.creditedReach,
        reachRate: census.credited === 0 ? 0 : rate(census.creditedReach / census.credited),
        nearWorded: census.creditedNearWorded,
        nearWordedShare:
          census.credited === 0 ? 0 : rate(census.creditedNearWorded / census.credited),
      },
      creditsNeeded: { all: prize.replacement },
    },
    coverage: {
      neverNamed: census.neverNamed,
      diffNamed: census.neverNamedDiffNamed,
      diffNamedShare: rate(census.neverNamedDiffNamed / Math.max(census.neverNamed, 1)),
      diffNames: census.diffNames,
      namedBySlice: census.namedBySlice,
      uncoveredDiffNames: census.diffNames - census.namedBySlice,
      blindCreditsNeeded,
      additions: table,
      maxAdditionsPayable,
    },
  };
}

/** **The two decisions**, each a function of the draws' readings and the fixed thresholds. */
export function decisionOf(draws, nearWorded = NEAR_WORDED) {
  const rewrite = draws.every((draw) => draw.rewrite.nearWordedShare >= nearWorded)
    ? VERDICTS.rewriteOpen
    : VERDICTS.rewriteClosed;
  const coverage = draws.every(
    (draw) => draw.coverage.blindCreditsNeeded <= draw.coverage.diffNamed,
  )
    ? VERDICTS.coverageOpen
    : VERDICTS.coverageClosed;
  return {
    rewrite,
    coverage,
    overall:
      rewrite === VERDICTS.rewriteClosed && coverage === VERDICTS.coverageClosed
        ? BOTH_CLOSED
        : 'devices-open',
  };
}

/** **The $0 pricing record** over the two committed draws. */
export function rewriteRecord({ matrices, notes, names, categories }) {
  const frequency = frequencyOf(notes);
  const siblings = siblingByPullRequest([...notes.keys()]);
  const draws = DRAWS.map((entry) => {
    const matrix = matrices[entry.key];
    const reading = readingAt({ matrix, categories, budget: BUDGET });
    if (reading.goldens !== 173 || reading.coreGoldens !== 158)
      throw new Error(
        `the corpus holds ${String(reading.goldens)} / ${String(reading.coreGoldens)} goldens, not 173 / 158`,
      );
    const priced = rewriteAt({ matrix, notes, names, frequency, siblings });
    if (priced.comments !== reading.comments || priced.truePositives !== reading.truePositives)
      throw new Error(`${entry.key} priced rows do not match the reading`);
    const all = conversionsNeeded({
      truePositives: reading.truePositives,
      emitted: reading.comments,
      goldens: reading.goldens,
      target: FLOORS.all,
    });
    const core = conversionsNeeded({
      truePositives: reading.coreTruePositives,
      emitted: reading.comments,
      goldens: reading.coreGoldens,
      target: FLOORS.core,
    });
    if (priced.rewrite.creditsNeeded.all !== all.replacement)
      throw new Error(
        `${entry.key} all prize ${String(priced.rewrite.creditsNeeded.all)} does not match the reading (${String(all.replacement)})`,
      );
    if (
      priced.rewrite.reach +
        priced.rewrite.namedByCreditedComments +
        priced.rewrite.namedByLaterRows !==
      priced.rewrite.named
    )
      throw new Error(`${entry.key} rewrite naming does not account for the bucket`);
    return {
      key: entry.key,
      run: entry.run,
      matrix: entry.matrix,
      reading: {
        comments: reading.comments,
        truePositives: reading.truePositives,
        goldens: reading.goldens,
        f1: reading.f1,
        coreTruePositives: reading.coreTruePositives,
        coreGoldens: reading.coreGoldens,
        coreF1: reading.coreF1,
        clearsFloors: reading.clearsFloors,
      },
      buckets: priced.buckets,
      rewrite: {
        ...priced.rewrite,
        creditsNeeded: { all: all.replacement, core: core.replacement },
        conversionNeeded: {
          all: rate(all.replacement / Math.max(priced.rewrite.reach, 1)),
          core: rate(core.replacement / Math.max(priced.rewrite.reach, 1)),
        },
      },
      coverage: priced.coverage,
    };
  });
  const decision = decisionOf(draws);
  const thresholdSweep = NEAR_SWEEP.map((threshold) => ({
    nearWorded: threshold,
    rewrite: decisionOf(draws, threshold).rewrite,
  }));
  const rule =
    `rewrite-open when the near-worded share of the named-not-credited bucket is at least ` +
    `${NEAR_WORDED.toFixed(2)} on both draws; rewrite-closed otherwise. coverage-open when the credits a pass firing ` +
    `on every unmentioned diff symbol would need are at most the never-named diff-named goldens on both draws; ` +
    `coverage-closed otherwise`;
  return {
    version: REWRITE_VERSION,
    measuredAt: '2026-12-24',
    budget: BUDGET,
    thresholds: { nearWorded: NEAR_WORDED, sweep: [...NEAR_SWEEP] },
    source: {
      corpus: CORPUS_PATH,
      positive: POSITIVE_PATH,
      changed: CHANGED_PATH,
      draws: DRAWS.map((entry) => ({ key: entry.key, run: entry.run, matrix: entry.matrix })),
    },
    draws,
    thresholdSweep,
    decision,
    rule,
    summary:
      `near-worded share ${String(draws[0].rewrite.nearWordedShare)} and ` +
      `${String(draws[1].rewrite.nearWordedShare)} (${decision.rewrite}); a blind coverage pass would need ` +
      `${String(draws[0].coverage.blindCreditsNeeded)} and ${String(draws[1].coverage.blindCreditsNeeded)} credits ` +
      `for ${String(draws[0].coverage.diffNamed)} and ${String(draws[1].coverage.diffNamed)} reachable goldens ` +
      `(${decision.coverage})`,
  };
}

/** **What the committed record has to reproduce**, arithmetic and pins alike. */
export function assertRewritePrice(record) {
  if (record?.version !== REWRITE_VERSION)
    throw new Error(`record version is ${JSON.stringify(record?.version)}, not ${REWRITE_VERSION}`);
  if (record.budget !== BUDGET)
    throw new Error(`record budget is ${String(record.budget)}, not ${BUDGET}`);
  if (record.thresholds?.nearWorded !== NEAR_WORDED)
    throw new Error('record near-worded threshold moved');
  if (JSON.stringify(record.thresholds?.sweep) !== JSON.stringify([...NEAR_SWEEP]))
    throw new Error('record threshold sweep moved');
  if (!Array.isArray(record.draws) || record.draws.length !== DRAWS.length)
    throw new Error('record does not hold the two draws');
  record.draws.forEach((draw, at) => {
    const entry = DRAWS[at];
    const pin = PINS[entry.key];
    if (draw.key !== entry.key || draw.run !== entry.run || draw.matrix !== entry.matrix)
      throw new Error(`draw ${String(at)} is not ${entry.key}`);
    const reading = draw.reading ?? {};
    if (
      reading.comments !== pin.comments ||
      reading.truePositives !== pin.truePositives ||
      reading.goldens !== 173 ||
      reading.coreGoldens !== 158
    )
      throw new Error(`${entry.key} reading moved: ${JSON.stringify(reading)}`);
    const f1 = rate((2 * reading.truePositives) / (reading.comments + reading.goldens));
    const coreF1 = rate((2 * reading.coreTruePositives) / (reading.comments + reading.coreGoldens));
    if (reading.f1 !== f1 || reading.f1 !== pin.f1)
      throw new Error(`${entry.key} all F1 ${String(reading.f1)} does not rebuild (${String(f1)})`);
    if (reading.coreF1 !== coreF1 || reading.coreF1 !== pin.coreF1)
      throw new Error(
        `${entry.key} Core F1 ${String(reading.coreF1)} does not rebuild (${String(coreF1)})`,
      );
    if (reading.clearsFloors !== (f1 >= FLOORS.all && coreF1 >= FLOORS.core))
      throw new Error(`${entry.key} clearsFloors does not rebuild`);
    const buckets = draw.buckets ?? {};
    if (
      buckets.credited !== pin.credited ||
      buckets.cutByBudget !== pin.cutByBudget ||
      buckets.namedNotCredited !== pin.namedNotCredited ||
      buckets.neverNamed !== pin.neverNamed
    )
      throw new Error(`${entry.key} buckets moved`);
    if (
      buckets.credited + buckets.cutByBudget + buckets.namedNotCredited + buckets.neverNamed !==
      reading.goldens
    )
      throw new Error(`${entry.key} buckets do not sum to the goldens`);
    const rewrite = draw.rewrite ?? {};
    if (
      rewrite.named !== pin.namedNotCredited ||
      rewrite.reach !== pin.reach ||
      rewrite.nearWorded !== pin.nearWorded ||
      rewrite.namedByCreditedComments !== pin.namedByCreditedComments ||
      rewrite.namedByLaterRows !== pin.namedByLaterRows ||
      rewrite.distinctFalsePositives !== pin.distinctFalsePositives
    )
      throw new Error(`${entry.key} rewrite census moved`);
    if (rewrite.reachShare !== rate(pin.reach / pin.namedNotCredited))
      throw new Error(`${entry.key} rewrite reach share does not rebuild`);
    if (rewrite.nearWordedShare !== rate(pin.nearWorded / pin.namedNotCredited))
      throw new Error(`${entry.key} rewrite near-worded share does not rebuild`);
    if (rewrite.nearWorded > rewrite.reach)
      throw new Error(`${entry.key} near-worded goldens exceed the reachable ones`);
    if (
      rewrite.reach + rewrite.namedByCreditedComments + rewrite.namedByLaterRows !==
      rewrite.named
    )
      throw new Error(`${entry.key} rewrite naming does not account for the bucket`);
    if (
      rewrite.nearWorded === 0
        ? rewrite.maxSymbolCoverage >= NEAR_WORDED
        : rewrite.maxSymbolCoverage < NEAR_WORDED
    )
      throw new Error(`${entry.key} maximum symbol coverage disagrees with the near-worded count`);
    const wrong = rewrite.wrongPullRequest ?? {};
    if (
      wrong.reach !== pin.wrongReach ||
      wrong.denominator !== pin.wrongDenominator ||
      wrong.uncontrolled !== pin.wrongUncontrolled
    )
      throw new Error(`${entry.key} wrong-pull-request control moved`);
    if (wrong.rate !== rate(pin.wrongReach / Math.max(pin.wrongDenominator, 1)))
      throw new Error(`${entry.key} wrong-pull-request rate does not rebuild`);
    const base = rewrite.creditedBaseRate ?? {};
    if (
      base.credited !== pin.credited ||
      base.reach !== pin.creditedReach ||
      base.nearWorded !== pin.creditedNearWorded
    )
      throw new Error(`${entry.key} credited base rate moved`);
    if (base.reachRate !== rate(pin.creditedReach / pin.credited))
      throw new Error(`${entry.key} credited reach rate does not rebuild`);
    if (base.nearWordedShare !== rate(pin.creditedNearWorded / pin.credited))
      throw new Error(`${entry.key} credited near-worded share does not rebuild`);
    if (
      rewrite.creditsNeeded?.all !== pin.creditsAll ||
      rewrite.creditsNeeded?.core !== pin.creditsCore
    )
      throw new Error(`${entry.key} credits needed moved`);
    if (rewrite.conversionNeeded?.all !== rate(pin.creditsAll / pin.reach))
      throw new Error(`${entry.key} all conversion needed does not rebuild`);
    if (rewrite.conversionNeeded?.core !== rate(pin.creditsCore / pin.reach))
      throw new Error(`${entry.key} Core conversion needed does not rebuild`);
    const coverage = draw.coverage ?? {};
    if (
      coverage.neverNamed !== pin.neverNamed ||
      coverage.diffNamed !== pin.neverNamedDiffNamed ||
      coverage.diffNames !== pin.diffNames ||
      coverage.namedBySlice !== pin.namedBySlice
    )
      throw new Error(`${entry.key} coverage census moved`);
    if (coverage.diffNamedShare !== rate(pin.neverNamedDiffNamed / pin.neverNamed))
      throw new Error(`${entry.key} coverage diff-named share does not rebuild`);
    if (coverage.uncoveredDiffNames !== pin.diffNames - pin.namedBySlice)
      throw new Error(`${entry.key} uncovered diff names do not rebuild`);
    const blind = conversionsNeeded({
      truePositives: pin.truePositives,
      emitted: pin.comments + coverage.uncoveredDiffNames,
      goldens: 173,
      target: FLOORS.all,
    }).replacement;
    if (
      coverage.blindCreditsNeeded !== blind ||
      coverage.blindCreditsNeeded !== pin.blindCreditsNeeded
    )
      throw new Error(`${entry.key} blind credits needed ${String(blind)} does not rebuild`);
    if (!Array.isArray(coverage.additions) || coverage.additions.length !== ADDITIONS.length)
      throw new Error(
        `${entry.key} additions table does not hold ${String(ADDITIONS.length)} rows`,
      );
    coverage.additions.forEach((row, index) => {
      if (row.added !== ADDITIONS[index])
        throw new Error(`${entry.key} addition row ${String(index)} moved`);
      const needed = conversionsNeeded({
        truePositives: pin.truePositives,
        emitted: pin.comments + row.added,
        goldens: 173,
        target: FLOORS.all,
      }).replacement;
      if (row.creditsNeeded !== needed)
        throw new Error(`${entry.key} addition row ${String(row.added)} does not rebuild`);
    });
    const payable = (added) =>
      conversionsNeeded({
        truePositives: pin.truePositives,
        emitted: pin.comments + added,
        goldens: 173,
        target: FLOORS.all,
      }).replacement;
    if (coverage.maxAdditionsPayable === null) {
      if (payable(0) <= coverage.diffNamed)
        throw new Error(`${entry.key} maxAdditionsPayable is null while zero additions pay`);
    } else {
      if (payable(coverage.maxAdditionsPayable) > coverage.diffNamed)
        throw new Error(`${entry.key} maxAdditionsPayable is not payable`);
      if (payable(coverage.maxAdditionsPayable + 1) <= coverage.diffNamed)
        throw new Error(`${entry.key} maxAdditionsPayable is not the maximum`);
    }
  });
  const decision = decisionOf(record.draws);
  if (
    record.decision?.rewrite !== decision.rewrite ||
    record.decision?.coverage !== decision.coverage ||
    record.decision?.overall !== decision.overall
  )
    throw new Error(
      `record decision ${JSON.stringify(record.decision)} does not follow the rule (${JSON.stringify(decision)})`,
    );
  if (!Array.isArray(record.thresholdSweep) || record.thresholdSweep.length !== NEAR_SWEEP.length)
    throw new Error('record threshold sweep does not hold the swept thresholds');
  record.thresholdSweep.forEach((row, index) => {
    if (row.nearWorded !== NEAR_SWEEP[index])
      throw new Error(`threshold sweep row ${String(index)} moved`);
    if (row.rewrite !== decisionOf(record.draws, row.nearWorded).rewrite)
      throw new Error(`threshold sweep row ${String(row.nearWorded)} does not follow the rule`);
  });
  return `rewrite green: ${record.draws
    .map(
      (draw) =>
        `${draw.key} near-worded ${String(draw.rewrite.nearWorded)}/${String(draw.rewrite.named)} ` +
        `(${draw.rewrite.nearWordedShare.toFixed(4)}), coverage ${String(draw.coverage.blindCreditsNeeded)}` +
        `/${String(draw.coverage.diffNamed)}`,
    )
    .join(', ')} · ${record.decision.overall}`;
}

/* ---------------------------------------------------------------------------------------------------------------- */
/* CLI                                                                                                               */
/* ---------------------------------------------------------------------------------------------------------------- */

function argumentsOf(argv) {
  const options = { out: '', check: '', assert: '' };
  let at = 0;
  while (at < argv.length) {
    const flag = argv[at];
    const value = argv[at + 1];
    if (flag === '--out' && value !== undefined) options.out = value;
    else if (flag === '--check' && value !== undefined) options.check = value;
    else if (flag === '--assert' && value !== undefined) options.assert = value;
    else {
      at += 1;
      continue;
    }
    at += 2;
  }
  return options;
}

function main(argv) {
  const options = argumentsOf(argv);
  const local = (path) => (path.startsWith('/') ? path : join(ROOT, path));
  if (options.out === '' && options.check === '' && options.assert === '') {
    process.stderr.write(
      'usage: node scripts/martian-rewrite-price.mjs [--out <json>] [--check <json>] [--assert <json>]\n',
    );
    process.exit(2);
  }
  if (options.assert !== '' && options.out === '' && options.check === '') {
    try {
      process.stdout.write(
        `${assertRewritePrice(JSON.parse(readFileSync(local(options.assert), 'utf8')))}\n`,
      );
    } catch (error) {
      process.stderr.write(
        `${options.assert} failed its own arithmetic: ${String(error?.message ?? error)}\n`,
      );
      process.exit(1);
    }
    return;
  }
  const record = rewriteRecord(readReadSideInputs());
  const rendered = `${JSON.stringify(record, null, 2)}\n`;
  if (options.out !== '') {
    writeFileSync(local(options.out), rendered);
    process.stdout.write(`MARTIAN-REWRITE ${options.out} written\n`);
  }
  if (options.check !== '') {
    const committed = readFileSync(local(options.check), 'utf8');
    if (committed !== rendered) {
      process.stderr.write(`${options.check} does not reproduce from the committed draws\n`);
      process.exit(1);
    }
    process.stdout.write(`MARTIAN-REWRITE ${options.check} matches byte for byte\n`);
  }
  if (options.assert !== '') {
    try {
      process.stdout.write(
        `${assertRewritePrice(JSON.parse(readFileSync(local(options.assert), 'utf8')))}\n`,
      );
    } catch (error) {
      process.stderr.write(
        `${options.assert} failed its own arithmetic: ${String(error?.message ?? error)}\n`,
      );
      process.exit(1);
    }
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2));
}
