// ReviewBench corpus anatomy, computed from the pinned public snapshot.
//
// ReviewBench (review-bench/ReviewBench, MIT) publishes 25 test PRs and 219 full PRs with golden files. This script
// stages the SHA-256-pinned snapshot, validates every task and golden against the contract parsers, and writes a
// deterministic anatomy record that CI recomputes byte for byte. No model call and no network beyond the pinned
// tarball download.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  parseReviewBenchGolden,
  parseReviewBenchTasksJson,
  reviewBenchPrKey,
  summarizeReviewBenchGoldens,
  summarizeReviewBenchTasks,
} from '../packages/intelligence/src/review/reviewbench.js';
import type { ReviewBenchGoldenFile } from '../packages/intelligence/src/review/reviewbench.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const REPO = 'review-bench/ReviewBench';
const COMMIT = 'e8321ec0d744cc948464129c46fb746b82225106';
const TARBALL_SHA256 = '4178231770e8e7f48bdfae92a8b47960d8fd67c5f4d07165865e57793c87cdb8';
const LICENSE = 'MIT';
const CACHE = join(ROOT, '.cache', `reviewbench-${COMMIT.slice(0, 8)}`);
const TARBALL = join(CACHE, 'source.tar.gz');
const SOURCE = join(CACHE, 'src');
const RECORD = join(ROOT, 'benchmarks', 'reviewbench-corpus.json');
const API_URL = `https://api.github.com/repos/${REPO}/tarball/${COMMIT}`;

function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

async function download(): Promise<void> {
  if (existsSync(TARBALL) && sha256(readFileSync(TARBALL)) === TARBALL_SHA256) return;
  mkdirSync(CACHE, { recursive: true });
  const token = process.env.GITHUB_TOKEN ?? process.env.GH_TOKEN;
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'code-analyzer-reviewbench-anatomy',
  };
  if (token !== undefined && token.length > 0) headers.Authorization = `Bearer ${token}`;
  let lastError: unknown = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const response = await fetch(API_URL, { headers, redirect: 'follow' });
      if (!response.ok) throw new Error(`HTTP ${String(response.status)} from ${API_URL}`);
      const bytes = Buffer.from(await response.arrayBuffer());
      const actual = sha256(bytes);
      if (actual !== TARBALL_SHA256) {
        throw new Error(
          `ReviewBench snapshot hash mismatch: expected ${TARBALL_SHA256}, received ${actual}`,
        );
      }
      writeFileSync(TARBALL, bytes);
      return;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

function stage(): void {
  if (existsSync(join(SOURCE, 'corpus', 'test', 'test.json'))) return;
  mkdirSync(SOURCE, { recursive: true });
  execFileSync('tar', ['-xzf', TARBALL, '--strip-components=1', '-C', SOURCE], { stdio: 'ignore' });
}

function loadGoldens(): ReviewBenchGoldenFile[] {
  const directory = join(SOURCE, 'golden');
  const files = readdirSync(directory)
    .filter((name) => name.endsWith('.json'))
    .sort();
  const goldens: ReviewBenchGoldenFile[] = [];
  const keys = new Set<string>();
  for (const name of files) {
    const golden = parseReviewBenchGolden(
      JSON.parse(readFileSync(join(directory, name), 'utf-8')) as unknown,
    );
    if (keys.has(golden.pr_key))
      throw new Error(`duplicate ReviewBench golden key ${golden.pr_key}`);
    keys.add(golden.pr_key);
    if (`${golden.pr_key}.json` !== name)
      throw new Error(`golden file ${name} does not match its key ${golden.pr_key}`);
    goldens.push(golden);
  }
  return goldens;
}

async function main(): Promise<void> {
  await download();
  stage();
  const testTasks = parseReviewBenchTasksJson(
    readFileSync(join(SOURCE, 'corpus', 'test', 'test.json'), 'utf-8'),
  );
  const manifest = parseReviewBenchTasksJson(
    readFileSync(join(SOURCE, 'corpus', 'manifest.json'), 'utf-8'),
  );
  const goldens = loadGoldens();

  const manifestByKey = new Map(manifest.map((task) => [reviewBenchPrKey(task), task]));
  const testByKey = new Map(testTasks.map((task) => [reviewBenchPrKey(task), task]));
  const goldensByKey = new Map(goldens.map((golden) => [golden.pr_key, golden]));

  for (const task of testTasks) {
    const key = reviewBenchPrKey(task);
    if (!manifestByKey.has(key)) throw new Error(`test task ${key} is not in the manifest`);
  }
  for (const golden of goldens) {
    const task = manifestByKey.get(golden.pr_key);
    if (task === undefined) throw new Error(`golden ${golden.pr_key} has no manifest task`);
    if (
      golden.pr.repo !== task.repo ||
      golden.pr.pr_number !== task.pr_number ||
      golden.pr.base !== task.base ||
      golden.pr.head !== task.head
    )
      throw new Error(`golden ${golden.pr_key} identity does not match the manifest`);
  }
  for (const key of testByKey.keys()) {
    if (!goldensByKey.has(key)) throw new Error(`test task ${key} has no golden file`);
  }

  const testGoldens = goldens.filter((golden) => testByKey.has(golden.pr_key));
  const record = {
    version: '1.0',
    corpus: {
      repo: REPO,
      url: `https://github.com/${REPO}`,
      commit: COMMIT,
      tarballSha256: TARBALL_SHA256,
      license: LICENSE,
    },
    testSet: {
      tasks: summarizeReviewBenchTasks(testTasks),
      golden: summarizeReviewBenchGoldens(testGoldens),
    },
    fullSet: {
      tasks: summarizeReviewBenchTasks(manifest),
      golden: summarizeReviewBenchGoldens(goldens),
    },
    integrity: {
      manifestTasks: manifest.length,
      testTasks: testTasks.length,
      goldenFiles: goldens.length,
      testGoldenFiles: testGoldens.length,
      mismatches: 0,
    },
  };
  const text = `${JSON.stringify(record, null, 2)}\n`;
  const fullGolden = record.fullSet.golden;
  const testGolden = record.testSet.golden;
  console.log(
    `ReviewBench corpus: ${String(testTasks.length)} test PRs / ${String(manifest.length)} full PRs, ` +
      `${String(goldens.length)} golden files, ${String(fullGolden.findings)} findings ` +
      `(test set ${String(testGolden.findings)}), tp=${String(fullGolden.byVerdict.tp ?? 0)} fp=${String(fullGolden.byVerdict.fp ?? 0)}`,
  );
  if (process.argv.includes('--write')) {
    rmSync(RECORD, { force: true });
    writeFileSync(RECORD, text);
    console.log(`wrote ${RECORD}`);
    return;
  }
  if (!existsSync(RECORD) || readFileSync(RECORD, 'utf-8') !== text) {
    throw new Error(
      `${RECORD} is stale; run pnpm reviewbench:anatomy:write and commit the regenerated record`,
    );
  }
  console.log(`record ${RECORD} matches the pinned snapshot`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
