// @code-analyzer/infra — Incremental Index Coordinator Tests
//
// The coordinator turns a persistent content cache and a fresh scan into one of three decisions:
// a `full` first index, a zero-work `skip` when nothing changed, or a `reindex` that names only the
// files new to the cache. It is deliberately pure — the caller decides *how* to run the pipeline;
// the coordinator decides *whether* it must run at all and which files are new to it. That seam is
// what makes the decision testable without a graph store, a model, or a checkout.
//
// Four outcomes must not be confused: a first index (no prior state), a forced rebuild (caller asked),
// an idempotent no-op (nothing changed — the real incremental win), and a change (only some files moved).
// A fifth — a file that disappeared — must be named so the caller can prune its nodes.

import { describe, it, expect, beforeEach } from 'vitest';

import { ContentCache, computeSha256 } from '../cache/content-cache.js';
import { IncrementalIndexCoordinator } from '../cache/incremental-index-coordinator.js';

import type { DiscoveredFile } from '@code-analyzer/shared';

/** A discovered file with a real content hash, so the cache comparison is the one production performs. */
function discovered(filePath: string, content: string): DiscoveredFile {
  return {
    filePath,
    language: 'typescript',
    content,
    hash: computeSha256(content),
    size: content.length,
  };
}

describe('IncrementalIndexCoordinator', () => {
  let cache: ContentCache;
  let coordinator: IncrementalIndexCoordinator;

  beforeEach(() => {
    cache = new ContentCache(10_000);
    coordinator = new IncrementalIndexCoordinator(cache);
  });

  it('exposes the cache it reads, so a caller can persist it', () => {
    expect(coordinator.getCache()).toBe(cache);
  });

  // -------------------------------------------------------------------------
  // full: no prior state, or the caller demanded a rebuild
  // -------------------------------------------------------------------------

  it('plans a full index when the project has never been indexed', () => {
    const plan = coordinator.plan({
      files: [discovered('a.ts', 'const a = 1;'), discovered('b.ts', 'const b = 2;')],
      projectIndexed: false,
    });

    expect(plan.decision).toBe('full');
    expect(plan.changed).toHaveLength(2);
    expect(plan.unchanged).toHaveLength(0);
    expect(plan.removed).toHaveLength(0);
    expect(plan.reason).toMatch(/first/i);
  });

  it('plans a full index when the cache is empty even if the store claims a project', () => {
    const plan = coordinator.plan({
      files: [discovered('a.ts', 'const a = 1;')],
      projectIndexed: true,
    });

    // A store with a project but no cache cannot say which files are unchanged — a skip here would
    // leave a graph the cache cannot defend. The only safe answer is to rebuild.
    expect(plan.decision).toBe('full');
    expect(plan.reason).toMatch(/cache/i);
  });

  it('honours force even when the content is identical', () => {
    coordinator.commit([discovered('a.ts', 'const a = 1;')]);

    const forced = coordinator.plan({
      files: [discovered('a.ts', 'const a = 1;')],
      projectIndexed: true,
      force: true,
    });

    expect(forced.decision).toBe('full');
    expect(forced.changed).toHaveLength(1);
    expect(forced.reason).toMatch(/force/i);
  });

  // -------------------------------------------------------------------------
  // skip: the idempotent no-op that is the incremental win
  // -------------------------------------------------------------------------

  it('plans to skip when a committed tree is scanned again unchanged', () => {
    const files = [discovered('a.ts', 'const a = 1;'), discovered('b.ts', 'const b = 2;')];
    coordinator.commit(files);

    const plan = coordinator.plan({ files, projectIndexed: true });

    expect(plan.decision).toBe('skip');
    expect(plan.changed).toHaveLength(0);
    expect(plan.removed).toHaveLength(0);
    expect(plan.unchanged).toHaveLength(2);
    expect(plan.reason).toMatch(/no content changes/i);
  });

  it('does not skip a tree the store has never indexed, even when the cache is warm', () => {
    const files = [discovered('a.ts', 'const a = 1;')];
    coordinator.commit(files);

    // The cache can be warm from a different store; without a project in *this* store a skip would
    // answer queries from an empty graph. projectIndexed is the guard against that.
    const plan = coordinator.plan({ files, projectIndexed: false });

    expect(plan.decision).toBe('full');
  });

  // -------------------------------------------------------------------------
  // reindex: only the files the cache has not seen
  // -------------------------------------------------------------------------

  it('names only the modified file when one file changes', () => {
    coordinator.commit([discovered('a.ts', 'const a = 1;'), discovered('b.ts', 'const b = 2;')]);

    const plan = coordinator.plan({
      files: [discovered('a.ts', 'const a = 1;'), discovered('b.ts', 'const b = 99;')],
      projectIndexed: true,
    });

    expect(plan.decision).toBe('reindex');
    expect(plan.changed.map((f) => f.filePath)).toEqual(['b.ts']);
    expect(plan.unchanged.map((f) => f.filePath)).toEqual(['a.ts']);
    expect(plan.removed).toHaveLength(0);
  });

  it('names a new file as changed', () => {
    coordinator.commit([discovered('a.ts', 'const a = 1;')]);

    const plan = coordinator.plan({
      files: [discovered('a.ts', 'const a = 1;'), discovered('new.ts', 'export const n = 1;')],
      projectIndexed: true,
    });

    expect(plan.decision).toBe('reindex');
    expect(plan.changed.map((f) => f.filePath)).toEqual(['new.ts']);
    expect(plan.unchanged).toHaveLength(1);
  });

  it('names a vanished file as removed so the caller can prune its nodes', () => {
    coordinator.commit([
      discovered('a.ts', 'const a = 1;'),
      discovered('gone.ts', 'export const g = 1;'),
    ]);

    const plan = coordinator.plan({
      files: [discovered('a.ts', 'const a = 1;')],
      projectIndexed: true,
    });

    expect(plan.decision).toBe('reindex');
    expect(plan.changed).toHaveLength(0);
    expect(plan.removed).toEqual(['gone.ts']);
  });

  it('classifies a mixed change: modified, added, unchanged and removed together', () => {
    coordinator.commit([
      discovered('same.ts', 'same'),
      discovered('modified.ts', 'old'),
      discovered('gone.ts', 'gone'),
    ]);

    const plan = coordinator.plan({
      files: [
        discovered('same.ts', 'same'),
        discovered('modified.ts', 'new'),
        discovered('added.ts', 'added'),
      ],
      projectIndexed: true,
    });

    expect(plan.decision).toBe('reindex');
    expect(plan.changed.map((f) => f.filePath).sort()).toEqual(['added.ts', 'modified.ts']);
    expect(plan.unchanged.map((f) => f.filePath)).toEqual(['same.ts']);
    expect(plan.removed).toEqual(['gone.ts']);
    expect(plan.reason).toMatch(/2 changed/);
    expect(plan.reason).toMatch(/1 removed/);
  });

  it('treats an empty current scan of a previously full cache as all removed', () => {
    coordinator.commit([discovered('a.ts', 'a'), discovered('b.ts', 'b')]);

    const plan = coordinator.plan({ files: [], projectIndexed: true });

    expect(plan.decision).toBe('reindex');
    expect([...plan.removed].sort()).toEqual(['a.ts', 'b.ts']);
    expect(plan.changed).toHaveLength(0);
  });

  // -------------------------------------------------------------------------
  // git diff prefilter and stats
  // -------------------------------------------------------------------------

  it('uses a git-diff prefilter when the caller supplies changed paths', () => {
    coordinator.commit([discovered('a.ts', 'const a = 1;'), discovered('b.ts', 'const b = 2;')]);

    // Content is identical to the cache, but git says only b.ts touched the working tree. The
    // prefilter ignores a.ts without even hashing it; b.ts is still verified against the cache.
    const plan = coordinator.plan({
      files: [discovered('a.ts', 'const a = 1;'), discovered('b.ts', 'const b = 2;')],
      projectIndexed: true,
      gitDiffFiles: ['b.ts'],
    });

    expect(plan.decision).toBe('skip');
    expect(plan.unchanged).toHaveLength(2);
  });

  it('reports totalFiles and a defined cache hit rate', () => {
    coordinator.commit([discovered('a.ts', 'a')]);
    const plan = coordinator.plan({
      files: [discovered('a.ts', 'a'), discovered('b.ts', 'b')],
      projectIndexed: true,
    });

    expect(plan.totalFiles).toBe(2);
    expect(plan.cacheHitRate).toBeGreaterThanOrEqual(0);
    expect(plan.cacheHitRate).toBeLessThanOrEqual(1);
  });

  // -------------------------------------------------------------------------
  // commit: the cache follows a successful index
  // -------------------------------------------------------------------------

  it('commit advances the cache so the next identical plan skips', () => {
    const files = [discovered('a.ts', 'const a = 1;')];
    coordinator.commit(files);
    expect(coordinator.plan({ files, projectIndexed: true }).decision).toBe('skip');

    const changed = [discovered('a.ts', 'const a = 2;')];
    coordinator.commit(changed);

    // The new content is now the baseline; scanning it again is a no-op, while the old content is
    // no longer a match.
    expect(coordinator.plan({ files: changed, projectIndexed: true }).decision).toBe('skip');
    expect(coordinator.plan({ files, projectIndexed: true }).decision).toBe('reindex');
  });

  it('commit prunes cache entries for files no longer in the tree', () => {
    coordinator.commit([discovered('a.ts', 'a'), discovered('b.ts', 'b')]);
    coordinator.commit([discovered('a.ts', 'a')]);

    const plan = coordinator.plan({
      files: [discovered('a.ts', 'a'), discovered('b.ts', 'b')],
      projectIndexed: true,
    });

    // b.ts was pruned, so its reappearance is a new file, not an unchanged one.
    expect(plan.changed.map((f) => f.filePath)).toEqual(['b.ts']);
  });

  it('exposes the paths() snapshot that backs removal detection', () => {
    coordinator.commit([discovered('a.ts', 'a'), discovered('b.ts', 'b')]);
    expect(cache.paths().sort()).toEqual(['a.ts', 'b.ts']);
  });
});
