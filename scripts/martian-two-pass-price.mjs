#!/usr/bin/env node
// @code-analyzer — A second independent reading pass merged per file, priced at $0 from two committed draws of the same
// arm before it is built or bought.
//
// **The question §400 leaves behind.** The discovery question was refused on its repeat because two identical
// dispatches of one arm drifted further than the floors: 189 / 76 (0.4199 / 0.4150) and 201 / 68 (0.3636 / 0.3677),
// a 5.63-point spread against a 0.48-point gap. A challenger judged by one fresh draw cannot be distinguished at that
// spread. **The one thing the two draws do give is two independent samples of the same reviewer on the same fifty pull
// requests** - and this file asks what a product that reads twice and reports the merged result would have scored on
// those very verdicts, with no new model call.
//
// **What is merged, and why per file.** Each pass is the folded reading agent (fold `file`), so each pass already
// reports one comment per file. Merging the two passes by file keeps that boundary: a file either pass commented on
// appears once, carrying every concern either pass filed there, with the union of the verdicts the judge already
// returned for those comments. **No verdict is re-made, no comment is rewritten, no model is called** - the merge is a
// re-index of the judge matrix, the same rule by which every budget cut and every profile re-index in this repository
// is answered.
//
// **The decision is fixed before the record is written.** `two-pass-open` when the file-merged union of the two
// independent readings clears both Martian floors (all-173 F1 >= 0.3858 and Core-158 F1 >= 0.3735) AND files both
// passes named carry a higher credit rate than files only one pass named; `two-pass-closed` otherwise. An open verdict
// is a price for the next device, not a product change: the paid two-pass arm must carry its own repeat and clear
// both floors on both fresh draws before a default moves (§401).
//
//     node scripts/martian-two-pass-price.mjs --out benchmarks/martian-two-pass-price.json
//     node scripts/martian-two-pass-price.mjs --check benchmarks/martian-two-pass-price.json
//     node scripts/martian-two-pass-price.mjs --assert benchmarks/martian-two-pass-price.json

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { FLOORS, readingAt } from './martian-agent-floor.mjs';
import { profileIndex } from './lib/corpus-profile.mjs';
import { matchingOf } from './lib/judge-matrix.mjs';
import { goldenCategoriesOf } from './martian-pooled-price.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

export const TWO_PASS_VERSION = 'martian-two-pass-price-v1';

/** The per-pull-request emission budget every draw is read at; the folded profile's registered budget (§386). */
export const BUDGET = 7;

/** The two draws that differ only by sampling - same arm, same inputs, one pass each (R-340, R-341). */
export const PAIR = Object.freeze(['R-340', 'R-341']);

export const VERDICTS = Object.freeze({ open: 'two-pass-open', closed: 'two-pass-closed' });

/**
 * The five committed folded budget-7 draws of one arm. Three predate the discovery option and two carry it; the
 * variance block reads them together because they are the same reading loop, the same fold and the same budget, and
 * the pair below is the two that differ only in their sample.
 */
export const DRAWS = Object.freeze([
  {
    key: 'R-328',
    run: '51382718230',
    matrix: 'benchmarks/martian-pool-matrix-agent-fold.json',
  },
  {
    key: 'R-329',
    run: '51460296319',
    matrix: 'benchmarks/martian-pool-matrix-agent-fold-r3.json',
  },
  {
    key: 'R-336',
    run: '51567938800',
    matrix: 'benchmarks/martian-pool-matrix-agent-fold-b7.json',
  },
  {
    key: 'R-340',
    run: '51727874018',
    matrix: 'benchmarks/martian-pool-matrix-agent-fold-b7-discovery.json',
  },
  {
    key: 'R-341',
    run: '51736170319',
    matrix: 'benchmarks/martian-pool-matrix-agent-fold-b7-discovery-repeat.json',
  },
]);

export const CORPUS_PATH = 'benchmarks/martian/golden_comments';

const rate = (value) => Math.round(value * 10_000) / 10_000;

