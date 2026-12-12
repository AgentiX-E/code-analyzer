#!/usr/bin/env node
// @code-analyzer — Count which corpora the competitor's record is over, from the files, in CI
//
//     node scripts/aacr-record-geometry.mjs \
//       --baseline benchmarks/aacr/competitor-baseline.json \
//       --aacr benchmarks/aacr-pool-196.json \
//       --martian benchmarks/martian/positive_samples.json
//
// **The AACR side comes from an artifact rather than from the corpus**, because the corpus is cloned from GitHub at run
// time and is not in this tree - while a union artifact records the goldens of **every pull request its slices read**,
// including the ones the reviewer said nothing about. That is the same property that makes a level over the union
// honest, used here to state the corpus without vendoring it.
//
// **Exit code is the finding**: zero when the recorded rows partition exactly, non-zero when a row is in two corpora.
// A row in neither is printed and does not fail - it is a row a future record could still be bought for, not an error.

import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { recordGeometry } from './lib/record-geometry.mjs';

function argv(tokens) {
  const options = { baseline: null, aacr: null, martian: null, json: false };
  for (let at = 0; at < tokens.length; at += 1) {
    const token = tokens[at];
    if (token === '--baseline') options.baseline = tokens.at((at += 1)) ?? null;
    else if (token === '--aacr') options.aacr = tokens.at((at += 1)) ?? null;
    else if (token === '--martian') options.martian = tokens.at((at += 1)) ?? null;
    else if (token === '--json') options.json = true;
    else if (token === '--help' || token === '-h') options.baseline = null;
    else throw new Error(`unknown argument "${token}"`);
  }
  return options;
}

const load = (path, what) => {
  const full = resolve(path);
  if (!existsSync(full)) throw new Error(`no ${what} at ${full}`);
  return JSON.parse(readFileSync(full, 'utf8'));
};

/** The pull-request URLs a corpus file holds, under either schema. */
const urlsOf = (rows) => rows.map((row) => String(row?.githubPrUrl ?? row?.pr ?? row?.url ?? ''));

function main() {
  const options = argv(process.argv.slice(2));
  if (options.baseline === null || (options.aacr === null && options.martian === null)) {
    console.log(
      'usage: node scripts/aacr-record-geometry.mjs --baseline <record.json> [--aacr <pool artifact|corpus.json>] ' +
        '[--martian <positive_samples.json>] [--json]',
    );
    return;
  }

  const baseline = load(options.baseline, 'competitor record');
  const corpora = {};

  if (options.aacr !== null) {
    const file = load(options.aacr, 'AACR corpus');
    // **An artifact answers with `goldensByPull`**, which names every pull request its slices read; a corpus file
    // answers with its rows.
    const pulls = file.goldensByPull;
    corpora.aacr =
      pulls === null || typeof pulls !== 'object'
        ? urlsOf(Array.isArray(file) ? file : Object.values(file))
        : Object.keys(pulls);
  }
  if (options.martian !== null) {
    const file = load(options.martian, 'Martian corpus');
    corpora.martian = urlsOf(Array.isArray(file) ? file : Object.values(file));
  }

  const geometry = recordGeometry({ baseline, corpora });

  if (options.json) {
    console.log(JSON.stringify(geometry, null, 2));
    return;
  }

  console.log(
    `recorded: ${String(geometry.recorded)} pull requests, by corpus: ${JSON.stringify(geometry.byCorpus)}`,
  );
  console.log(
    `partition closes: ${String(geometry.closes)}` +
      (geometry.inNeither.length === 0
        ? ' — every recorded row belongs to exactly one corpus'
        : ` — ${String(geometry.inNeither.length)} rows belong to none: ${geometry.inNeither.join(' ')}`),
  );
}

main();
