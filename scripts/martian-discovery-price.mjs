#!/usr/bin/env node
// @code-analyzer — The discovery question priced at $0: could one more call per pull request, told what the review
// already said, buy the credits the Martian all-173 floor asks for?
//
// **The question §393, §395 and §396 leave behind.** The folded reading agent at emission budget 7 reads 160 comments
// / 63 true positives (R-336, run `51567938800`, 0.3784 / 0.3899) and 165 / 62 (R-337, run `51589771126`, 0.3669 /
// 0.3653). Three devices were priced and closed without a paid call: the read side (§393: 101 of 110 and 104 of 111
// missed goldens name a symbol the diff writes), claim rewriting (§395: only 2 of 49 and 1 of 62 same-site comments
// are near-worded, the rest state another claim) and blind coverage (§395: 8 019 / 8 013 unmentioned diff symbols, a
// pass firing on each would need 1 549 credits for 48 / 38 reachable never-named goldens). **What is left is
// discovery**: a concrete claim about the diff that no posted comment states, at a line no comment names or whose
// comment states something else.
//
// **The device and what is priced.** One further call per pull request after the reading rounds, shown the diffs and
// the comments the review already filed, offering only `file_comment` / `task_done` and a cap of `CAP` new claims.
// Over fifty pull requests it can add at most `CAP × 50 = 100` comments; the floor's `conversionsNeeded` (`replacement`)
// at `k + added` is the credits those comments must buy, and `credits / added` is the **added-comment precision** the
// pass has to reach. The table is printed for added = 10, 20, 50, 100, 150, 200; the decision is read at the registered
// cap only.
//
// **The rule is fixed before the record.** `discovery-open` when the added-comment precision needed at the registered
// cap is **at most the incumbent's own emitted precision** (63/160 = 0.3938 and 62/165 = 0.3758) on **both** draws —
// the same reader asked one more question only has to keep the precision it already achieves — and `discovery-closed`
// otherwise. The addressable population is recorded beside it: the never-named goldens whose error sentence is named by
// a symbol the pull request's own added lines write (§393 cap 1) and how they distribute over pull requests, because a
// cap of two per pull request can only reach goldens that live in pull requests the pass calls on.
//
// **After the paid arm** the same script reads the fresh draw (`--fresh`), pins its reading, applies the pre-registered
// outcome table and records it under `fresh`; no pin of a committed draw or of the rule moves.
//
//     node scripts/martian-discovery-price.mjs --out benchmarks/martian-discovery-price.json
//     node scripts/martian-discovery-price.mjs --check benchmarks/martian-discovery-price.json
//     node scripts/martian-discovery-price.mjs --assert benchmarks/martian-discovery-price.json

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { FLOORS, readingAt } from './martian-agent-floor.mjs';
import {
  CHANGED_PATH,
  CORPUS_PATH,
  DRAWS,
  POSITIVE_PATH,
  frequencyOf,
  readReadSideInputs,
} from './martian-read-side-price.mjs';
import { rewriteAt } from './martian-rewrite-price.mjs';
import { matchingOf } from './lib/judge-matrix.mjs';
import {
  conversionsNeeded,
  specificSymbols,
  symbolsTheDiffNames,
  namesSymbol,
} from './lib/symbol-anatomy.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

export const DISCOVERY_VERSION = 'martian-discovery-price-v1';

/** The registered cap of new claims per pull request, fixed in the pre-registration. */
export const CAP = 2;

/** Pull requests the arm is scored on. */
export const PULL_REQUESTS = 50;

/** Added-comment counts the price table is printed at. */
export const TABLE = Object.freeze([10, 20, 50, 100, 150, 200]);

/** The two verdicts the $0 rule can publish. */
export const VERDICTS = Object.freeze({ open: 'discovery-open', closed: 'discovery-closed' });

/** The outcome table the fresh draw is read against (mirrors §389's band: §388's incumbent means and the floors). */
export const FRESH_VERDICTS = Object.freeze({
  aboveMean: 'above-mean',
  floorClearing: 'floor-clearing',
  refused: 'refused',
});