/** The rows one pass emitted for one pull request, in the order the harness gates and caps them. */
export function selectedRows(matrix, url, budget = BUDGET) {
  const rows = matrix?.prs?.[url]?.tools?.['agentix-e']?.rows;
  if (!Array.isArray(rows))
    throw new Error(`the matrix holds no agentix-e rows for ${String(url)}`);
  return rows.slice(0, budget);
}

/** The slice of a merged row that belongs to one pass. */
function presenceOf(row) {
  return row.sources.size === 2 ? 'both' : row.sources.has('a') ? 'aOnly' : 'bOnly';
}

/** The winner of a matching keyed back to the merged row that earned it. */
function partitionOf(merged) {
  const out = {
    both: { files: 0, credits: 0, coreCredits: 0 },
    aOnly: { files: 0, credits: 0, coreCredits: 0 },
    bOnly: { files: 0, credits: 0, coreCredits: 0 },
  };
  for (const row of merged) out[presenceOf(row)].files += 1;
  return out;
}

/**
 * **The union of two passes, per file, scored on the verdicts already committed.** A file named by both passes carries
 * the union of their verdicts and is counted once; a file named by one pass is kept. The per-pull-request maximum
 * matching is run over the merged rows, so a credit is attributed to the row that actually earned it.
 */
export function mergePair({ a, b, categories, budget = BUDGET }) {
  const urls = Object.keys(a?.prs ?? {});
  if (urls.length === 0) throw new Error('the matrix holds no pull requests');
  const other = Object.keys(b?.prs ?? {}).sort();
  if (JSON.stringify([...urls].sort()) !== JSON.stringify(other))
    throw new Error('the two reads hold different pull requests');
  let comments = 0;
  let truePositives = 0;
  let goldens = 0;
  let coreTruePositives = 0;
  let coreGoldens = 0;
  const partition = {
    both: { files: 0, credits: 0, coreCredits: 0 },
    aOnly: { files: 0, credits: 0, coreCredits: 0 },
    bOnly: { files: 0, credits: 0, coreCredits: 0 },
  };
  for (const url of urls) {
    const cats = categories?.[url];
    if (!Array.isArray(cats))
      throw new Error(`the matrix names ${String(url)}, which the golden corpus does not hold`);
    const rowsA = selectedRows(a, url, budget);
    const rowsB = selectedRows(b, url, budget);
    const byPath = new Map();
    for (const [tag, rows] of [
      ['a', rowsA],
      ['b', rowsB],
    ]) {
      for (const row of rows) {
        const path = String(row?.path ?? '');
        const current = byPath.get(path) ?? { sources: new Set(), matches: new Set() };
        current.sources.add(tag);
        for (const golden of row?.matches ?? []) current.matches.add(golden);
        byPath.set(path, current);
      }
    }
    const merged = [...byPath.values()].map((row) => ({
      sources: row.sources,
      matches: [...row.matches],
    }));
    const owned = matchingOf(merged);
    const coreIndex = profileIndex(cats, 'core');
    const coreOwned = matchingOf(
      merged.map((row) => ({
        sources: row.sources,
        matches: row.matches
          .map((golden) => coreIndex.get(golden))
          .filter((golden) => golden !== undefined),
      })),
    );
    const localPartition = partitionOf(merged);
    for (const at of owned.owners.values()) {
      localPartition[presenceOf(merged[at])].credits += 1;
    }
    for (const at of coreOwned.owners.values()) {
      localPartition[presenceOf(merged[at])].coreCredits += 1;
    }
    for (const where of ['both', 'aOnly', 'bOnly']) {
      partition[where].files += localPartition[where].files;
      partition[where].credits += localPartition[where].credits;
      partition[where].coreCredits += localPartition[where].coreCredits;
    }
    comments += merged.length;
    truePositives += owned.truePositives;
    coreTruePositives += coreOwned.truePositives;
    goldens += cats.length;
    coreGoldens += coreIndex.size;
  }
  const precision = comments === 0 ? 0 : truePositives / comments;
  const recall = goldens === 0 ? 0 : truePositives / goldens;
  const corePrecision = comments === 0 ? 0 : coreTruePositives / comments;
  const coreRecall = coreGoldens === 0 ? 0 : coreTruePositives / coreGoldens;
  const f1 = rate((2 * truePositives) / Math.max(comments + goldens, 1));
  const coreF1 = rate((2 * coreTruePositives) / Math.max(comments + coreGoldens, 1));
  for (const where of ['both', 'aOnly', 'bOnly']) {
    const entry = partition[where];
    entry.creditRate = entry.files === 0 ? 0 : rate(entry.credits / entry.files);
    entry.coreCreditRate = entry.files === 0 ? 0 : rate(entry.coreCredits / entry.files);
  }
  return {
    comments,
    truePositives,
    goldens,
    precision: rate(precision),
    recall: rate(recall),
    f1,
    coreComments: comments,
    coreTruePositives,
    coreGoldens,
    corePrecision: rate(corePrecision),
    coreRecall: rate(coreRecall),
    coreF1,
    clearsFloors: f1 >= FLOORS.all && coreF1 >= FLOORS.core,
    partition,
  };
}

