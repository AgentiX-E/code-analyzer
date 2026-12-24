#!/usr/bin/env node
// @code-analyzer — The read-side context selection priced at $0: are the golden claims the reading agent misses about
// code the pull request's own added lines already write?
//
// **The question §392 pre-registered.** The folded reading agent at emission budget 7 read 0.3784 / 0.3899 in the
// four-round fresh run (R-336, run `51567938800`, 160 comments / 63 true positives) and 0.3669 / 0.3653 in the
// six-round run (R-337, run `51589771126`, 165 comments / 62 true positives), missing 110 and 111 of the 173 goldens.
// The queued P2 asks whether a read-side context-selection device - a wider or differently chosen read set - could
// close that gap. The harness records the agent's reading in counters only and keeps no per-pull-request read trace, so
// the pricing is taken from what the repository commits: the 173 golden sentences, the identifiers each pull request's
// own added lines write (`benchmarks/martian/changed-lines.json`, §169) and the two budget-7 matrices.
//
// **What a missed golden that is diff-named means.** Its sentence names at least one symbol the pull request's added
// lines also write. The evidence of that claim was in the diff the reading agent was given before it read a single
// file, so a wider read set cannot be the thing that surfaces it. **The rule is fixed in §392 before this record**:
// the read-side device is `read-side-closed` when the diff-named share of the missed goldens at the primary cap is at
// least 0.80 on both draws, and `read-side-open` otherwise. The two controls are the same share among the credited
// goldens (a base rate that does not discriminate) and a wrong-pull-request control against a sibling pull request in
// the same repository. The cap is swept so a sentence-only vocabulary cannot pass for a name.
//
// **The anatomy and the prize are recorded without changing the rule.** Each missed golden is either cut by the 7
// emission budget, named by a pool comment that was not credited to it, or named by no comment at all; and the credits
// `conversionsNeeded` asks for at the recorded reading state what a claim-rewriting device would have to buy.
//
//     node scripts/martian-read-side-price.mjs --out benchmarks/martian-read-side-price.json
//     node scripts/martian-read-side-price.mjs --check benchmarks/martian-read-side-price.json
//     node scripts/martian-read-side-price.mjs --assert benchmarks/martian-read-side-price.json

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { FLOORS, readingAt } from './martian-agent-floor.mjs';
import { goldenCategoriesOf } from './martian-pooled-price.mjs';
import { matchingOf } from './lib/judge-matrix.mjs';
import {
  conversionsNeeded,
  identifiersOf,
  namesSymbol,
  specificSymbols,
  symbolsTheDiffNames,
} from './lib/symbol-anatomy.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/** The two committed budget-7 reading-agent draws the pricing is read from, in record order. */
export const DRAWS = Object.freeze([
  {
    key: 'R-336',
    run: '51567938800',
    matrix: 'benchmarks/martian-pool-matrix-agent-fold-b7.json',
  },
  {
    key: 'R-337',
    run: '51589771126',
    matrix: 'benchmarks/martian-pool-matrix-agent-fold-b7-r6.json',
  },
]);

export const CORPUS_PATH = 'benchmarks/martian/golden_comments';
export const POSITIVE_PATH = 'benchmarks/martian/positive_samples.json';
export const CHANGED_PATH = 'benchmarks/martian/changed-lines.json';
export const READING_VERSION = 'martian-read-side-price-v1';

/** The per-pull-request emission budget both draws were read at. */
export const BUDGET = 7;

/** The symbol-specificity caps the reading is swept over; the first is the §169 default and the primary reading. */
export const CAPS = Object.freeze([1, 2, 3, 5, 8, 12, 1000]);
export const PRIMARY_CAP = 1;

/** The share of missed goldens that must be diff-named for the read-side device to close (§392.4). */
export const THRESHOLD = 0.8;

/** The two decisions the record can publish. */
export const DECISIONS = Object.freeze({
  closed: 'read-side-closed',
  open: 'read-side-open',
});

/** The counts each committed draw is pinned at, read at the primary cap. */
export const PINS = Object.freeze({
  'R-336': {
    comments: 160,
    truePositives: 63,
    f1: 0.3784,
    coreF1: 0.3899,
    credited: 63,
    creditedDiffNamed: 57,
    missed: 110,
    missedDiffNamed: 101,
    wrongDiffNamed: 16,
    wrongDenominator: 110,
    wrongUncontrolled: 0,
    cutByBudget: 4,
    namedNotCredited: 49,
    neverNamed: 57,
  },
  'R-337': {
    comments: 165,
    truePositives: 62,
    f1: 0.3669,
    coreF1: 0.3653,
    credited: 62,
    creditedDiffNamed: 54,
    missed: 111,
    missedDiffNamed: 104,
    wrongDiffNamed: 17,
    wrongDenominator: 110,
    wrongUncontrolled: 1,
    cutByBudget: 4,
    namedNotCredited: 62,
    neverNamed: 45,
  },
});