/** The incumbent folded draws' mean F1 on both denominators (re-read from §388's committed draws). */
export const INCUMBENT_MEAN = Object.freeze({ all: 0.3966, core: 0.4007 });

/**
 * **The fresh draw's committed artifacts.** §397 dispatched one arm on `0e0dc245`; the run's matrix, harness record
 * and field record are committed beside the price, so `--check` re-derives the fresh reading and its outcome without
 * a flag. `--fresh` / `--harness` / `--field` / `--run` still name another draw.
 */
export const FRESH = Object.freeze({
  run: '51727874018',
  matrix: 'benchmarks/martian-pool-matrix-agent-fold-b7-discovery.json',
  harness: 'benchmarks/martian-harness-agent-fold-b7-discovery.json',
  field: 'benchmarks/martian-field-agent-fold-b7-discovery.json',
});

/** The counts each committed draw is pinned at before any dispatch. */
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
    neverNamedDiffNamed: 48,
    pullRequestsWithAddressable: 30,
    maxPerPullRequest: 5,
    creditsAt100: 21,
    precisionAt100: 0.21,
    incumbentPrecision: 0.3938,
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
    neverNamedDiffNamed: 38,
    pullRequestsWithAddressable: 25,
    maxPerPullRequest: 3,
    creditsAt100: 23,
    precisionAt100: 0.23,
    incumbentPrecision: 0.3758,
  },
});

function rate(value) {
  return Math.round(value * 10_000) / 10_000;
}

/** **The credits a pass adding `added` comments needs and the precision that implies** at the all-173 floor. */
export function barAt({ truePositives, emitted, added, goldens = 173, target = FLOORS.all }) {
  const creditsNeeded = conversionsNeeded({
    truePositives,
    emitted: emitted + added,
    goldens,
    target,
  }).replacement;
  return {
    added,
    creditsNeeded,
    precisionNeeded: added === 0 ? null : creditsNeeded === 0 ? 0 : rate(creditsNeeded / added),
  };
}

/**
 * **One draw priced.** The reading is recomputed at budget 7 (`readingAt`), the buckets from §395's own instrument
 * (`rewriteAt`, so the census cannot disagree with the round that published it), the addressable never-named goldens
 * distributed over pull requests, and the bar table printed.
 */
