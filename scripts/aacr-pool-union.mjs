#!/usr/bin/env node
// @code-analyzer — Two hundred pull requests, unioned from slices, and the head-to-head the union can finally draw
//
// **The run that meant to answer the standing question was killed by its own size.** `48803762643` asked one job for
// all two hundred pull requests of AACR-Bench under the shipped arm; the reviewer worked for three hours and thirty-four
// minutes and then the hosted runner stopped answering. **A job whose size is the experiment is a job that fails as an
// infrastructure fault and reads as a measurement that was not taken**, so the corpus is read in slices and the pools
// are unioned here.
//
//     node scripts/aacr-pool-union.mjs a.json b.json c.json --out benchmarks/aacr-union-200.json
//     node scripts/aacr-pool-union.mjs a.json b.json c.json --baseline benchmarks/aacr/competitor-baseline.json
//
// **It computes no score of its own.** Each finding row already carries the goldens it matched, so the union is a row
// set and `scripts/lib/like-for-like.mjs` remains the only scorer - **a second implementation of a score is a second
// score** (§121.3). What this command adds is the refusal list: overlaps, two arms, two corpora, two judges, an absent
// pool. `scripts/aacr-merge-slices.mjs` is a different tool for a different question (a *level* over coverage rows);
// this one answers *how the two reviewers compare on the rows both of them hold*, which needs the findings themselves.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { likeForLike } from './lib/like-for-like.mjs';
import { shippedLevel, unionPools } from './lib/pool-union.mjs';

function argv(tokens) {
  const options = { artifacts: [], out: null, baseline: null, json: false };
  for (let at = 0; at < tokens.length; at += 1) {
    const token = tokens[at];
    if (token === '--out') options.out = tokens.at((at += 1)) ?? null;
    else if (token === '--baseline') options.baseline = tokens.at((at += 1)) ?? null;
    else if (token === '--json') options.json = true;
    else if (token === '--help' || token === '-h') options.artifacts = [];
    else if (!token.startsWith('-')) options.artifacts.push(token);
    else throw new Error(`unknown argument "${token}"`);
  }
  return options;
}

function load(path, what) {
  const full = resolve(path);
  if (!existsSync(full)) throw new Error(`no ${what} at ${full}`);
  return JSON.parse(readFileSync(full, 'utf8'));
}

const HEADER = `${'side'.padEnd(18)} ${'cmts'.padStart(5)} ${'TP'.padStart(4)} ${'P'.padStart(8)} ${'R'.padStart(8)} ${'F1'.padStart(8)}`;

function row(label, side) {
  return [
    label.padEnd(18),
    String(side.emitted).padStart(5),
    String(side.protocol.tp).padStart(4),
    side.protocol.precision.toFixed(4).padStart(8),
    side.protocol.recall.toFixed(4).padStart(8),
    side.protocol.f1.toFixed(4).padStart(8),
  ].join(' ');
}

/** **The artifact, and nothing in it that was not read from a slice.** No timestamp: the union must regenerate byte for byte. */
export function poolArtifact(merged) {
  return {
    comment:
      "A pool read in slices and unioned without re-scoring: the rows are the slices' own, the arm, corpus and judge " +
      'are asserted identical by scripts/lib/pool-union.mjs, and every slice names the run that produced it.',
    slices: merged.slices,
    silent: merged.silent,
    arm: merged.arm,
    corpus: merged.corpus,
    // **Which version and how many rows**, because the label is the same for all three versions of the corpus.
    corpusVersion: merged.corpusVersion,
    corpusRows: merged.corpusRows,
    judge: merged.judge,
    pullRequestsReviewed: merged.pullRequestsReviewed,
    pullRequestsWithFindings: merged.pullRequests,
    // **The goldens per pull request, carried so a level can be drawn from this artifact alone** - with the silent
    // pulls in it, which is the difference between a denominator and the pulls that matched.
    goldensByPull: Object.fromEntries(
      [...merged.goldensByPull.entries()].sort(([left], [right]) => left.localeCompare(right)),
    ),
    slicesWithoutGoldens: merged.slicesWithoutGoldens,
    rankedFindings: merged.rows,
  };
}

/**
 * **The command, and the reading it made, returned as well as printed.**
 *
 * A `main` that only writes to stdout can be tested only through a pipe, and a test that reads a pipe measures the
 * formatting rather than the arithmetic. Returning `{ merged, level, comparison }` lets a test assert the numbers the
 * command computed while the printed reading stays what a human reads - **one computation, two audiences**.
 */