const rate = (value) => Math.round(value * 10_000) / 10_000;

/** The repository a pull request URL belongs to, as `owner/name`. */
export function repositoryOf(url) {
  const parts = String(url).split('/');
  return parts.length >= 5 ? `${parts[3]}/${parts[4]}` : '';
}

/**
 * **The document frequency of a token over the answer key**, counted per pull request: a token is specific when at
 * most `cap` of the 50 pull requests' golden sentences name it. Counted over the golden corpus rather than our own
 * output so the reading does not depend on the arm it is reading.
 */
export function frequencyOf(notes) {
  const frequency = new Map();
  for (const [, sentences] of notes) {
    const seen = new Set();
    for (const sentence of sentences) for (const token of identifiersOf(sentence)) seen.add(token);
    for (const token of seen) frequency.set(token, (frequency.get(token) ?? 0) + 1);
  }
  return frequency;
}

/** The first sibling pull request in the same repository by sorted URL, the control `symbol-anatomy.mjs` uses. */
export function siblingByPullRequest(urls) {
  const byRepository = new Map();
  for (const url of urls) {
    const repository = repositoryOf(url);
    if (!byRepository.has(repository)) byRepository.set(repository, []);
    byRepository.get(repository).push(url);
  }
  const siblings = new Map();
  for (const url of urls) {
    const sibling = (byRepository.get(repositoryOf(url)) ?? [])
      .filter((candidate) => candidate !== url)
      .sort()[0];
    if (sibling !== undefined) siblings.set(url, sibling);
  }
  return siblings;
}

/**
 * **One draw read at one cap.** Every golden of the 173 is either credited by the budget-7 slice or missed; a missed
 * golden is diff-named when one of its specific symbols is written by the pull request's own added lines, and placed
 * in one of three buckets by the pool the slice came from.
 */
export function readSideAt({ matrix, notes, names, frequency, cap = PRIMARY_CAP }) {
  const urls = Object.keys(matrix?.prs ?? {});
  if (urls.length === 0) throw new Error('the matrix holds no pull requests');
  const siblings = siblingByPullRequest(urls);
  const census = {
    credited: 0,
    creditedDiffNamed: 0,
    missed: 0,
    missedDiffNamed: 0,
    wrongDiffNamed: 0,
    wrongDenominator: 0,
    wrongUncontrolled: 0,
    cutByBudget: 0,
    namedNotCredited: 0,
    neverNamed: 0,
  };
  for (const url of urls) {
    const rows = matrix.prs[url]?.tools?.['agentix-e']?.rows;
    if (!Array.isArray(rows)) throw new Error(`the matrix holds no agentix-e rows for ${url}`);
    const slice = rows.slice(0, BUDGET);
    const sliceOwners = matchingOf(slice).owners;
    const poolOwners = matchingOf(rows).owners;
    const sentences = notes.get(url);
    if (!Array.isArray(sentences))
      throw new Error(`the matrix names ${url}, which the golden corpus does not hold`);
    const ownNames = new Set(names.get(url) ?? []);
    const sibling = siblings.get(url);
    const siblingNames = sibling === undefined ? undefined : new Set(names.get(sibling) ?? []);
    sentences.forEach((sentence, golden) => {
      const symbols = specificSymbols(sentence, frequency, cap);
      const diffNamed = symbolsTheDiffNames(symbols, ownNames);
      if (sliceOwners.has(golden)) {
        census.credited += 1;
        if (diffNamed.length > 0) census.creditedDiffNamed += 1;
        return;
      }
      census.missed += 1;
      if (diffNamed.length > 0) census.missedDiffNamed += 1;
      if (siblingNames === undefined) census.wrongUncontrolled += 1;
      else {
        census.wrongDenominator += 1;
        if (symbolsTheDiffNames(symbols, siblingNames).length > 0) census.wrongDiffNamed += 1;
      }
      if (poolOwners.has(golden)) census.cutByBudget += 1;
      else if (diffNamed.some((symbol) => rows.some((row) => namesSymbol(row.text, symbol))))
        census.namedNotCredited += 1;
      else census.neverNamed += 1;
    });
  }
  return {
    ...census,
    creditedRate: census.credited === 0 ? 0 : rate(census.creditedDiffNamed / census.credited),
    missedRate: census.missed === 0 ? 0 : rate(census.missedDiffNamed / census.missed),
    wrongRate:
      census.wrongDenominator === 0 ? 0 : rate(census.wrongDiffNamed / census.wrongDenominator),
  };
}