export function discoveryAt({
  matrix,
  notes,
  names,
  frequency,
  categories,
  cap = CAP,
  table = TABLE,
}) {
  const reading = readingAt({ matrix, categories, budget: 7 });
  const base = rewriteAt({
    matrix,
    notes,
    names,
    frequency,
    siblings: new Map(),
    additions: [...table],
  });
  if (base.comments !== reading.comments || base.truePositives !== reading.truePositives)
    throw new Error(
      'the bucket census and the reading disagree on the emitted comments or true positives',
    );
  const urls = Object.keys(matrix?.prs ?? {});
  if (urls.length === 0) throw new Error('the matrix holds no pull requests');
  const histogram = {};
  let pullRequestsWithAddressable = 0;
  let maxPerPullRequest = 0;
  let addressable = 0;
  for (const url of urls) {
    const rows = matrix.prs[url]?.tools?.['agentix-e']?.rows;
    if (!Array.isArray(rows)) throw new Error(`the matrix holds no agentix-e rows for ${url}`);
    const sentences = notes.get(url);
    if (!Array.isArray(sentences))
      throw new Error(`the matrix names ${url}, which the golden corpus does not hold`);
    const slice = rows.slice(0, 7);
    const sliceOwners = matchingOf(slice).owners;
    const poolOwners = matchingOf(rows).owners;
    const own = names.get(url) ?? new Set();
    let count = 0;
    sentences.forEach((sentence, golden) => {
      if (sliceOwners.has(golden) || poolOwners.has(golden)) return;
      const symbols = specificSymbols(sentence, frequency, 1);
      const diffNamed = symbolsTheDiffNames(symbols, own);
      if (diffNamed.length === 0) return;
      if (diffNamed.some((symbol) => rows.some((row) => namesSymbol(row.text, symbol)))) return;
      count += 1;
    });
    if (count > 0) pullRequestsWithAddressable += 1;
    maxPerPullRequest = Math.max(maxPerPullRequest, count);
    addressable += count;
    histogram[String(count)] = (histogram[String(count)] ?? 0) + 1;
  }
  if (addressable !== base.coverage.diffNamed)
    throw new Error('the addressable never-named goldens do not match the coverage census');
  const incumbentPrecision = rate(base.truePositives / Math.max(base.comments, 1));
  const bars = table.map((added) =>
    barAt({
      truePositives: base.truePositives,
      emitted: base.comments,
      added,
      goldens: reading.goldens,
    }),
  );
  const maxAdded = cap * PULL_REQUESTS;
  const registeredBar = barAt({
    truePositives: base.truePositives,
    emitted: base.comments,
    added: maxAdded,
    goldens: reading.goldens,
  });
  return {
    reading: {
      comments: reading.comments,
      truePositives: reading.truePositives,
      goldens: reading.goldens,
      f1: reading.f1,
      coreTruePositives: reading.coreTruePositives,
      coreGoldens: reading.coreGoldens,
      coreF1: reading.coreF1,
    },
    buckets: base.buckets,
    addressable: {
      neverNamedDiffNamed: base.coverage.diffNamed,
      pullRequestsWithAddressable,
      maxPerPullRequest,
      histogram: Object.fromEntries(
        Object.entries(histogram).sort(([a], [b]) => Number(a) - Number(b)),
      ),
    },
    incumbentPrecision,
    bars,
    registered: {
      capPerPullRequest: cap,
      pullRequests: PULL_REQUESTS,
      maxAdded,
      creditsNeeded: registeredBar.creditsNeeded,
      precisionNeeded: registeredBar.precisionNeeded,
    },
  };
}

/**
 * **The decision**, a function of the two draws' own numbers and the fixed rule: open when the added-comment precision
 * needed at the registered cap is at most the incumbent's emitted precision on both draws.
 */
export function decisionOf(draws) {
  const open = draws.every(
    (draw) =>
      draw.registered.precisionNeeded !== null &&
      draw.registered.precisionNeeded <= draw.incumbentPrecision,
  );
  return open ? VERDICTS.open : VERDICTS.closed;
}

/** **The fresh draw's outcome**, applying the pre-registered table to its reading. */
export function freshVerdictOf(reading) {
  if (reading.f1 > INCUMBENT_MEAN.all && reading.coreF1 > INCUMBENT_MEAN.core)
    return FRESH_VERDICTS.aboveMean;
  if (reading.f1 >= FLOORS.all && reading.coreF1 >= FLOORS.core)
    return FRESH_VERDICTS.floorClearing;
  return FRESH_VERDICTS.refused;
}

/** The whole record, computed from the two committed draws and the corpus. */
export function discoveryRecord({ matrices, notes, names, categories, fresh }) {
  const frequency = frequencyOf(notes);
  const draws = DRAWS.map((entry) => {
    const matrix = matrices[entry.key];
    if (matrix === undefined) throw new Error(`no matrix was read for ${entry.key}`);
    const priced = discoveryAt({ matrix, notes, names, frequency, categories });
    const pin = PINS[entry.key];
    return { key: entry.key, run: entry.run, matrix: entry.matrix, ...priced, pin };
  });
  for (const draw of draws) {
    const { pin } = draw;
    if (
      draw.reading.comments !== pin.comments ||
      draw.reading.truePositives !== pin.truePositives ||
      draw.reading.f1 !== pin.f1 ||
      draw.reading.coreF1 !== pin.coreF1 ||
      draw.buckets.credited !== pin.credited ||
      draw.buckets.cutByBudget !== pin.cutByBudget ||
      draw.buckets.namedNotCredited !== pin.namedNotCredited ||
      draw.buckets.neverNamed !== pin.neverNamed ||
      draw.addressable.neverNamedDiffNamed !== pin.neverNamedDiffNamed ||
      draw.addressable.pullRequestsWithAddressable !== pin.pullRequestsWithAddressable ||
      draw.addressable.maxPerPullRequest !== pin.maxPerPullRequest ||
      draw.incumbentPrecision !== pin.incumbentPrecision ||
      draw.registered.creditsNeeded !== pin.creditsAt100 ||
      draw.registered.precisionNeeded !== pin.precisionAt100
    )
      throw new Error(`${draw.key} does not reproduce its pinned reading, census or bar`);
  }
  const decision = decisionOf(draws);
  const summary = draws
    .map(
      (draw) =>
        `${draw.key} ${String(draw.registered.precisionNeeded)} vs ${String(draw.incumbentPrecision)}`,
    )
    .join('; ');
  return {
    version: DISCOVERY_VERSION,
    measuredAt: '2026-12-25',
    budget: 7,
    cap: { perPullRequest: CAP, pullRequests: PULL_REQUESTS, maxAdded: CAP * PULL_REQUESTS },
    table: [...TABLE],
    rule:
      'discovery-open when the added-comment precision needed at the registered cap (100 added comments) is at most ' +
      'the incumbent emitted precision on both draws; discovery-closed otherwise',
    draws,
    decision,
    summary: `${decision}: added-comment precision needed ${summary}`,
    fresh,
  };
}