/** The single-presence rate the both-presence rate has to beat: credits per file, credits from one-pass files. */
export function singlePresenceRate(partition) {
  const files = partition.aOnly.files + partition.bOnly.files;
  const credits = partition.aOnly.credits + partition.bOnly.credits;
  return files === 0 ? 0 : rate(credits / files);
}

/** The pre-registered rule: both floors cleared by the merge, and shared files carrying more credits than single files. */
export function decisionOf(merged) {
  if (merged === null || merged === undefined || merged.partition === undefined)
    return VERDICTS.closed;
  const shared = merged.partition.both.creditRate;
  const single = singlePresenceRate(merged.partition);
  return merged.clearsFloors && shared > single ? VERDICTS.open : VERDICTS.closed;
}

/** Mean, sample standard deviation, range and floor clears of a list of readings. */
export function varianceOf(readings) {
  if (readings.length === 0) throw new Error('a variance needs at least one reading');
  const stats = (values) => {
    const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
    const sd =
      values.length < 2
        ? 0
        : Math.sqrt(
            values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (values.length - 1),
          );
    const min = Math.min(...values);
    const max = Math.max(...values);
    return {
      mean: rate(mean),
      sd: rate(sd),
      min: rate(min),
      max: rate(max),
      range: rate(max - min),
      clearing: readings.filter((reading) => reading.clearsFloors).length,
    };
  };
  return {
    draws: readings.length,
    all: stats(readings.map((reading) => reading.f1)),
    core: stats(readings.map((reading) => reading.coreF1)),
  };
}

/** The cost envelope of the paid two-pass arm and its repeat, read from the two committed discovery runs. */
export function costEnvelope() {
  const half = 1.029008;
  const full = 2.018514;
  return {
    single: { halfPrice: half, fullPrice: full },
    twoPass: { low: rate(half * 2), high: rate(full * 2) },
    paid: { low: rate(half * 4), high: rate(full * 4), ceiling: 9 },
    note: 'a two-pass arm buys two single readings; the two draws buy four; the low/high bound is the half-price and full-price API window (§400).',
  };
}

