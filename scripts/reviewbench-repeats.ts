// ReviewBench repeated-run summary (R-291)
//
// Reads `<root>/r<i>/scoring/results.json` for i = 1..repeats, summarises each repeat and their mean/range/sd through
// the pure module (`summarizeReviewBenchRepeats`), and optionally compares the first repeat's frozen findings with a
// re-judge (`--rejudge <results.json>`) through `compareReviewBenchRejudge`. Writes the summary to `--out` when given
// and always prints it to stdout.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

import {
  compareReviewBenchRejudge,
  summarizeReviewBenchRepeats,
} from '../packages/intelligence/src/review/reviewbench.js';

function argument(name: string): string | undefined {
  const at = process.argv.indexOf(name);
  if (at === -1) return undefined;
  const value = process.argv[at + 1];
  if (value === undefined || value.startsWith('--')) {
    throw new Error(`${name} requires a value`);
  }
  return value;
}

function readJson(path: string): unknown {
  if (!existsSync(path)) throw new Error(`missing scoring file: ${path}`);
  return JSON.parse(readFileSync(path, 'utf-8')) as unknown;
}

function detailsPath(resultsPath: string): string {
  return resultsPath.endsWith('.json')
    ? `${resultsPath.slice(0, -'.json'.length)}.details.json`
    : `${resultsPath}.details.json`;
}

function main(): void {
  const root = argument('--root');
  if (root === undefined) throw new Error('--root is required');
  const repeatsRaw = argument('--repeats') ?? '1';
  if (!/^\d+$/.test(repeatsRaw) || Number(repeatsRaw) < 1) {
    throw new Error(`--repeats must be a positive integer, received ${JSON.stringify(repeatsRaw)}`);
  }
  const repeats = Number(repeatsRaw);

  const resultPaths = Array.from({ length: repeats }, (_unused, index) =>
    join(resolve(root), `r${String(index + 1)}`, 'scoring', 'results.json'),
  );
  const summary = summarizeReviewBenchRepeats(resultPaths.map(readJson));

  const rejudgeResults = argument('--rejudge');
  let judgeRepeat: unknown;
  if (rejudgeResults !== undefined) {
    const firstResults = resultPaths[0]!;
    const comparison = compareReviewBenchRejudge(
      readJson(detailsPath(firstResults)),
      readJson(detailsPath(resolve(rejudgeResults))),
    );
    judgeRepeat = {
      first: firstResults,
      second: resolve(rejudgeResults),
      comparison,
    };
  }

  const output = judgeRepeat === undefined ? summary : { ...summary, judgeRepeat };
  const text = `${JSON.stringify(output, null, 2)}\n`;
  const out = argument('--out');
  if (out !== undefined) {
    const target = resolve(out);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, text);
  }
  process.stdout.write(text);
}

try {
  main();
} catch (error) {
  console.error(
    `reviewbench repeats summary failed: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exit(1);
}
