// @code-analyzer/infra — Incremental Index Coordinator
//
// **The missing wire in capability row #30.** The repository already ships three incremental engines:
// this package's content-hash `IncrementalIndexer`, intelligence's git-diff `IncrementalReindexer`, and
// the analyzer's fingerprint `ParseCache`. None of them was ever called by the indexing lifecycle —
// `analyze_repository` ran the whole pipeline on every push, so "incremental re-index" was a narrowing
// every competitor shipped and this product did not. This coordinator is the pure decision layer that
// makes those engines reachable: it turns a persistent content cache and a fresh scan into one of three
// decisions a caller can act on.
//
// **It decides; it does not run the pipeline.** Running the pipeline is the caller's job (the MCP tool,
// the CLI, the server resolver), and injecting it as a decision rather than calling it here keeps this
// module free of a pipeline dependency — infra cannot depend on analyzer without an import cycle. The
// seam is what makes the whole decision testable without a graph store, a model, or a checkout.
//
// **Three decisions, four causes.** `full` is a first index (no prior state) or a forced rebuild;
// `skip` is the idempotent no-op that is the real incremental win; `reindex` means only some files are
// new to the cache. A destroyed file is `reindex` too, with its path in `removed` so the caller can
// prune its nodes. Conflating any two of these — skipping a project the store does not have, or naming
// every file as changed when only one moved — is the defect this module's cases are written to refuse.
//
// **Removal detection reads the cache, not the store.** The cache is the record of what the last
// successful index saw; a path in the cache but not in the current scan was deleted. Constructing a
// minimal `KnowledgeGraph` whose `fileIndex` is the cache's paths lets the existing, fully tested
// `IncrementalIndexer` do the classification instead of a second hand-rolled comparison.

import { ContentCache } from './content-cache.js';
import { IncrementalIndexer } from './incremental-indexer.js';

import type { DiscoveredFile, KnowledgeGraph } from '@code-analyzer/shared';

/** The action a caller must take after a scan. */
export type IndexDecision = 'full' | 'skip' | 'reindex';

/** What the coordinator was asked to decide. */
export interface IndexPlanInput {
  /** The files the current scan found. */
  readonly files: readonly DiscoveredFile[];
  /** Whether this project's graph is already in the store. **A warm cache with no store is not indexed.** */
  readonly projectIndexed: boolean;
  /** Force a full rebuild even when nothing changed — the MCP `force` flag. */
  readonly force?: boolean;
  /** Optional git-diff prefilter: paths the working tree touched since the last commit. */
  readonly gitDiffFiles?: readonly string[];
}

/** The decision and everything the caller needs to act on it. */
export interface IndexPlan {
  readonly decision: IndexDecision;
  /** Files the cache has not seen (new or modified) — the only ones a reindex must parse. */
  readonly changed: readonly DiscoveredFile[];
  /** Files whose content hash matches the cache — safe to leave in the graph. */
  readonly unchanged: readonly DiscoveredFile[];
  /** Paths the cache holds that the current scan no longer found — prune their nodes. */
  readonly removed: readonly string[];
  /** One sentence naming the cause; reported in the artifact so a decision is never a guess. */
  readonly reason: string;
  /** Files in the current scan, for the artifact's accounting. */
  readonly totalFiles: number;
  /** The cache's hit rate over this decision, in [0, 1]. */
  readonly cacheHitRate: number;
}

/** Build the smallest graph the incremental indexer needs for removal detection. */
function graphOfPaths(paths: readonly string[]): KnowledgeGraph {
  const fileIndex = new Map<string, number>();
  paths.forEach((path, index) => fileIndex.set(path, index + 1));
  return {
    projectId: 'incremental-coordinator',
    nodes: new Map(),
    edges: new Map(),
    qnameIndex: new Map(),
    fileIndex,
  };
}

export class IncrementalIndexCoordinator {
  constructor(private readonly cache: ContentCache) {}

  /** The cache this coordinator reads and advances — exposed so a caller can persist it. */
  getCache(): ContentCache {
    return this.cache;
  }

  /**
   * Decide what a scan requires, without changing the cache.
   *
   * Guard order is the order of the costs: a forced or first index cannot be skipped; only then is the
   * content compared; only then is a no-op licensed. Every branch names its cause.
   */
  plan(input: IndexPlanInput): IndexPlan {
    const files = [...input.files];
    const totalFiles = files.length;
    const baseline = (reason: string, decision: IndexDecision = 'full'): IndexPlan => ({
      decision,
      changed: files,
      unchanged: [],
      removed: [],
      reason,
      totalFiles,
      cacheHitRate: 0,
    });

    // The two unconditional rebuilds. A force ignores the cache entirely; a project the store does not
    // hold cannot be skipped, because a skip would answer queries from an empty graph.
    if (input.force === true) return baseline('forced rebuild requested by the caller');
    if (!input.projectIndexed)
      return baseline('first index: this project has no graph in the store yet');
    if (this.cache.size === 0) return baseline('no cached file hashes for this project');

    const indexer = new IncrementalIndexer(this.cache, graphOfPaths(this.cache.paths()));
    const detected = indexer.detectChangesWithStats(files, {
      ...(input.gitDiffFiles !== undefined ? { gitDiffFiles: [...input.gitDiffFiles] } : {}),
    });
    const { changed, unchanged, removed } = detected.result;

    if (changed.length === 0 && removed.length === 0) {
      return {
        decision: 'skip',
        changed: [],
        unchanged,
        removed: [],
        reason: 'no content changes since the last index',
        totalFiles,
        cacheHitRate: detected.stats.cacheHitRate,
      };
    }

    const parts: string[] = [];
    if (changed.length > 0) parts.push(`${String(changed.length)} changed`);
    if (removed.length > 0) parts.push(`${String(removed.length)} removed`);
    return {
      decision: 'reindex',
      changed,
      unchanged,
      removed,
      reason: `${parts.join(', ')} since the last index`,
      totalFiles,
      cacheHitRate: detected.stats.cacheHitRate,
    };
  }

  /**
   * Advance the cache to a tree that was just indexed successfully.
   *
   * **Called only after the store accepted the graph.** Advancing first would make a failed index look
   * up to date on the next scan — the cache would claim files the graph never received. Files absent
   * from `files` are pruned, so a deletion cannot linger as a false "unchanged".
   */
  commit(files: readonly DiscoveredFile[]): void {
    const current = new Set(files.map((file) => file.filePath));
    const pruned = this.cache.paths().filter((path) => !current.has(path));
    if (pruned.length > 0) {
      for (const path of pruned) this.cache.invalidate(path);
    }
    for (const file of files) this.cache.set(file.filePath, file.content);
  }
}