/** The whole record, derived from the matrices and the corpus. */
export function twoPassRecord({ matrices, categories }) {
  const draws = DRAWS.map((entry) => {
    const matrix = matrices?.[entry.key];
    if (matrix === undefined) throw new Error(`the input holds no matrix for ${entry.key}`);
    return {
      key: entry.key,
      run: entry.run,
      matrix: entry.matrix,
      reading: readingAt({ matrix, categories, budget: BUDGET }),
    };
  });
  const pair = mergePair({
    a: matrices[PAIR[0]],
    b: matrices[PAIR[1]],
    categories,
  });
  const merged = {
    keys: [...PAIR],
    single: DRAWS.filter((entry) => PAIR.includes(entry.key)).map((entry) => ({
      key: entry.key,
      reading: readingAt({ matrix: matrices[entry.key], categories, budget: BUDGET }),
    })),
    merged: pair,
  };
  const decision = decisionOf(pair);
  return {
    version: TWO_PASS_VERSION,
    measuredAt: '2026-12-25',
    budget: BUDGET,
    merge: 'file',
    floors: { all: FLOORS.all, core: FLOORS.core },
    rule: 'two-pass-open when the file-merged union of the two independent readings clears both floors (all-173 F1 >= 0.3858, Core-158 F1 >= 0.3735) and files both passes named carry a higher credit rate than files only one pass named; two-pass-closed otherwise. A paid two-pass arm carries its own repeat and must clear both floors on both fresh draws.',
    draws,
    variance: varianceOf(draws.map((draw) => draw.reading)),
    pair: {
      ...merged,
      singlePresenceCreditRate: singlePresenceRate(pair.partition),
      decision,
    },
    cost: costEnvelope(),
    decision,
    next: {
      device: 'a second independent reading pass merged per file before the gates',
      drawsRequired: 2,
      changeWhenFresh:
        'both fresh two-pass draws clear both floors; otherwise the device closes as the discovery repeat did',
    },
  };
}

/** **Every arithmetic claim in the record re-derived from its own counts**, with the pins checked against the inputs. */
export function assertTwoPassPrice(record) {
  if (record?.version !== TWO_PASS_VERSION)
    throw new Error(`not a ${TWO_PASS_VERSION} record: ${String(record?.version)}`);
  if (record.budget !== BUDGET) throw new Error('the emission budget moved');
  if (record.floors?.all !== FLOORS.all || record.floors?.core !== FLOORS.core)
    throw new Error('the floors moved');
  const seen = new Set();
  for (const draw of record.draws ?? []) {
    const entry = DRAWS.find((candidate) => candidate.key === draw.key);
    if (entry === undefined) throw new Error(`unknown draw ${String(draw.key)}`);
    if (seen.has(draw.key)) throw new Error(`duplicate draw ${String(draw.key)}`);
    seen.add(draw.key);
    if (draw.run !== entry.run || draw.matrix !== entry.matrix)
      throw new Error(`${draw.key} pins moved`);
    const r = draw.reading;
    if (r.comments <= 0 || r.truePositives > r.comments)
      throw new Error(`${draw.key} counts are not a reading`);
    const f1 = rate((2 * r.truePositives) / (r.comments + r.goldens));
    if (r.f1 !== f1) throw new Error(`${draw.key} f1 does not rebuild`);
    if (r.precision !== rate(r.truePositives / r.comments))
      throw new Error(`${draw.key} precision does not rebuild`);
    if (r.recall !== rate(r.truePositives / r.goldens))
      throw new Error(`${draw.key} recall does not rebuild`);
    const coreF1 = rate((2 * r.coreTruePositives) / (r.comments + r.coreGoldens));
    if (r.coreF1 !== coreF1) throw new Error(`${draw.key} core f1 does not rebuild`);
    if (r.clearsFloors !== (f1 >= FLOORS.all && coreF1 >= FLOORS.core))
      throw new Error(`${draw.key} floor claim moved`);
  }
  if (seen.size !== DRAWS.length) throw new Error(`expected ${String(DRAWS.length)} draws`);
  const recomputed = varianceOf(record.draws.map((draw) => draw.reading));
  if (JSON.stringify(recomputed) !== JSON.stringify(record.variance))
    throw new Error('the variance block does not rebuild from the draws');
  const merged = record.pair?.merged;
  if (merged === null || merged === undefined) throw new Error('the pair holds no merge');
  if (merged.comments <= 0 || merged.truePositives > merged.comments)
    throw new Error('the merge counts are not a reading');
  const p = merged.partition;
  if (p.both.files + p.aOnly.files + p.bOnly.files !== merged.comments)
    throw new Error('the partition files do not sum to the merged comments');
  if (p.both.credits + p.aOnly.credits + p.bOnly.credits !== merged.truePositives)
    throw new Error('the partition credits do not sum to the merged true positives');
  if (p.both.coreCredits + p.aOnly.coreCredits + p.bOnly.coreCredits !== merged.coreTruePositives)
    throw new Error('the partition core credits do not sum to the merged core true positives');
  for (const where of ['both', 'aOnly', 'bOnly']) {
    const entry = p[where];
    if (entry.creditRate !== (entry.files === 0 ? 0 : rate(entry.credits / entry.files)))
      throw new Error(`the ${where} credit rate does not rebuild`);
  }
  const f1 = rate((2 * merged.truePositives) / (merged.comments + merged.goldens));
  const coreF1 = rate((2 * merged.coreTruePositives) / (merged.comments + merged.coreGoldens));
  if (merged.f1 !== f1 || merged.coreF1 !== coreF1)
    throw new Error('the merged f1 does not rebuild');
  if (merged.clearsFloors !== (f1 >= FLOORS.all && coreF1 >= FLOORS.core))
    throw new Error('the merged floor claim moved');
  if (record.pair.singlePresenceCreditRate !== singlePresenceRate(p))
    throw new Error('the single-presence rate does not rebuild');
  if (record.decision !== decisionOf(merged) || record.pair.decision !== record.decision)
    throw new Error('the decision does not follow the rule');
  if (record.cost?.paid?.ceiling !== 9) throw new Error('the paid ceiling moved');
  return `two-pass green: ${record.draws.length} draws, mean ${String(record.variance.all.mean.toFixed(4))} / ${String(record.variance.core.mean.toFixed(4))}, merged ${String(merged.comments)} comments / ${String(merged.truePositives)} credits -> ${String(merged.f1.toFixed(4))} / ${String(merged.coreF1.toFixed(4))} · ${record.decision}`;
}