export function main(tokens) {
  const options = argv(tokens);
  if (options.artifacts.length === 0) {
    console.log(
      'usage: node scripts/aacr-pool-union.mjs <artifact.json> [artifact.json ...] ' +
        '[--out merged.json] [--baseline competitor-baseline.json] [--json]',
    );
    console.log(
      '  the slices must be disjoint, one arm, one corpus, one judge; the union is refused otherwise',
    );
    return null;
  }

  const merged = unionPools({ artifacts: options.artifacts.map((path) => load(path, 'artifact')) });

  /**
   * **The union's own level**, which is a different question from the head-to-head: this one is over the whole corpus
   * the slices read. **The reading is named**, because a run publishes two - the shipped cut and the lanes' governed
   * view - and this one is the first.
   *
   * It is computed here, before either reading is printed, because `--json` carries it too: a level that existed only
   * on the text path would make the machine-readable artifact a different measurement from the printed one.
   */
  /**
   * **A level that cannot be drawn is a sentence, not a stack trace.** `shippedLevel` refuses a denominator that names
   * fewer pull requests than the slices read, which is the §261.4 defect one instrument later; the refusal is right and
   * the command still has a head-to-head to print, so it carries the reason instead of dying on it.
   */
  let level = null;
  let levelRefused = null;
  if (merged.slicesWithoutGoldens.length > 0)
    levelRefused = `slices without coverage rows: ${merged.slicesWithoutGoldens.join(' ')}`;
  else if (merged.goldensByPull.size === 0)
    levelRefused =
      'the union records no coverage row, so the denominator it would divide by is unknown';
  else
    try {
      level = shippedLevel(merged);
    } catch (error) {
      levelRefused = String(error instanceof Error ? error.message : error);
    }

  const comparison =
    options.baseline === null
      ? null
      : likeForLike({
          ourFindings: merged.rows,
          competitorBaseline: load(options.baseline, 'competitor baseline'),
        });

  if (options.out !== null) {
    const target = resolve(options.out);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, `${JSON.stringify(poolArtifact(merged), null, 2)}\n`);
  }

  if (options.json) {
    console.log(
      JSON.stringify(
        {
          slices: merged.slices,
          silent: merged.silent,
          pullRequestsReviewed: merged.pullRequestsReviewed,
          pullRequestsWithFindings: merged.pullRequests,
          rows: merged.rows.length,
          level,
          levelRefused,
          comparison,
        },
        null,
        2,
      ),
    );
    return { merged, level, levelRefused, comparison };
  }

  console.log(
    `slices: ${merged.slices
      .map((slice) => `${slice.runId}(skip ${slice.skip}×${slice.requested}, ${slice.rows} rows)`)
      .join(' ')}`,
  );
  console.log(
    `corpus: ${merged.corpus} · version ${merged.corpusVersion ?? 'not recorded by every slice'} · ` +
      `${String(merged.corpusRows ?? 'unknown')} rows`,
  );
  console.log(
    `union: ${merged.pullRequestsReviewed} pull requests read, ${merged.pullRequests} with findings, ${merged.rows.length} rows`,
  );
  if (merged.silent.length > 0)
    console.log(
      `silent slices: ${merged.silent.map((slice) => `${slice.runId}(skip ${slice.skip})`).join(' ')} — kept, because ` +
        "a pull the reviewer said nothing about is a pull whose goldens are still the corpus's",
    );

  // **The level is drawn above, and only its sentence is here** - the number and the machine-readable copy are one
  // computation, so the printed reading cannot disagree with the artifact `--json` writes.
  if (level !== null)
    console.log(
      `level (shipped cut, drop test + test paths + budget 12): ${level.pullRequests} pull requests, ` +
        `${level.goldens} goldens, ${level.emitted} comments — P ${(level.protocol.precision * 100).toFixed(2)} / ` +
        `R ${(level.protocol.recall * 100).toFixed(2)} / F1 ${(level.protocol.f1 * 100).toFixed(2)}`,
    );
  else console.log(`level: not drawn — ${levelRefused}`);

  if (comparison === null) return { merged, level, levelRefused, comparison };
  console.log('');
  console.log(
    `shared: ${comparison.pullRequests} pull requests, ${comparison.goldens} goldens ` +
      `(only ours ${comparison.onlyThisRepository.length}, only theirs ${comparison.onlyTheCompetitor.length})`,
  );
  // **A row set that is not their whole baseline is a comparison over a part of it**, and the part is printed here
  // rather than left for a later round to discover.
  if (comparison.onlyTheCompetitor.length > 0)
    console.log(`unreached baseline pulls: ${comparison.onlyTheCompetitor.join(' ')}`);
  console.log('');
  console.log(HEADER);
  console.log(row('this repository', comparison.sides.ours));
  console.log(row('the competitor', comparison.sides.theirs));
  return { merged, level, levelRefused, comparison };
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href)
  main(process.argv.slice(2));
