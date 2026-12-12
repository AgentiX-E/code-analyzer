#!/usr/bin/env node
// @code-analyzer — add the rows of paid record-mode runs to the file every later run replays
//
// The competitor arm is bought once per pull request and replayed after that, which is what makes a two-reviewer benchmark
// affordable. **That mechanism only accumulates if the rows can be carried into the file the next run reads**: the
// 2026-12-12 record-mode runs bought 114 rows across four disjoint slices of the AACR answer key, and each of them lived
// in its own downloaded artifact.
//
//     node scripts/aacr-competitor-merge.mjs \
//       --base benchmarks/aacr/competitor-baseline.json \
//       --add /tmp/run-a/benchmarks/aacr/competitor-baseline.json --run 48930704244 \
//       --add /tmp/run-b/benchmarks/aacr/competitor-baseline.json --run 48930706855 \
//       --selection benchmarks/aacr-pool-196.json \
//       --out benchmarks/aacr/competitor-baseline.json
//
// **`--selection` is the corpus this file now describes**, and it is what turns the difference between the rows and the
// answer key into a named list of holes rather than an unstated shortfall: the file is 161 of the AACR pool's 196 pull
// requests, and the 35 that are absent are published one by one.
//
// **The rules live in `scripts/lib/competitor-merge.mjs`** - a union with four refusals (another judge, another tool, two
// different rows for one key, a row with no key) and an order-independent output. This file is the command: it reads the
// arguments, calls the library, and prints what changed.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { mergeBaselines } from './lib/competitor-merge.mjs';

/** The keys of a selection file, in three shapes this repository already publishes. */
export function selectionOf(parsed) {
  if (Array.isArray(parsed)) {
    return parsed
      .map((entry) =>
        typeof entry === 'string'
          ? entry
          : typeof entry?.githubPrUrl === 'string'
            ? entry.githubPrUrl
            : null,
      )
      .filter((key) => key !== null);
  }
  // **A pool artifact** (`benchmarks/aacr-pool-196.json`) carries one golden count per pull request and nothing else the
  // merge needs, which is exactly the shape a selection is.
  if (
    parsed &&
    typeof parsed === 'object' &&
    parsed.goldensByPull &&
    typeof parsed.goldensByPull === 'object'
  ) {
    return Object.keys(parsed.goldensByPull);
  }
  throw new Error(
    'the selection must be a corpus (an array of rows carrying `githubPrUrl`), a list of pull request URLs, or a pool ' +
      'artifact carrying `goldensByPull`',
  );
}

const USAGE = `usage: node scripts/aacr-competitor-merge.mjs --base <baseline.json> \\
  --add <artifact-baseline.json> --run <run-id> [--add ... --run ...] \\
  --selection <pool.json | corpus.json> --out <baseline.json> [--check <baseline.json>] [--run-date YYYY-MM-DD]`;

/**
 * **The command as a function of its arguments**, so a test can assert what it computed while stdout stays what a human
 * reads - the arrangement `aacr-pool-union.mjs` uses, for the same reason.
 */
export function mergeFromArguments({ base, additions, selection, runDate }) {
  const read = (path) => JSON.parse(readFileSync(resolve(path), 'utf8'));
  if (!existsSync(resolve(base))) throw new Error(`no base baseline at ${resolve(base)}`);
  const selectionKeys = selectionOf(read(selection));
  const records = additions.map((entry) => {
    if (entry.run === null)
      throw new Error(
        'every --add needs a --run, because a row whose purchase cannot be named is a row taken on trust',
      );
    if (!existsSync(resolve(entry.path)))
      throw new Error(`no artifact baseline at ${resolve(entry.path)}`);
    return { baseline: read(entry.path), run: entry.run };
  });
  return {
    merged: mergeBaselines({
      base: read(base),
      additions: records,
      selection: selectionKeys,
      run: runDate ?? new Date().toISOString().slice(0, 10),
    }),
    rows: { base: Object.keys(read(base).pulls ?? {}).length, selection: selectionKeys.length },
  };
}

function parseArguments(argv) {
  const options = {
    base: null,
    additions: [],
    selection: null,
    out: null,
    check: null,
    runDate: null,
  };
  let pending = null;
  for (const token of argv) {
    if (token === '--base') pending = 'base';
    else if (token === '--add') pending = 'add';
    else if (token === '--run') pending = 'run';
    else if (token === '--selection') pending = 'selection';
    else if (token === '--out') pending = 'out';
    else if (token === '--check') pending = 'check';
    else if (token === '--run-date') pending = 'runDate';
    else if (pending === null) throw new Error(`unexpected argument "${token}"`);
    else {
      if (pending === 'base') options.base = token;
      else if (pending === 'out') options.out = token;
      else if (pending === 'check') options.check = token;
      else if (pending === 'selection') options.selection = token;
      else if (pending === 'runDate') options.runDate = token;
      else if (pending === 'add') options.additions.push({ path: token, run: null });
      else if (pending === 'run') {
        const last = options.additions.at(-1);
        if (last === undefined) throw new Error('--run must follow the --add it names');
        last.run = token;
      }
      pending = null;
    }
  }
  return options;
}

export function main(argv) {
  const options = parseArguments(argv);
  if (
    options.base === null ||
    options.additions.length === 0 ||
    options.selection === null ||
    options.out === null
  ) {
    console.error(USAGE);
    process.exitCode = 2;
    return null;
  }
  let result;
  try {
    result = mergeFromArguments(options);
  } catch (error) {
    console.error(`AACR-MERGE refused: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
    return null;
  }

  const merged = result.merged;
  const rows = Object.keys(merged.pulls).length;
  const holes = merged.provenance.knownAbsences.pulls.length;
  const text = `${JSON.stringify(merged, null, 2)}\n`;

  if (options.check !== null) {
    const current = readFileSync(resolve(options.check), 'utf8');
    if (current !== text) {
      console.error(
        `${options.check}: the merged record does not reproduce this file, so one of the two is stale`,
      );
      process.exitCode = 1;
      return merged;
    }
    console.log(`AACR-MERGE reproduces ${resolve(options.check)} byte for byte`);
    return merged;
  }

  mkdirSync(dirname(resolve(options.out)), { recursive: true });
  writeFileSync(resolve(options.out), text);
  console.log(
    `AACR-MERGE ${String(result.rows.base)} rows + ${
      options.additions.length
    } artifact(s) = ${String(rows)} rows of a ${String(result.rows.selection)}-pull-request selection · ` +
      `${String(merged.provenance.recordedRows)} recorded, ${String(merged.provenance.transcribedRows)} transcribed · ` +
      `${String(holes)} hole(s) named`,
  );
  for (const origin of merged.provenance.origins) {
    console.log(
      `  ${String(origin.run)}${origin.workflowRun ? ` (run ${String(origin.workflowRun)})` : ''}: ${String(
        origin.pulls,
      )} row(s) contributed`,
    );
  }
  if (holes > 0)
    console.log(
      `  the file is short of the selection on ${String(holes)} pull request(s), named in provenance.knownAbsences`,
    );
  console.log(`AACR-MERGE wrote ${resolve(options.out)}`);
  return merged;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2));
}