/** The fresh draw read from its matrix, harness record and field record; validates the registered arm before reading. */
export function freshOf({
  matrix,
  harness,
  field,
  names,
  notes,
  categories,
  run,
  matrixPath,
  harnessPath,
  fieldPath,
}) {
  const configuration = harness?.configuration ?? {};
  if (configuration.agent !== 'on')
    throw new Error('the fresh harness record did not run the reading agent');
  if (configuration.agentFold !== 'file')
    throw new Error('the fresh harness record did not fold by file');
  if (configuration.agentRounds !== 4)
    throw new Error('the fresh harness record did not run four rounds');
  if (configuration.emissionBudget !== 7)
    throw new Error('the fresh harness record did not emit at budget 7');
  if (configuration.agentDiscovery !== CAP)
    throw new Error('the fresh harness record did not run the registered discovery cap');
  if (harness?.prsScored !== PULL_REQUESTS)
    throw new Error('the fresh draw did not score fifty pull requests');
  const counters = harness?.agentArm?.counters ?? {};
  if (Number(counters.noRepository ?? 0) !== 0)
    throw new Error('the fresh draw could not read a repository');
  if (Number(counters.discoveryCalls ?? 0) !== PULL_REQUESTS)
    throw new Error('the fresh draw did not ask one discovery question per pull request');
  const frequency = frequencyOf(notes);
  const priced = discoveryAt({ matrix, notes, names, frequency, categories });
  const { reading } = priced;
  const verdict = freshVerdictOf(reading);
  return {
    key: 'R-340',
    run: run ?? null,
    matrix: matrixPath ?? null,
    harness: harnessPath ?? null,
    field: fieldPath ?? null,
    reading,
    buckets: priced.buckets,
    addressable: priced.addressable,
    incumbentPrecision: priced.incumbentPrecision,
    bars: priced.bars,
    registered: priced.registered,
    counters: {
      discoveryCalls: Number(counters.discoveryCalls ?? 0),
      discoveryFiled: Number(counters.discoveryFiled ?? 0),
      discoveryCapped: Number(counters.discoveryCapped ?? 0),
      modelCalls: Number(counters.modelCalls ?? 0),
      draftsFiled: Number(counters.draftsFiled ?? 0),
    },
    spendUsd: Number(harness?.generationSpend?.costUsd ?? 0),
    judgeUnanswered: Number(field?.judge?.unanswered ?? field?.judgeUnanswered ?? 0),
    verdict,
  };
}

