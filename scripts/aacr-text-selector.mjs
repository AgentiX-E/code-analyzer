#!/usr/bin/env node
// @code-analyzer — Measure the text selector on the committed pool, and hold the reading to an artifact
//
//     node scripts/aacr-text-selector.mjs --out benchmarks/aacr-text-selector.json
//     node scripts/aacr-text-selector.mjs --check benchmarks/aacr-text-selector.json
//
// **The question is not "can a classifier fit this corpus" but "can words rank a pull request whose labels it has never
// seen".** Every score is leave-one-pull-request-out, and both orderings are thinned by `atVolume`, so the only difference
// between the two columns is the signal. **The shipped order is not mutated**: the selector writes a copy whose `score` is
// the text model's log-odds, which is the same contract `rankedAt` uses for any candidate ordering.
//
// **Exit code is the finding.** `--check` fails when the committed reading no longer matches the rows or the algorithm,
// so a section that quotes a selector's gain cannot outlive either.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { textSelectorScores } from './lib/text-selector.mjs';
import { CURVE_VOLUMES, postedList, volumeCurve } from './lib/volume-curve.mjs';

const round = (value) => Math.round(Number(value) * 1e6) / 1e6;

/** The artifact this command publishes: one baseline, one text ordering, and the difference at every volume. */
export function artifact(pool, volumes = CURVE_VOLUMES) {
  const posted = postedList(pool);
  let goldens = 0;
  for (const count of Object.values(pool.goldensByPull ?? {})) goldens += Number(count) || 0;
  const baseline = volumeCurve({ posted, goldens, volumes });
  const scores = textSelectorScores(posted);
  const rescored = posted.map((finding, at) => ({ ...finding, score: scores[at] }));
  const selected = volumeCurve({ posted: rescored, goldens, volumes });
  const points = baseline.points.map((point, at) => {
    const other = selected.points[at];
    return {
      volume: point.volume,
      baseline: {
        emitted: point.emitted,
        tp: point.tp,
        precision: round(point.precision),
        recall: round(point.recall),
        f1: round(point.f1),
      },
      text: {
        emitted: other.emitted,
        tp: other.tp,
        precision: round(other.precision),
        recall: round(other.recall),
        f1: round(other.f1),
      },
      deltaF1: round(other.f1 - point.f1),
      deltaTp: other.tp - point.tp,
    };
  });
  return {
    model: 'bernoulli-naive-bayes-text-unigram-bigram-lopo-v1',
    folds: new Set(posted.map((finding) => finding.pr)).size,
    posted: baseline.posted,
    goldens: baseline.goldens,
    reachable: baseline.reachable,
    points,
    improvedAtEveryConstrainedVolume: points
      .filter((point) => point.volume < baseline.posted)
      .every((point) => point.deltaF1 > 0),
    anchoredAtPostedVolume:
      points.at(-1)?.volume === baseline.posted &&
      points.at(-1)?.deltaF1 === 0 &&
      points.at(-1)?.deltaTp === 0,
  };
}

export function main(tokens, io = { log: console.log, error: console.error }) {
  const options = { pool: 'benchmarks/aacr-pool-196.json', out: null, check: null, json: false };
  for (let at = 0; at < tokens.length; at += 1) {
    const token = tokens[at];
    if (token === '--out') options.out = tokens.at((at += 1)) ?? null;
    else if (token === '--check') options.check = tokens.at((at += 1)) ?? null;
    else if (token === '--json') options.json = true;
    else if (token === '--help' || token === '-h') options.pool = null;
    else if (token.startsWith('--')) throw new Error(`unknown argument "${token}"`);
    else options.pool = token;
  }
  if (options.pool === null) {
    io.log(
      'usage: node scripts/aacr-text-selector.mjs [<pool artifact>] [--out <file>] [--check <file>] [--json]',
    );
    return 0;
  }

  const full = resolve(options.pool);
  if (!existsSync(full)) throw new Error(`no pool artifact at ${full}`);
  const reading = artifact(JSON.parse(readFileSync(full, 'utf8')));
  const text = `${JSON.stringify(reading, null, 2)}\n`;
  if (options.out !== null) writeFileSync(resolve(options.out), text);

  if (options.check !== null) {
    const committed = resolve(options.check);
    if (!existsSync(committed)) {
      io.error(`no committed selector reading at ${committed}; run with --out first`);
      return 1;
    }
    if (readFileSync(committed, 'utf8') !== text) {
      io.error(
        `the committed selector reading at ${committed} no longer matches ${options.pool} or the algorithm; ` +
          'regenerate it and say in the section what moved',
      );
      return 1;
    }
    io.log(
      `selector matches ${options.check}: ${String(reading.folds)} folds, ` +
        `${String(reading.points.filter((point) => point.volume < reading.posted && point.deltaF1 > 0).length)}/` +
        `${String(reading.points.filter((point) => point.volume < reading.posted).length)} constrained volumes improved`,
    );
    return 0;
  }

  if (options.json) {
    io.log(text.trimEnd());
    return 0;
  }

  io.log(
    `${reading.model}: ${String(reading.folds)} leave-one-pull-request-out folds over ` +
      `${String(reading.posted)} posted comments and ${String(reading.goldens)} goldens`,
  );
  io.log('volume   base tp  text tp   base F1   text F1    delta');
  for (const point of reading.points) {
    const percent = (value) => `${(value * 100).toFixed(2)}%`.padStart(9);
    io.log(
      `${String(point.volume).padStart(6)}${String(point.baseline.tp).padStart(9)}` +
        `${String(point.text.tp).padStart(9)}${percent(point.baseline.f1)}${percent(point.text.f1)}` +
        `${(point.deltaF1 >= 0 ? '+' : '') + (point.deltaF1 * 100).toFixed(2)}`.padStart(9),
    );
  }
  return 0;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href)
  process.exitCode = main(process.argv.slice(2));