/** The committed inputs, read once. */
export function readTwoPassInputs({ corpus = CORPUS_PATH, matrices: matrixPaths = null } = {}) {
  const local = (path) => (path.startsWith('/') ? path : join(ROOT, path));
  const categories = goldenCategoriesOf(local(corpus));
  const matrices = {};
  for (const entry of DRAWS) {
    const path = matrixPaths?.[entry.key] ?? entry.matrix;
    matrices[entry.key] = JSON.parse(readFileSync(local(path), 'utf8'));
  }
  return { categories, matrices };
}

/* ---------------------------------------------------------------------------------------------------------------- */
/* CLI                                                                                                               */
/* ---------------------------------------------------------------------------------------------------------------- */

function argumentsOf(argv) {
  const options = { corpus: CORPUS_PATH, out: '', check: '', assert: '' };
  let at = 0;
  while (at < argv.length) {
    const flag = argv[at];
    const value = argv[at + 1];
    if (flag === '--corpus' && value !== undefined) options.corpus = value;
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
      'usage: node scripts/martian-two-pass-price.mjs [--corpus <dir>] [--out <json>] [--check <json>] [--assert <json>]\n',
    );
    process.exit(2);
  }
  if (options.assert !== '' && options.out === '' && options.check === '') {
    try {
      process.stdout.write(
        `${assertTwoPassPrice(JSON.parse(readFileSync(local(options.assert), 'utf8')))}\n`,
      );
    } catch (error) {
      process.stderr.write(
        `${options.assert} failed its own arithmetic: ${String(error?.message ?? error)}\n`,
      );
      process.exit(1);
    }
    return;
  }
  const record = twoPassRecord(readTwoPassInputs({ corpus: options.corpus }));
  const rendered = `${JSON.stringify(record, null, 2)}\n`;
  if (options.out !== '') {
    writeFileSync(local(options.out), rendered);
    process.stdout.write(`MARTIAN-TWO-PASS ${options.out} written\n`);
  }
  if (options.check !== '') {
    const committed = readFileSync(local(options.check), 'utf8');
    if (committed !== rendered) {
      process.stderr.write(`${options.check} does not reproduce from the committed draws\n`);
      process.exit(1);
    }
    process.stdout.write(`MARTIAN-TWO-PASS ${options.check} matches byte for byte\n`);
  }
  if (options.assert !== '') {
    try {
      process.stdout.write(
        `${assertTwoPassPrice(JSON.parse(readFileSync(local(options.assert), 'utf8')))}\n`,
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