/** The reading a draw posts at the budget, recomputed by the scoring module the recall record uses. */
function readingOf({ matrix, categories }) {
  const reading = readingAt({ matrix, categories, budget: BUDGET });
  if (reading.goldens !== 173 || reading.coreGoldens !== 158)
    throw new Error(
      `the corpus holds ${String(reading.goldens)} / ${String(reading.coreGoldens)} goldens, not 173 / 158`,
    );
  return reading;
}

/** The credits a floor asks of a reading, as existing comments becoming credited with no comment added. */
function prizeOf(reading) {
  return {
    all: conversionsNeeded({
      truePositives: reading.truePositives,
      emitted: reading.comments,
      goldens: reading.goldens,
      target: FLOORS.all,
    }),
    core: conversionsNeeded({
      truePositives: reading.coreTruePositives,
      emitted: reading.comments,
      goldens: reading.coreGoldens,
      target: FLOORS.core,
    }),
  };
}

/** **The decision rule**, as a function of the draws' primary readings: closed when every draw's missed share is at
 * least the threshold. */
export function decisionOf(draws, threshold = THRESHOLD) {
  return draws.every((draw) => draw.missed.rate >= threshold) ? DECISIONS.closed : DECISIONS.open;
}

/** **The $0 pricing record** over the two committed draws. */
export function readSideRecord({ matrices, notes, names, categories }) {
  const frequency = frequencyOf(notes);
  const draws = DRAWS.map((entry) => {
    const matrix = matrices[entry.key];
    const reading = readingOf({ matrix, categories });
    const sweep = CAPS.map((cap) => {
      const census = readSideAt({ matrix, notes, names, frequency, cap });
      return {
        cap,
        creditedDiffNamed: census.creditedDiffNamed,
        creditedRate: census.creditedRate,
        missedDiffNamed: census.missedDiffNamed,
        missedRate: census.missedRate,
        wrongDiffNamed: census.wrongDiffNamed,
        wrongDenominator: census.wrongDenominator,
        wrongRate: census.wrongRate,
      };
    });
    const primary = readSideAt({ matrix, notes, names, frequency, cap: PRIMARY_CAP });
    const sliceRows = Object.values(matrix.prs).reduce(
      (sum, pull) => sum + pull.tools['agentix-e'].rows.slice(0, BUDGET).length,
      0,
    );
    const emitted = Object.values(matrix.prs).reduce(
      (sum, pull) =>
        sum + pull.tools['agentix-e'].rows.filter((row) => row.emitted !== false).length,
      0,
    );
    if (emitted !== sliceRows)
      throw new Error(
        `${entry.key} emits ${String(emitted)} rows but its budget-${String(BUDGET)} slice holds ${String(sliceRows)}`,
      );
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
      credited: {
        n: primary.credited,
        diffNamed: primary.creditedDiffNamed,
        rate: primary.creditedRate,
      },
      missed: {
        n: primary.missed,
        diffNamed: primary.missedDiffNamed,
        rate: primary.missedRate,
      },
      wrongPullRequest: {
        diffNamed: primary.wrongDiffNamed,
        denominator: primary.wrongDenominator,
        uncontrolled: primary.wrongUncontrolled,
        rate: primary.wrongRate,
      },
      buckets: {
        cutByBudget: primary.cutByBudget,
        namedNotCredited: primary.namedNotCredited,
        neverNamed: primary.neverNamed,
      },
      sweep,
      prize: prizeOf(reading),
    };
  });
  const decision = decisionOf(draws);
  const rule =
    `read-side-closed when the diff-named share of the missed goldens at cap ${String(PRIMARY_CAP)} is at least ` +
    `${THRESHOLD.toFixed(2)} on both draws; read-side-open otherwise`;
  return {
    version: READING_VERSION,
    measuredAt: '2026-12-24',
    budget: BUDGET,
    caps: { sweep: [...CAPS], primary: PRIMARY_CAP, threshold: THRESHOLD },
    source: {
      corpus: CORPUS_PATH,
      positive: POSITIVE_PATH,
      changed: CHANGED_PATH,
      draws: DRAWS.map((entry) => ({ key: entry.key, run: entry.run, matrix: entry.matrix })),
    },
    draws,
    decision,
    rule,
    summary:
      `${String(draws[0].missed.diffNamed)} of ${String(draws[0].missed.n)} and ` +
      `${String(draws[1].missed.diffNamed)} of ${String(draws[1].missed.n)} missed goldens name a symbol the diff ` +
      `writes: ${decision}`,
  };
}