/** **The record's own arithmetic and pins, refused if anything moves.** */
export function assertDiscoveryPrice(record) {
  if (record?.version !== DISCOVERY_VERSION)
    throw new Error(`the record is not ${DISCOVERY_VERSION}: ${String(record?.version)}`);
  if (record.budget !== 7) throw new Error('the record is not read at budget 7');
  if (record.cap?.perPullRequest !== CAP || record.cap?.maxAdded !== CAP * PULL_REQUESTS)
    throw new Error('the record is not read at the registered cap');
  if (!Array.isArray(record.draws) || record.draws.length !== DRAWS.length)
    throw new Error('the record does not carry both committed draws');
  for (const draw of record.draws) {
    const pin = PINS[draw.key];
    if (pin === undefined) throw new Error(`the record names an unknown draw ${String(draw.key)}`);
    if (
      draw.reading.comments !== pin.comments ||
      draw.reading.truePositives !== pin.truePositives ||
      draw.reading.f1 !== pin.f1 ||
      draw.reading.coreF1 !== pin.coreF1
    )
      throw new Error(`${draw.key} reading is not its pin`);
    if (
      draw.buckets.credited !== pin.credited ||
      draw.buckets.cutByBudget !== pin.cutByBudget ||
      draw.buckets.namedNotCredited !== pin.namedNotCredited ||
      draw.buckets.neverNamed !== pin.neverNamed
    )
      throw new Error(`${draw.key} buckets are not its pin`);
    if (
      draw.addressable.neverNamedDiffNamed !== pin.neverNamedDiffNamed ||
      draw.addressable.pullRequestsWithAddressable !== pin.pullRequestsWithAddressable ||
      draw.addressable.maxPerPullRequest !== pin.maxPerPullRequest
    )
      throw new Error(`${draw.key} addressable population is not its pin`);
    const histogramTotal = Object.values(draw.addressable.histogram ?? {}).reduce(
      (sum, n) => sum + Number(n),
      0,
    );
    if (histogramTotal !== PULL_REQUESTS)
      throw new Error(`${draw.key} addressable histogram does not cover fifty pull requests`);
    if (draw.incumbentPrecision !== rate(pin.truePositives / pin.comments))
      throw new Error(`${draw.key} incumbent precision is not its true positives over comments`);
    for (const bar of draw.bars) {
      const expected = barAt({
        truePositives: draw.reading.truePositives,
        emitted: draw.reading.comments,
        added: bar.added,
        goldens: draw.reading.goldens,
      });
      if (
        bar.creditsNeeded !== expected.creditsNeeded ||
        bar.precisionNeeded !== expected.precisionNeeded
      )
        throw new Error(`${draw.key} bar at ${String(bar.added)} does not follow from its reading`);
    }
    const registered = draw.bars.find((bar) => bar.added === draw.registered.maxAdded);
    if (
      registered === undefined ||
      registered.creditsNeeded !== draw.registered.creditsNeeded ||
      registered.precisionNeeded !== draw.registered.precisionNeeded
    )
      throw new Error(`${draw.key} registered cap is not its table row`);
  }
  const expectedDecision = decisionOf(record.draws);
  if (record.decision !== expectedDecision)
    throw new Error(
      `the decision ${String(record.decision)} is not the rule's ${expectedDecision}`,
    );
  if (record.fresh !== null && record.fresh !== undefined) {
    const fresh = record.fresh;
    if (fresh.verdict !== freshVerdictOf(fresh.reading))
      throw new Error('the fresh draw verdict is not the outcome the pre-registered table names');
    if (fresh.registered?.precisionNeeded !== undefined) {
      const expected = barAt({
        truePositives: fresh.reading.truePositives,
        emitted: fresh.reading.comments,
        added: CAP * PULL_REQUESTS,
        goldens: fresh.reading.goldens,
      });
      if (
        fresh.registered.creditsNeeded !== expected.creditsNeeded ||
        fresh.registered.precisionNeeded !== expected.precisionNeeded
      )
        throw new Error('the fresh draw registered bar is not its reading');
    }
    if (fresh.counters?.discoveryCalls !== PULL_REQUESTS)
      throw new Error('the fresh draw did not ask one discovery question per pull request');
  }
  return true;
}

/* ---------------------------------------------------------------------------------------------------------------- */
/* CLI                                                                                                               */
/* ---------------------------------------------------------------------------------------------------------------- */

