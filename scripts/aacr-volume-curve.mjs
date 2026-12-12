#!/usr/bin/env node
// @code-analyzer — Draw the volume curve of the posted list, from files, and hold it to a committed artifact
//
//     node scripts/aacr-volume-curve.mjs benchmarks/aacr-pool-196.json \
//       --out benchmarks/aacr-volume-curve.json
//     node scripts/aacr-volume-curve.mjs --check benchmarks/aacr-volume-curve.json
//
// **Why a curve and not a single figure.** §262.4 puts both reviewers at one volume to compare them, and the reason is
// arithmetic rather than methodological taste: with one golden per comment at most, `F1 ≤ 2V/(V+G)`, so the same
// reviewer scores 13.61 % at 110 comments and 40.08 % at 1 054 over the same 196 pull requests. **A headline quoted
// without its volume is a different question, not a weaker answer.**
//
// **What the curve is for.** The gap between the ceiling column and the reading column is the most any separation feature
// could be worth at that volume. On the committed pool it is 4.08 points at the competitor's volume, and the strongest
// observable property in the pool buys 0.49 of them - which is the measurement that decides whether to build a selector
// or to buy a signal. **Exit code is the finding**: `--check` fails when the committed curve no longer matches the rows.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { CURVE_VOLUMES, postedList, volumeCurve } from './lib/volume-curve.mjs';

const round = (value) => Math.round(Number(value) * 1e6) / 1e6;

function argv(tokens) {
  const options = {
    pool: 'benchmarks/aacr-pool-196.json',
    volumes: CURVE_VOLUMES,
    out: null,
    check: null,
    json: false,
  };
  for (let at = 0; at < tokens.length; at += 1) {
    const token = tokens[at];
    if (token === '--out') options.out = tokens.at((at += 1)) ?? null;
    else if (token === '--check') options.check = tokens.at((at += 1)) ?? null;
    else if (token === '--volumes')
      options.volumes = String(tokens.at((at += 1)) ?? '')
        .split(',')
        .map((part) => Number(part.trim()))
        .filter((value) => Number.isFinite(value) && value > 0);
    else if (token === '--json') options.json = true;
    else if (token === '--help' || token === '-h') options.pool = null;
    else if (token.startsWith('--')) throw new Error(`unknown argument "${token}"`);
    else options.pool = token;
  }
  return options;
}

const load = (path, what) => {
  const full = resolve(path);
  if (!existsSync(full)) throw new Error(`no ${what} at ${full}`);
  return JSON.parse(readFileSync(full, 'utf8'));
};

/** The artifact this command publishes: the curve, rounded once so two runs of the same rows are the same bytes. */
export function artifact(pool, volumes = CURVE_VOLUMES) {
  const posted = postedList(pool);
  let goldens = 0;
  for (const count of Object.values(pool.goldensByPull ?? {})) goldens += Number(count) || 0;
  const curve = volumeCurve({ posted, goldens, volumes });
  return {
    posted: curve.posted,
    goldens: curve.goldens,
    reachable: curve.reachable,
    filter: { comments: curve.filter.comments, f1: round(curve.filter.f1) },
    points: curve.points.map((point) => ({
      volume: point.volume,
      emitted: point.emitted,
      tp: point.tp,
      precision: round(point.precision),
      recall: round(point.recall),
      f1: round(point.f1),
      ceiling: round(point.ceiling),
      headroom: round(point.headroom),
      shortfall: point.shortfall,
    })),
  };
}

export function main(tokens, io = { log: console.log, error: console.error }) {
  const options = argv(tokens);
  if (options.pool === null) {
    io.log(
      'usage: node scripts/aacr-volume-curve.mjs [<pool artifact>] [--volumes 110,200] [--out <file>] ' +
        '[--check <file>] [--json]',
    );
    return 0;
  }

  const curve = artifact(load(options.pool, 'pool artifact'), options.volumes);
  const text = `${JSON.stringify(curve, null, 2)}\n`;

  if (options.out !== null) writeFileSync(resolve(options.out), text);

  if (options.check !== null) {
    const full = resolve(options.check);
    if (!existsSync(full)) {
      io.error(`no committed curve at ${full}; run with --out first`);
      return 1;
    }
    if (readFileSync(full, 'utf8') !== text) {
      io.error(
        `the committed curve at ${full} no longer matches the rows in ${options.pool}; ` +
          'regenerate it and say in the section what moved',
      );
      return 1;
    }
    io.log(
      `curve matches ${options.check}: ${String(curve.posted)} posted, ${String(curve.goldens)} goldens`,
    );
    return 0;
  }

  if (options.json) {
    io.log(text.trimEnd());
    return 0;
  }

  io.log(
    `posted ${String(curve.posted)} comments over ${String(curve.goldens)} goldens, reaching ` +
      `${String(curve.reachable)} of them`,
  );
  io.log('volume  emitted      tp   precision   recall       f1   ceiling  headroom');
  for (const point of curve.points) {
    const percent = (value) => `${(value * 100).toFixed(2)}%`.padStart(9);
    io.log(
      `${String(point.volume).padStart(6)}${String(point.emitted).padStart(9)}${String(point.tp).padStart(8)}` +
        `${percent(point.precision)}${percent(point.recall)}${percent(point.f1)}${percent(point.ceiling)}` +
        `${percent(point.headroom)}` +
        (point.shortfall > 0 ? `  (pool exhausted ${String(point.shortfall)} short)` : ''),
    );
  }
  io.log(
    `a filter posting each reachable golden once: ${String(curve.filter.comments)} comments, ` +
      `f1 ${(curve.filter.f1 * 100).toFixed(2)}% - the prize, not a claim that anything can pick them`,
  );
  return 0;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href)
  process.exitCode = main(process.argv.slice(2));