/** **What the committed record has to reproduce**, arithmetic and pins alike. */
export function assertReadSide(record) {
  if (record?.version !== READING_VERSION)
    throw new Error(`record version is ${JSON.stringify(record?.version)}, not ${READING_VERSION}`);
  if (record.budget !== BUDGET)
    throw new Error(`record budget is ${String(record.budget)}, not ${BUDGET}`);
  if (record.caps?.primary !== PRIMARY_CAP) throw new Error('record primary cap moved');
  if (record.caps?.threshold !== THRESHOLD) throw new Error('record threshold moved');
  if (JSON.stringify(record.caps?.sweep) !== JSON.stringify([...CAPS]))
    throw new Error('record cap sweep moved');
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
    if (draw.credited?.n + draw.missed?.n !== reading.goldens)
      throw new Error(`${entry.key} credited and missed do not sum to the goldens`);
    if (draw.credited.n !== pin.credited || draw.credited.diffNamed !== pin.creditedDiffNamed)
      throw new Error(`${entry.key} credited census moved`);
    if (draw.missed.n !== pin.missed || draw.missed.diffNamed !== pin.missedDiffNamed)
      throw new Error(`${entry.key} missed census moved`);
    if (draw.missed.rate !== rate(pin.missedDiffNamed / pin.missed))
      throw new Error(`${entry.key} missed rate does not rebuild`);
    if (draw.credited.rate !== rate(pin.creditedDiffNamed / pin.credited))
      throw new Error(`${entry.key} credited rate does not rebuild`);
    const wrong = draw.wrongPullRequest ?? {};
    if (
      wrong.diffNamed !== pin.wrongDiffNamed ||
      wrong.denominator !== pin.wrongDenominator ||
      wrong.uncontrolled !== pin.wrongUncontrolled
    )
      throw new Error(`${entry.key} wrong-pull-request control moved`);
    if (wrong.rate !== rate(pin.wrongDiffNamed / pin.wrongDenominator))
      throw new Error(`${entry.key} wrong-pull-request rate does not rebuild`);
    const buckets = draw.buckets ?? {};
    if (
      buckets.cutByBudget !== pin.cutByBudget ||
      buckets.namedNotCredited !== pin.namedNotCredited ||
      buckets.neverNamed !== pin.neverNamed
    )
      throw new Error(`${entry.key} buckets moved`);
    if (buckets.cutByBudget + buckets.namedNotCredited + buckets.neverNamed !== draw.missed.n)
      throw new Error(`${entry.key} buckets do not sum to the missed goldens`);
    if (!Array.isArray(draw.sweep) || draw.sweep.length !== CAPS.length)
      throw new Error(`${entry.key} sweep does not hold ${String(CAPS.length)} caps`);
    draw.sweep.forEach((row, index) => {
      if (row.cap !== CAPS[index]) throw new Error(`${entry.key} sweep cap ${String(index)} moved`);
      if (row.missedRate !== rate(row.missedDiffNamed / pin.missed))
        throw new Error(`${entry.key} sweep cap ${String(row.cap)} missed rate does not rebuild`);
      if (row.creditedRate !== rate(row.creditedDiffNamed / pin.credited))
        throw new Error(`${entry.key} sweep cap ${String(row.cap)} credited rate does not rebuild`);
      if (row.wrongRate !== rate(row.wrongDiffNamed / row.wrongDenominator))
        throw new Error(`${entry.key} sweep cap ${String(row.cap)} wrong rate does not rebuild`);
    });
    const primary = draw.sweep.find((row) => row.cap === PRIMARY_CAP);
    if (
      primary.missedDiffNamed !== draw.missed.diffNamed ||
      primary.missedRate !== draw.missed.rate
    )
      throw new Error(`${entry.key} primary sweep row disagrees with the reading`);
    const prize = prizeOf({
      comments: reading.comments,
      truePositives: reading.truePositives,
      goldens: reading.goldens,
      coreTruePositives: reading.coreTruePositives,
      coreGoldens: reading.coreGoldens,
    });
    if (JSON.stringify(draw.prize) !== JSON.stringify(prize))
      throw new Error(`${entry.key} prize does not rebuild`);
  });
  const decision = decisionOf(record.draws);
  if (record.decision !== decision)
    throw new Error(
      `record decision ${String(record.decision)} does not follow the rule (${decision})`,
    );
  return `read-side green: ${record.draws
    .map(
      (draw) =>
        `${draw.key} ${String(draw.missed.diffNamed)}/${String(draw.missed.n)} diff-named (${draw.missed.rate.toFixed(4)})`,
    )
    .join(', ')} · ${record.decision}`;
}