function argumentsOf(argv) {
  const options = {
    corpus: CORPUS_PATH,
    positive: POSITIVE_PATH,
    changed: CHANGED_PATH,
    fresh: '',
    harness: '',
    field: '',
    run: '',
    out: '',
    check: '',
    assert: '',
  };
  for (let at = 0; at < argv.length; at += 1) {
    const flag = argv[at];
    const value = argv[at + 1];
    if (flag === '--corpus' && value !== undefined) options.corpus = value;
    else if (flag === '--positive' && value !== undefined) options.positive = value;
    else if (flag === '--changed' && value !== undefined) options.changed = value;
    else if (flag === '--fresh' && value !== undefined) options.fresh = value;
    else if (flag === '--harness' && value !== undefined) options.harness = value;
    else if (flag === '--field' && value !== undefined) options.field = value;
    else if (flag === '--run' && value !== undefined) options.run = value;
    else if (flag === '--out' && value !== undefined) options.out = value;
    else if (flag === '--check' && value !== undefined) options.check = value;
    else if (flag === '--assert' && value !== undefined) options.assert = value;
  }
  return options;
}

function local(path) {
  return path.startsWith('/') ? path : join(ROOT, path);
}

function main(argv) {
  const options = argumentsOf(argv);
  if (options.out === '' && options.check === '' && options.assert === '') {
    process.stderr.write(
      'usage: node scripts/martian-discovery-price.mjs [--out <json>] [--check <json>] [--assert <json>]\n' +
        '       [--fresh <matrix> --harness <harness json> --field <field json> --run <id>]\n',
    );
    process.exitCode = 2;
    return;
  }
  if (options.assert !== '' && options.out === '' && options.check === '') {
    try {
      assertDiscoveryPrice(JSON.parse(readFileSync(local(options.assert), 'utf8')));
      process.stdout.write(`${options.assert} passes its arithmetic and pins\n`);
    } catch (error) {
      process.stderr.write(
        `${options.assert} failed its own arithmetic: ${String(error?.message ?? error)}\n`,
      );
      process.exitCode = 1;
    }
    return;
  }
  const inputs = readReadSideInputs({
    corpus: options.corpus,
    positive: options.positive,
    changed: options.changed,
  });
  const explicit = options.fresh !== '';
  const committed =
    existsSync(local(FRESH.matrix)) &&
    existsSync(local(FRESH.harness)) &&
    existsSync(local(FRESH.field))
      ? { fresh: FRESH.matrix, harness: FRESH.harness, field: FRESH.field, run: FRESH.run }
      : null;
  const chosen = explicit
    ? { fresh: options.fresh, harness: options.harness, field: options.field, run: options.run }
    : committed;
  const fresh =
    chosen === null
      ? null
      : freshOf({
          matrix: JSON.parse(readFileSync(local(chosen.fresh), 'utf8')),
          harness: JSON.parse(readFileSync(local(chosen.harness), 'utf8')),
          field: JSON.parse(readFileSync(local(chosen.field), 'utf8')),
          names: inputs.names,
          notes: inputs.notes,
          categories: inputs.categories,
          run: chosen.run,
          matrixPath: chosen.fresh,
          harnessPath: chosen.harness,
          fieldPath: chosen.field,
        });
  const record = discoveryRecord({ ...inputs, fresh });
  const text = `${JSON.stringify(record, null, 2)}\n`;
  if (options.out !== '') {
    writeFileSync(local(options.out), text);
    process.stdout.write(`wrote ${options.out} (${record.decision})\n`);
  }
  if (options.check !== '') {
    const existing = readFileSync(local(options.check), 'utf8');
    if (existing !== text) {
      process.stderr.write(`${options.check} is not what its inputs reproduce\n`);
      process.exitCode = 1;
      return;
    }
    process.stdout.write(`${options.check} recomputes byte for byte\n`);
  }
  if (options.assert !== '') {
    assertDiscoveryPrice(JSON.parse(readFileSync(local(options.assert), 'utf8')));
    process.stdout.write(`${options.assert} passes its arithmetic and pins\n`);
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href)
  main(process.argv.slice(2));
