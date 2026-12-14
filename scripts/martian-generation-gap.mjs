#!/usr/bin/env node
/**
 * **Which reference goldens each reviewer can reach at all, and the shapes left over.**
 *
 * ```
 * node scripts/martian-generation-gap.mjs benchmarks/martian-pool-matrix.json \
 *   --goldens benchmarks/martian/golden_comments \
 *   --json benchmarks/martian-generation-gap.json
 * ```
 *
 * **Why this exists beside `martian-pool-curve.mjs`.** R-263 priced ranking and the cap from the pre-cap pool and found
 * the shipped ranking was noise-sized ahead of the best re-cut and raising the cap lost F1 at every step. What remains
 * is generation: of the 173 goldens both arms were judged against, how many can each arm's candidate pool reach at all,
 * and which shapes sit only with the competitor or with neither reviewer. The partition is read from the verdicts the
 * judge already returned (maximum matching for the scored counts), and each miss carries the category the golden corpus
 * itself assigned rather than a keyword rule invented here.
 *
 * **It fails closed on a corpus that disagrees with its matrix**: a golden count that differs from the matrix
 * denominator, a pull request present on one side only, or a missing arm. The `--check` flag re-derives the record and
 * refuses a committed file that differs, the rule every other record in this directory follows.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

import { GENERATION_GAP_VERSION, generationGapOf } from './lib/generation-gap.mjs';

function parseArgs(argv) {
  const options = {
    matrix: null,
    goldens: 'benchmarks/martian/golden_comments',
    tool: 'agentix-e',
    competitor: 'open-code-review-deepseek',
    comparison: null,
    json: null,
    check: false,
  };
  for (let at = 0; at < argv.length; at += 1) {
    const arg = argv[at];
    if (arg === '--goldens') options.goldens = argv[(at += 1)];
    else if (arg === '--comparison') options.comparison = argv[(at += 1)];
    else if (arg === '--tool') options.tool = argv[(at += 1)];
    else if (arg === '--competitor') options.competitor = argv[(at += 1)];
    else if (arg === '--json') options.json = argv[(at += 1)];
    else if (arg === '--check') options.check = true;
    else options.matrix = arg;
  }
  if (options.matrix === null) options.matrix = 'benchmarks/martian-pool-matrix.json';
  return options;
}

const options = parseArgs(process.argv.slice(2));
if (!existsSync(options.matrix)) {
  process.stderr.write(
    `${options.matrix} does not exist; the generation gap reads a pool matrix a judge pass wrote.\n`,
  );
  process.exit(2);
}
if (!existsSync(options.goldens)) {
  process.stderr.write(
    `${options.goldens} does not exist; the generation gap reads the golden corpus the matrix was judged against.\n`,
  );
  process.exit(2);
}

function readGoldens(directory) {
  const files = readdirSync(directory)
    .filter((name) => name.endsWith('.json'))
    .sort();
  if (files.length === 0) {
    throw new Error(`${String(directory)} carries no golden JSON files`);
  }
  const byPullRequest = new Map();
  for (const file of files) {
    const parsed = JSON.parse(readFileSync(join(directory, file), 'utf8'));
    if (!Array.isArray(parsed)) throw new Error(`${file} is not a list of pull requests`);
    for (const pull of parsed) {
      const url = String(pull?.url ?? '');
      if (url === '') throw new Error(`${file} carries an entry with no url`);
      if (byPullRequest.has(url)) {
        throw new Error(`${url} appears in more than one golden corpus file`);
      }
      const comments = Array.isArray(pull?.comments) ? pull.comments : [];
      byPullRequest.set(
        url,
        comments.map((comment) => ({
          text: String(comment?.comment ?? comment?.text ?? ''),
          category: String(comment?.category ?? 'uncategorized'),
          severity: String(comment?.severity ?? 'unspecified'),
        })),
      );
    }
  }
  return { files, byPullRequest };
}

let matrix;
let corpus;
try {
  matrix = JSON.parse(readFileSync(options.matrix, 'utf8'));
  corpus = readGoldens(resolve(options.goldens));
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(2);
}

const gap = generationGapOf(matrix, corpus.byPullRequest, {
  ours: options.tool,
  competitor: options.competitor,
});

if (options.comparison !== null) {
  if (!existsSync(options.comparison)) {
    process.stderr.write(
      `${options.comparison} does not exist, so the scored counts cannot be held to a published table\n`,
    );
    process.exit(2);
  }
  const comparison = JSON.parse(readFileSync(options.comparison, 'utf8'));
  for (const [side, tool] of [
    ['ours', options.tool],
    ['competitor', options.competitor],
  ]) {
    const published = comparison?.rows?.find((row) => row.tool === tool) ?? null;
    if (published === null) {
      process.stderr.write(`${options.comparison} carries no published row for ${String(tool)}\n`);
      process.exit(1);
    }
    if (published.tp !== gap.coverage[side].emittedScored) {
      process.stderr.write(
        `${options.comparison} says ${String(published.tp)} tp for ${String(tool)} and the matrix scores ` +
          `${String(gap.coverage[side].emittedScored)} on its emitted subset, so the two files describe different ` +
          'emissions\n',
      );
      process.exit(1);
    }
  }
}

const record = {
  version: GENERATION_GAP_VERSION,
  measuredAt: matrix.measuredAt ?? new Date().toISOString().slice(0, 10),
  matrix: {
    path: options.matrix,
    version: matrix.version,
    prs: gap.corpus.pullRequests,
    goldens: gap.corpus.goldens,
  },
  goldens: { path: options.goldens, files: corpus.files.length },
  tools: { ours: options.tool, competitor: options.competitor },
  judge: matrix.judge ?? null,
  comparison: options.comparison,
  ...gap,
};

const pad = (value, width) => String(value).padStart(width);
const ours = gap.coverage.ours;
const rival = gap.coverage.competitor;
const partition = gap.coverage.partition;
process.stdout.write(
  `${options.matrix}: ${String(gap.corpus.pullRequests)} pull requests · ${String(gap.corpus.goldens)} goldens · ` +
    `ours pool ${String(ours.poolReachable)} (${String(ours.poolRows)} candidates) · emitted ${String(ours.emittedReachable)} · ` +
    `scored ${String(ours.emittedScored)} · capped-only ${String(ours.cappedOnly)} · ` +
    `competitor pool ${String(rival.poolReachable)} (${String(rival.poolRows)} candidates) · emitted ${String(rival.emittedReachable)} · ` +
    `scored ${String(rival.emittedScored)}\n`,
);
process.stdout.write(
  `partition: both ${String(partition.both)} · ours-only ${String(partition.oursOnly)} · ` +
    `competitor-only ${String(partition.competitorOnly)} · neither ${String(partition.neither)}\n\n`,
);
process.stdout.write('lane            pool  emitted  poolScored  emittedScored  exclusive\n');
for (const lane of gap.lanes) {
  process.stdout.write(
    `${lane.lane.padEnd(14)}${pad(lane.poolRows, 6)}${pad(lane.emittedRows, 9)}${pad(lane.poolScored, 12)}` +
      `${pad(lane.emittedScored, 15)}${pad(lane.exclusivePool, 11)}\n`,
  );
}
const listCategories = (items) => {
  const counts = new Map();
  for (const item of items) counts.set(item.category, (counts.get(item.category) ?? 0) + 1);
  return [...counts.entries()]
    .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
    .map(([category, count]) => `${category} ${String(count)}`)
    .join(' · ');
};
process.stdout.write(
  `\ncompetitor-only by category: ${listCategories(gap.misses.competitorOnly)}\n`,
);
process.stdout.write(`neither by category: ${listCategories(gap.misses.neither)}\n`);

if (options.check && options.json !== null && existsSync(resolve(options.json))) {
  const committed = JSON.parse(readFileSync(resolve(options.json), 'utf8'));
  if (JSON.stringify(committed) !== JSON.stringify(record)) {
    process.stderr.write(
      `${options.json} does not match the generation gap derived from ${options.matrix}; re-run with --json to regenerate it\n`,
    );
    process.exit(1);
  }
}
if (options.json !== null) {
  mkdirSync(dirname(resolve(options.json)), { recursive: true });
  writeFileSync(resolve(options.json), `${JSON.stringify(record, null, 2)}\n`);
  process.stdout.write(`wrote ${options.json}\n`);
}