/** **The committed inputs**, read once. */
export function readReadSideInputs({
  corpus = CORPUS_PATH,
  positive = POSITIVE_PATH,
  changed = CHANGED_PATH,
  matrices: matrixPaths = null,
} = {}) {
  const local = (path) => (path.startsWith('/') ? path : join(ROOT, path));
  const rows = JSON.parse(readFileSync(local(positive), 'utf8'));
  const notes = new Map();
  for (const row of rows) {
    if (typeof row?.githubPrUrl !== 'string' || row.githubPrUrl === '')
      throw new Error(`${positive} holds a row without a pull request URL`);
    notes.set(
      row.githubPrUrl,
      (row.comments ?? []).map((comment) => String(comment?.note ?? '')),
    );
  }
  const categories = goldenCategoriesOf(local(corpus));
  const record = JSON.parse(readFileSync(local(changed), 'utf8'));
  const names = new Map();
  for (const [url, pull] of Object.entries(record.pulls ?? {}))
    names.set(url, new Set(Array.isArray(pull?.names) ? pull.names : []));
  const matrices = {};
  for (const entry of DRAWS) {
    const path = matrixPaths?.[entry.key] ?? entry.matrix;
    matrices[entry.key] = JSON.parse(readFileSync(local(path), 'utf8'));
  }
  return { notes, names, categories, matrices };
}

/* ---------------------------------------------------------------------------------------------------------------- */
/* CLI                                                                                                               */
/* ---------------------------------------------------------------------------------------------------------------- */

function argumentsOf(argv) {
  const options = {
    corpus: CORPUS_PATH,
    positive: POSITIVE_PATH,
    changed: CHANGED_PATH,
    out: '',
    check: '',
    assert: '',
  };
  let at = 0;
  while (at < argv.length) {
    const flag = argv[at];
    const value = argv[at + 1];
    if (flag === '--corpus' && value !== undefined) options.corpus = value;
    else if (flag === '--positive' && value !== undefined) options.positive = value;
    else if (flag === '--changed' && value !== undefined) options.changed = value;
    else if (flag === '--out' && value !== undefined) options.out = value;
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
      'usage: node scripts/martian-read-side-price.mjs [--corpus <dir>] [--positive <json>] [--changed <json>] ' +
        '[--out <json>] [--check <json>] [--assert <json>]\n',
    );
    process.exit(2);
  }
  if (options.assert !== '' && options.out === '' && options.check === '') {
    try {
      process.stdout.write(
        `${assertReadSide(JSON.parse(readFileSync(local(options.assert), 'utf8')))}\n`,
      );
    } catch (error) {
      process.stderr.write(
        `${options.assert} failed its own arithmetic: ${String(error?.message ?? error)}\n`,
      );
      process.exit(1);
    }
    return;
  }
  const record = readSideRecord(
    readReadSideInputs({
      corpus: options.corpus,
      positive: options.positive,
      changed: options.changed,
    }),
  );
  const rendered = `${JSON.stringify(record, null, 2)}\n`;
  if (options.out !== '') {
    writeFileSync(local(options.out), rendered);
    process.stdout.write(`MARTIAN-READ-SIDE ${options.out} written\n`);
  }
  if (options.check !== '') {
    const committed = readFileSync(local(options.check), 'utf8');
    if (committed !== rendered) {
      process.stderr.write(`${options.check} does not reproduce from the committed draws\n`);
      process.exit(1);
    }
    process.stdout.write(`MARTIAN-READ-SIDE ${options.check} matches byte for byte\n`);
  }
  if (options.assert !== '') {
    try {
      process.stdout.write(
        `${assertReadSide(JSON.parse(readFileSync(local(options.assert), 'utf8')))}\n`,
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
