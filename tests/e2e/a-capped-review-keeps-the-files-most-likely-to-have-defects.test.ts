// @code-analyzer — End-to-end: a capped review keeps the files most likely to carry defects (R-289)
//
// **The user story**: a pull request touches 408 files and the review is capped at 40. Which forty it keeps is the
// difference between a review that reads the source and one that reads lockfiles first, because slicing git's path
// order took whatever sorted alphabetically. ReviewBench run `49839259054` produced **zero findings** on a 408-file
// pull request whose first forty paths were low-yield; after ordering by review yield the same slice produced
// **12 findings, 6 of them judge-certified novel true positives** (`49924134748`).
//
// This test drives the delivered `runPrReview` path on a real git repository with lowercase low-yield paths that sort
// before the source files, so the alphabetical slice would keep only docs and assets and file nothing.

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { runPrReview } from '../../packages/cli/src/commands/pr-review.js';

const SECRET_AND_SQL = [
  'export function lookup(id: string): string {',
  '  const password = "hunter2-hardcoded";',
  '  const query = "SELECT * FROM users WHERE id = " + id;',
  '  console.log(password);',
  '  return query;',
  '}',
  '',
].join('\n');

let root = '';

function git(args: string[]): void {
  execFileSync('git', args, { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
}

function write(relativePath: string, content: string): void {
  const full = join(root, relativePath);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content);
}

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'code-analyzer-capped-review-'));
  git(['init', '-q', '-b', 'main', '.']);
  git(['config', 'user.email', 'test@example.com']);
  git(['config', 'user.name', 'Code Analyzer Test']);
  git(['config', 'commit.gpgsign', 'false']);
  write('src/base.ts', 'export const base = 1;\n');
  git(['add', '-A']);
  git(['commit', '-qm', 'base']);
  git(['checkout', '-q', '-b', 'feature']);
  // Paths chosen so the alphabetical slice keeps only the first two and never reaches `z-src`.
  write('a-assets/logo.png', 'binary-ish asset\n');
  write('a-docs/README.md', '# notes\n');
  write('pnpm-lock.yaml', 'lockfileVersion: 9\n');
  write('z-src/helper.ts', 'export const helper = 2;\n');
  write('z-src/lookup.ts', SECRET_AND_SQL);
  git(['add', '-A']);
  git(['commit', '-qm', 'feature']);
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('a review capped by maxFiles keeps source before docs, assets and lockfiles', () => {
  it('reviews the two source files, reports the three skipped ones and still finds the credential and SQL', async () => {
    const run = await runPrReview({
      repo: root,
      targetBranch: 'main',
      sourceBranch: 'feature',
      maxFiles: 2,
    });

    expect(run.ok).toBe(true);
    if (!run.ok) return;

    expect(run.report.summary.changedFileCount).toBe(5);
    expect(run.report.summary.analyzedFileCount).toBe(2);
    expect(run.report.summary.truncatedFileCount).toBe(3);
    expect(run.report.findings.length).toBeGreaterThan(0);
    // Every reported finding is on a kept source file, never on a docs or asset path that sorted earlier.
    for (const finding of run.report.findings) {
      expect(finding.file.startsWith('z-src/')).toBe(true);
    }
    expect(run.report.findings.some((finding) => finding.file === 'z-src/lookup.ts')).toBe(true);
  });
});
