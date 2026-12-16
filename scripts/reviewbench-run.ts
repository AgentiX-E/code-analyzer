// ReviewBench offline-run orchestrator (test set slice)
//
// Stages each selected ReviewBench test-set pull request from the benchmark's own mirrors, runs the product adapter
// against it, and checks the produced findings file against the contract before returning. The official judging CLI
// (review-bench/ReviewBench `npm run judge`) scores the resulting directory; this script produces that directory.
//
// Required env: REVIEWBENCH_DIR (benchmark checkout), REVIEWBENCH_WORK (fresh run directory).
// Optional: REVIEWBENCH_START (default 0), REVIEWBENCH_LIMIT (default 1), REVIEWBENCH_AGENT (default code-analyzer).

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  parseReviewBenchOptionalPositiveInt,
  parseReviewBenchTasksJson,
  reviewBenchPrKey,
  reviewBenchSubmissionErrors,
} from '../packages/intelligence/src/review/reviewbench.js';
import type { ReviewBenchTask } from '../packages/intelligence/src/review/reviewbench.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TSX = join(ROOT, 'node_modules', '.bin', 'tsx');
const ADAPTER = join(ROOT, 'scripts', 'reviewbench-adapter.ts');

function integerEnv(name: string, fallback: number, minimum: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim().length === 0) return fallback;
  if (!/^\d+$/.test(raw.trim()) || Number(raw.trim()) < minimum) {
    throw new Error(
      `${name} must be an integer >= ${String(minimum)}, received ${JSON.stringify(raw)}`,
    );
  }
  return Number(raw.trim());
}

function git(args: string[], cwd?: string): string {
  return execFileSync('git', args, {
    ...(cwd === undefined ? {} : { cwd }),
    encoding: 'utf-8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function mirrorUrl(task: ReviewBenchTask): string {
  return `https://github.com/review-bench/${task.nwo.replace('/', '_')}.git`;
}

function stageRepository(task: ReviewBenchTask, repoDir: string): void {
  if (!existsSync(join(repoDir, '.git'))) {
    mkdirSync(dirname(repoDir), { recursive: true });
    try {
      git(['clone', '--quiet', mirrorUrl(task), repoDir]);
    } catch {
      git(['clone', '--quiet', task.repo, repoDir]);
    }
  }
  // Fail before reviewing if the base commit is absent: a three-dot diff needs it.
  git(['-C', repoDir, 'cat-file', '-e', `${task.base}^{commit}`]);
  git(['-C', repoDir, 'checkout', '--quiet', task.head]);
  const actualHead = git(['-C', repoDir, 'rev-parse', 'HEAD']);
  if (actualHead !== task.head) {
    throw new Error(`checkout of ${task.head} ended at ${actualHead}`);
  }
}

function runAdapter(
  task: ReviewBenchTask,
  repoDir: string,
  work: string,
  agent: string,
  timeoutMs: number | undefined,
): number {
  const key = reviewBenchPrKey(task);
  const prDir = join(work, 'pr', key);
  mkdirSync(prDir, { recursive: true });
  const prJson = join(prDir, 'pr.json');
  writeFileSync(
    prJson,
    `${JSON.stringify(
      {
        repo: task.repo,
        pr_number: task.pr_number,
        base: task.base,
        head: task.head,
        nwo: task.nwo,
        title: task.title,
        body: task.body ?? '',
      },
      null,
      2,
    )}\n`,
  );
  const diffPatch = join(prDir, 'diff.patch');
  writeFileSync(
    diffPatch,
    `${git(['-C', repoDir, 'diff', '--no-color', '--unified=3', `${task.base}...${task.head}`])}\n`,
  );
  const out = join(work, 'findings', `${key}.json`);
  try {
    execFileSync(TSX, [ADAPTER], {
      cwd: repoDir,
      stdio: 'inherit',
      ...(timeoutMs === undefined ? {} : { timeout: timeoutMs }),
      env: {
        ...process.env,
        TSX_TSCONFIG_PATH: join(ROOT, 'tsconfig.tests.json'),
        RB_NWO: task.nwo,
        RB_PR_NUMBER: String(task.pr_number),
        RB_BASE: task.base,
        RB_HEAD: task.head,
        RB_AGENT: agent,
        RB_PR_JSON: prJson,
        RB_DIFF: diffPatch,
        RB_OUT: out,
      },
    });
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (timeoutMs !== undefined && code === 'ETIMEDOUT') {
      throw new Error(
        `adapter for ${task.nwo}#${String(task.pr_number)} exceeded REVIEWBENCH_PR_TIMEOUT_MS=${String(timeoutMs)}`,
      );
    }
    throw error;
  }
  if (!existsSync(out)) throw new Error(`adapter exit 0 did not produce ${out}`);
  const submission = JSON.parse(readFileSync(out, 'utf-8')) as unknown;
  const errors = reviewBenchSubmissionErrors(submission, task);
  if (errors.length > 0) {
    throw new Error(`adapter wrote an invalid submission for ${key}: ${errors.join('; ')}`);
  }
  const parsed = submission as { findings: unknown[] };
  console.log(`produced ${key} findings=${String(parsed.findings.length)}`);
  return parsed.findings.length;
}

async function main(): Promise<void> {
  const benchmarkDir = process.env.REVIEWBENCH_DIR;
  const work = process.env.REVIEWBENCH_WORK;
  if (benchmarkDir === undefined || benchmarkDir.trim().length === 0)
    throw new Error('REVIEWBENCH_DIR is required');
  if (work === undefined || work.trim().length === 0)
    throw new Error('REVIEWBENCH_WORK is required');
  const start = integerEnv('REVIEWBENCH_START', 0, 0);
  const limit = integerEnv('REVIEWBENCH_LIMIT', 1, 1);
  const agent = process.env.REVIEWBENCH_AGENT ?? 'code-analyzer';
  if (agent.trim().length === 0) throw new Error('REVIEWBENCH_AGENT must not be empty');
  const timeoutMs = parseReviewBenchOptionalPositiveInt(
    'REVIEWBENCH_PR_TIMEOUT_MS',
    process.env.REVIEWBENCH_PR_TIMEOUT_MS,
  );

  const tasks = parseReviewBenchTasksJson(
    readFileSync(join(benchmarkDir, 'corpus', 'test', 'test.json'), 'utf-8'),
  );
  if (start >= tasks.length) {
    throw new Error(
      `REVIEWBENCH_START ${String(start)} is outside the ${String(tasks.length)}-task test set`,
    );
  }
  const selected = tasks.slice(start, start + limit);
  mkdirSync(join(work, 'repos'), { recursive: true });
  mkdirSync(join(work, 'findings'), { recursive: true });
  let produced = 0;
  for (const task of selected) {
    const repoDir = join(work, 'repos', reviewBenchPrKey(task));
    console.log(`staging ${task.nwo}#${String(task.pr_number)} at ${task.head.slice(0, 8)}`);
    stageRepository(task, repoDir);
    produced += runAdapter(task, repoDir, work, agent, timeoutMs);
  }
  console.log(
    `reviewbench run: ${String(selected.length)} PR(s), ${String(produced)} finding(s) in ${join(work, 'findings')}`,
  );
}

main().catch((error: unknown) => {
  console.error(
    `reviewbench run failed: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exit(1);
});
