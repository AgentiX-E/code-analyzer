#!/usr/bin/env node
// @code-analyzer — Fit on one paid artifact and score another, without refitting on the artifact under test
//
//     node scripts/aacr-text-selector-external.mjs \
//       --train benchmarks/aacr-pool-196.json --test benchmarks/aacr-run-<id>.json \
//       --out benchmarks/aacr-text-selector-external-<id>.json
//
// **§264.4 registered this before the selector could ship.** The leave-one-pull-request-out reading says words separate
// comments whose pull requests were held out, but it still fits and scores one corpus. This command is the independent
// test: the model is fitted on the training artifact alone, then scores the test artifact with no access to its labels.
// The only test-side value the scorer reads is `text`; `matchedGoldens` is used by the metric after the ordering is fixed.
//
// **The volume list is the test list's own.** A 50-pull-request slice may hold fewer than 500 posted comments, so asking
// for 500 would measure an exhausted pool rather than a selector. The default is every registered volume the list can
// reach plus the list's own size, which is the anchor.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { fitTextSelector, scoreTextSelector } from './lib/text-selector.mjs';
import { CURVE_VOLUMES, postedList, volumeCurve } from './lib/volume-curve.mjs';

const round = (value) => Math.round(Number(value) * 1e6) / 1e6;
const goldensOf = (artifact) => {
  const total = Number(artifact?.missedGoldens?.total ?? 0);
  if (!(total > 0))
    throw new Error('the test artifact carries no missedGoldens.total; the denominator is unknown');
  return total;
};

export function externalScores(training, findings) {
  const train = postedList(training);
  const model = fitTextSelector(train);
  return {
    model: {
      posted: train.length,
      positiveDocs: model.positiveDocs,
      negativeDocs: model.negativeDocs,
      vocabulary: model.vocabulary,
    },
    scores: scoreTextSelector(model, findings),
  };
}

export function externalReading(training, test, volumes) {
  const findings = postedList(test);
  const fitted = externalScores(training, findings);
  const goldens = goldensOf(test);
  const baseline = volumeCurve({
    posted: findings,
    goldens,
    volumes:
      volumes ??
      [...new Set([...CURVE_VOLUMES, findings.length])]
        .filter((value) => value <= findings.length)
        .sort((a, b) => a - b),
  });
  const scores = fitted.scores;
  const selected = volumeCurve({
    posted: findings.map((finding, at) => ({ ...finding, score: scores[at] })),
    goldens,
    volumes: baseline.points.map((point) => point.volume),
  });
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
    model: 'bernoulli-naive-bayes-text-unigram-bigram-frozen-v1',
    training: fitted.model,
    test: {
      posted: findings.length,
      goldens,
      reachable: baseline.reachable,
      pulls: new Set(findings.map((finding) => finding.pr)).size,
    },
    points,
    improvedAtEveryConstrainedVolume:
      points.some((point) => point.volume < findings.length) &&
      points.filter((point) => point.volume < findings.length).every((point) => point.deltaF1 > 0),
    anchoredAtPostedVolume:
      points.at(-1)?.volume === findings.length &&
      points.at(-1)?.deltaF1 === 0 &&
      points.at(-1)?.deltaTp === 0,
  };
}

export function invokedAsMain(entry, url = import.meta.url) {
  return entry !== undefined && url === pathToFileURL(entry).href;
}

export function main(tokens, io = { log: console.log, error: console.error }) {
  const options = { train: null, test: null, out: null, check: null, json: false };
  for (let at = 0; at < tokens.length; at += 1) {
    const token = tokens[at];
    if (token === '--' && at === 0) continue;
    if (token === '--train') options.train = tokens.at((at += 1)) ?? null;
    else if (token === '--test') options.test = tokens.at((at += 1)) ?? null;
    else if (token === '--out') options.out = tokens.at((at += 1)) ?? null;
    else if (token === '--check') options.check = tokens.at((at += 1)) ?? null;
    else if (token === '--json') options.json = true;
    else if (token === '--help' || token === '-h') options.train = null;
    else throw new Error(`unknown argument "${token}"`);
  }
  if (options.train === null || options.test === null) {
    io.log(
      'usage: node scripts/aacr-text-selector-external.mjs --train <pool> --test <artifact> [--out <file>] [--check <file>] [--json]',
    );
    return 0;
  }
  const load = (path) => {
    const full = resolve(path);
    if (!existsSync(full)) throw new Error(`no artifact at ${full}`);
    return JSON.parse(readFileSync(full, 'utf8'));
  };
  const reading = externalReading(load(options.train), load(options.test));
  const text = `${JSON.stringify(reading, null, 2)}\n`;
  if (options.out !== null) writeFileSync(resolve(options.out), text);
  if (options.check !== null) {
    const full = resolve(options.check);
    if (!existsSync(full) || readFileSync(full, 'utf8') !== text) {
      io.error(
        `the committed external reading at ${full} no longer matches its two artifacts or the algorithm`,
      );
      return 1;
    }
    io.log(`external selector matches ${options.check}: ${String(reading.test.pulls)} test pulls`);
    return 0;
  }
  if (options.json) {
    io.log(text.trimEnd());
    return 0;
  }
  io.log(
    `trained on ${String(reading.training.posted)} comments; tested on ${String(reading.test.pulls)} pulls / ${String(reading.test.posted)} comments / ${String(reading.test.goldens)} goldens`,
  );
  io.log('volume   base tp  text tp   base F1   text F1    delta');
  for (const point of reading.points) {
    const percent = (value) => `${(value * 100).toFixed(2)}%`.padStart(9);
    io.log(
      `${String(point.volume).padStart(6)}${String(point.baseline.tp).padStart(9)}${String(point.text.tp).padStart(9)}${percent(point.baseline.f1)}${percent(point.text.f1)}${(point.deltaF1 >= 0 ? '+' : '') + (point.deltaF1 * 100).toFixed(2)}`.padStart(
        9,
      ),
    );
  }
  return 0;
}

if (invokedAsMain(process.argv[1])) process.exitCode = main(process.argv.slice(2));
