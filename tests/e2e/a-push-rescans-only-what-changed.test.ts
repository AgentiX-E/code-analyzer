// **The story this file tests is the one capability row #30 records as a narrowing.**
//
// A developer indexes a checkout, pushes a change to one file, and asks the indexer to catch up. Every
// competitor re-scans only the files that moved; this product re-ran the whole pipeline each time,
// because the incremental engines existed but nothing in the indexing lifecycle called them. The
// register called it "the only row that makes the product unusable rather than merely narrower".
//
// This file drives that lifecycle from a real git checkout on disk — no fabricated file lists. It
// writes two TypeScript files, commits them, and asks the coordinator for a plan at each step:
//   (1) the first plan is `full` (no prior state),
//   (2) after a successful commit the second plan is `skip` (nothing moved — the idempotent win),
//   (3) after a real `git commit` of one file the plan is `reindex` naming only that file,
//   (4) after a real `git rm` the plan names the removed path so its nodes can be pruned,
//   (5) a `force` plan is `full` even with no changes — the escape hatch the MCP `force` flag offers.
//
// The cache is persisted to disk and reloaded between plans, which is what makes this a cross-push
// story rather than an in-memory unit test: the state that decides "unchanged" survives a restart.

import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ContentCache } from '@code-analyzer/infra';
import { IncrementalIndexCoordinator } from '@code-analyzer/infra';
import { createFileDiscoverer } from '@code-analyzer/infra';

import type { DiscoveredFile } from '@code-analyzer/shared';

/** Run a git command in the checkout, with argv (never a shell string). */
function git(root: string, ...args: string[]): string {
  return execFileSync('git', args, {
    cwd: root,
    encoding: 'utf-8',
    stdio: ['pipe', 'pipe', 'pipe'],
  });
}

function commit(root: string, message: string): void {
  git(root, 'add', '-A');
  git(root, 'commit', '-m', message);
}

/** Scan the checkout the way the product does, through its real file discoverer. */
async function scan(root: string): Promise<DiscoveredFile[]> {
  const discoverer = createFileDiscoverer();
  const discovered = await discoverer.discover(root);
  return discovered;
}

describe('a push re-scans only the files that changed', () => {
  let root: string;
  let cacheRoot: string;
  let cachePath: string;

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'incremental-e2e-'));
    // **The cache lives outside the checkout.** A store inside the indexed tree would itself be
    // discovered as a file, and its own content changing on every save would make the tree never
    // settle — the indexer would chase its own bookkeeping. Production keeps the cache beside the
    // store, not inside the repository.
    cacheRoot = mkdtempSync(join(tmpdir(), 'incremental-e2e-cache-'));
    cachePath = join(cacheRoot, '.incremental-cache.json');
    git(root, 'init');
    git(root, 'config', 'user.email', 'e2e@example.com');
    git(root, 'config', 'user.name', 'E2E');
    mkdirSync(join(root, 'src'), { recursive: true });
    writeFileSync(
      join(root, 'src', 'limits.ts'),
      'export function clamp(v: number): number { return Math.min(v, 10); }\n',
    );
    writeFileSync(
      join(root, 'src', 'apply.ts'),
      "import { clamp } from './limits';\nexport function apply(v: number) { return clamp(v); }\n",
    );
    commit(root, 'initial');
  });

  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
    rmSync(cacheRoot, { recursive: true, force: true });
  });

  /** A fresh coordinator over the on-disk cache — the state a new process would see. */
  function coordinator(): IncrementalIndexCoordinator {
    const cache = new ContentCache(10_000, cachePath);
    cache.loadSync();
    return new IncrementalIndexCoordinator(cache);
  }

  it('plans a full index on a checkout that was never indexed', async () => {
    const plan = coordinator().plan({ files: await scan(root), projectIndexed: false });
    expect(plan.decision).toBe('full');
    expect(plan.changed).toHaveLength(2);
  });

  it('plans to skip a second scan of an unchanged checkout', async () => {
    const files = await scan(root);
    const first = coordinator();
    // Simulate a successful first index: the cache follows the graph that was stored.
    first.commit(files);
    first.getCache().saveSync();

    const plan = coordinator().plan({ files: await scan(root), projectIndexed: true });
    expect(plan.decision).toBe('skip');
    expect(plan.changed).toHaveLength(0);
    expect(plan.removed).toHaveLength(0);
  });

  it('after a real push of one file, reindexes only that file', async () => {
    writeFileSync(
      join(root, 'src', 'apply.ts'),
      "import { clamp } from './limits';\nexport function apply(v: number) { return clamp(v) + 1; }\n",
    );
    commit(root, 'push: change apply.ts');

    const plan = coordinator().plan({ files: await scan(root), projectIndexed: true });
    expect(plan.decision).toBe('reindex');
    expect(plan.changed.map((f) => f.filePath).sort()).toEqual(['src/apply.ts']);
    expect(plan.unchanged.map((f) => f.filePath)).toContain('src/limits.ts');
  });

  it('after committing the push, the next scan is a no-op again', async () => {
    const files = await scan(root);
    const applied = coordinator();
    applied.commit(files);
    applied.getCache().saveSync();

    const plan = coordinator().plan({ files: await scan(root), projectIndexed: true });
    expect(plan.decision).toBe('skip');
  });

  it('after a real deletion, names the removed path for pruning', async () => {
    git(root, 'rm', 'src/limits.ts');
    commit(root, 'push: delete limits.ts');

    const plan = coordinator().plan({ files: await scan(root), projectIndexed: true });
    expect(plan.decision).toBe('reindex');
    expect(plan.removed).toEqual(['src/limits.ts']);
    expect(plan.changed).toHaveLength(0);
  });

  it('force rebuilds even when nothing on disk moved', async () => {
    const plan = coordinator().plan({
      files: await scan(root),
      projectIndexed: true,
      force: true,
    });
    expect(plan.decision).toBe('full');
  });
});
