// @code-analyzer/mcp — Indexing & Lifecycle Tools

import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { persistGraph, type PersistenceReport } from '@code-analyzer/analyzer';
import {
  ContentCache,
  IncrementalIndexCoordinator,
  InMemoryGraphStore,
  createFileDiscoverer,
  type IndexPlan,
} from '@code-analyzer/infra';
import { analyzeInterproceduralTaint } from '@code-analyzer/intelligence';

import { ToolContextImpl, type ToolContext } from './tool-context.js';

import type { ToolResult } from './registry.js';
import type { ParsedFile, SupportedLanguage } from '@code-analyzer/shared';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function getToolContext(store?: unknown): ToolContext | null {
  if (ToolContextImpl.isToolContext(store)) return store;
  return null;
}

function getStore(storeOrContext: unknown): InMemoryGraphStore | null {
  if (storeOrContext instanceof InMemoryGraphStore) return storeOrContext;
  if (ToolContextImpl.isToolContext(storeOrContext)) return storeOrContext.store;
  return null;
}

/**
 * The report for a call that never ran a pipeline, so it had nothing to store.
 *
 * **`persisted: false` is on every response, and this is why.** The field spent a round as a property of the
 * pipeline path only, which meant two of the three return paths omitted it — and a caller reading
 * `payload.persisted.persisted` from those got `undefined`, which is falsy but reads as "no answer" rather than
 * "nothing was stored". The distinction a caller needs is *did the graph reach the store*, and a response that
 * does not carry the answer is the defect this whole file exists for.
 */
function nothingStored(reason: string): PersistenceReport {
  return { persisted: false, nodes: 0, edges: 0, duplicateNodes: 0, orphanEdges: 0, reason };
}

/**
 * A project id is often a path relative to the working directory, so it can carry separators. The
 * per-project cache is one file per id, and a separator would turn an id into a directory that does
 * not exist. Replacing the unsafe characters makes any id a flat filename without changing the id
 * reported to the caller.
 */
function sanitizeProjectId(projectId: string): string {
  return projectId.replace(/[/\\:*?"<>|]/gu, '_');
}

/**
 * Distinct file paths among a set of nodes, so a status or project report counts files.
 *
 * **Nodes are not files and labels are not files.** A class and the two methods it declares on one path are
 * four nodes and one file; a node with no path is a synthetic symbol and no file at all. Counting either way
 * would make the landing tiles disagree with the tree the user indexed.
 */
function countDistinctFiles(nodes: readonly { filePath: string | null }[]): number {
  const files = new Set<string>();
  for (const node of nodes) {
    if (typeof node.filePath === 'string' && node.filePath.length > 0) files.add(node.filePath);
  }
  return files.size;
}

/**
 * Count the nodes each real language owns in one project, ordered by count descending and language name
 * ascending. A node without a language contributes nothing: the list reports what the graph recorded, never a
 * guess from a file extension.
 */
function countLanguages(
  nodes: readonly { language: string | null }[],
): Array<{ language: string; nodeCount: number }> {
  const counts = new Map<string, number>();
  for (const node of nodes) {
    if (typeof node.language !== 'string') continue;
    const language = node.language.trim();
    if (language === '') continue;
    counts.set(language, (counts.get(language) ?? 0) + 1);
  }
  return (
    [...counts.entries()]
      .map(([language, nodeCount]) => ({ language, nodeCount }))
      // Map keys are unique, so two entries never share a language name — a tie breaks by `<` or else `>`.
      .sort((a, b) => b.nodeCount - a.nodeCount || (a.language < b.language ? -1 : 1))
  );
}

// ---------------------------------------------------------------------------
// analyze_repository
// ---------------------------------------------------------------------------

interface AnalyzeRepositoryParams {
  path: string;
  projectId?: string;
  language?: string;
  force?: boolean;
  /**
   * Run the incremental decision before the pipeline (capability #30).
   *
   * **Off by default**: every published figure was measured with a full index, and a silent skip would
   * answer those questions from a graph whose freshness nobody measured. A caller opts in by passing a
   * `cacheDir` outside the checkout and setting this flag; the decision is reported in the result.
   */
  incremental?: boolean;
  /** Where per-project content hashes are persisted. Must be outside the indexed tree. */
  cacheDir?: string;
}

export const analyzeRepositorySchema = {
  type: 'object',
  properties: {
    path: { type: 'string', description: 'Path to the repository to analyze' },
    projectId: {
      type: 'string',
      description: 'Project identifier (auto-generated if not provided)',
    },
    language: {
      type: 'string',
      description: 'Programming language (auto-detected if not provided)',
    },
    force: { type: 'boolean', description: 'Force re-index even if already indexed' },
    incremental: {
      type: 'boolean',
      description:
        'Decide from a content cache whether the pipeline must run at all (off by default)',
    },
    cacheDir: {
      type: 'string',
      description: 'Directory for per-project content hashes; must be outside the indexed tree',
    },
  },
  required: ['path'],
};

export async function analyzeRepository(
  args: Record<string, unknown>,
  store?: unknown,
): Promise<ToolResult> {
  const params = args as unknown as AnalyzeRepositoryParams;
  const path = params.path;
  const projectId = params.projectId ?? `project_${Date.now()}`;
  const language = params.language;
  const force = Boolean(params.force);
  const incremental = Boolean(params.incremental);
  const cacheDir = params.cacheDir;

  try {
    // Validate path exists
    if (!existsSync(path)) {
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                projectId,
                path,
                status: 'failed',
                error: `Path does not exist: ${path}`,
              },
              null,
              2,
            ),
          },
        ],
        isError: true,
      };
    }

    // Run pipeline analysis if ToolContext is available
    const ctx = getToolContext(store);

    if (ctx) {
      // **Incremental gate (capability #30).** Before paying for the pipeline, ask the content cache
      // whether this checkout changed since the last successful index. An unchanged project with a
      // committed cache is a no-op: the graph in the store is already the answer, and running the
      // pipeline again would be the full re-scan every competitor avoids. The gate sits BEFORE
      // `getPipeline()` so a skip does not even construct the pipeline — the test counts those calls.
      // It is off unless the caller opts in with a cacheDir, so every published figure is unchanged.
      let incrementalReport: IndexPlan | null = null;
      let coordinator: IncrementalIndexCoordinator | null = null;
      let scannedFiles: Awaited<ReturnType<ReturnType<typeof createFileDiscoverer>['discover']>> =
        [];
      if (incremental && cacheDir && !force) {
        const projectIndexed = ctx.store.getAllNodes().some((node) => node.projectId === projectId);
        const cachePath = join(cacheDir, `${sanitizeProjectId(projectId)}.json`);
        const cache = new ContentCache(10_000, cachePath);
        cache.loadSync();
        coordinator = new IncrementalIndexCoordinator(cache);
        scannedFiles = await createFileDiscoverer().discover(path);
        incrementalReport = coordinator.plan({ files: scannedFiles, projectIndexed, force });
        if (incrementalReport.decision === 'skip') {
          return {
            content: [
              {
                type: 'text',
                text: JSON.stringify(
                  {
                    projectId,
                    path,
                    language: language ?? 'auto-detected',
                    status: 'skipped',
                    force,
                    incremental: incrementalReport,
                    nodeCount: ctx.store.getAllNodes().filter((n) => n.projectId === projectId)
                      .length,
                    edgeCount: ctx.store.getAllEdges().filter((e) => e.projectId === projectId)
                      .length,
                    // The pipeline never ran, so no graph was written this call — the store was read.
                    persisted: nothingStored(
                      `incremental decision: ${incrementalReport.reason}; the existing graph was reused`,
                    ),
                    message: `Skipped: ${incrementalReport.reason}`,
                  },
                  null,
                  2,
                ),
              },
            ],
          };
        }
      }

      const pipeline = await ctx.getPipeline();

      const pipelineCtx = {
        projectId,
        rootPath: path,
        phaseData: new Map<string, unknown>(),
        config: {
          projectId,
          rootPath: path,
          language: language as SupportedLanguage | undefined,
          excludePatterns: [],
          includePatterns: [],
          maxFileSize: 10 * 1024 * 1024, // 10 MB
          maxFiles: 10000,
          parseWorkers: 4,
          ignorePaths: [],
        },
        graph: {
          projectId,
          nodes: new Map(),
          edges: new Map(),
          qnameIndex: new Map(),
          fileIndex: new Map(),
        },
      };

      const result = await pipeline.execute(pipelineCtx);
      ctx.currentAnalysis = result;

      // Inter-procedural taint, run here because this is the only place that holds all three of its inputs at once:
      // the parse phase's parsed files and extraction, and the scope-resolution phase's call sites. They live in the
      // context above for exactly this call and then go out of scope, so the findings are kept on the tool context.
      const parseData = pipelineCtx.phaseData.get('parse') as
        { parsedFiles: ParsedFile[]; taintExtraction: Map<string, never> } | undefined;
      const scopeData = pipelineCtx.phaseData.get('scopeResolution') as
        { callSites: Map<string, never> } | undefined;
      if (parseData && scopeData) {
        try {
          const taint = analyzeInterproceduralTaint(
            parseData.parsedFiles,
            scopeData.callSites,
            parseData.taintExtraction,
          );
          ctx.taintFindings = taint.findings;
        } catch (error) {
          // A failing analysis must not fail indexing — the graph is still useful without taint findings.
          //
          // **And it must not be silent either.** This catch produced an empty array on failure, which is
          // indistinguishable from an analysis that ran and found nothing - the shape that hid five defects in this
          // subsystem. The findings are still empty and the indexing still succeeds; what changes is that a failure
          // now says so.
          console.warn('taint analysis failed; continuing without its findings', error);
          ctx.taintFindings = [];
        }
      }

      const nodeCount = result.graph.nodes.size;
      const edgeCount = result.graph.edges.size;
      // **The directory, not only the graph.** `get_code_snippet` needs the path to open a file, and this is the one
      // place that was told it; before this the tool answered "not available in this session" to every caller.
      ctx.setProjectRoot(projectId, resolve(String(path)));
      const persisted = persistGraph(ctx.store, result, projectId, force);
      // **Advance the cache only after the store accepted the graph.** Committing before this point
      // would make a failed persist look up to date on the next scan — the cache would claim files
      // the graph never received, and the following index would skip a project with a stale graph.
      if (coordinator && incrementalReport && scannedFiles.length > 0) {
        coordinator.commit(scannedFiles);
        coordinator.getCache().saveSync();
        incrementalReport = {
          ...incrementalReport,
          decision: incrementalReport.decision === 'full' ? 'full' : 'reindex',
        };
      }
      const phaseStatuses = result.phases.map((p) => ({
        phaseId: p.phaseId,
        status: p.status,
        duration: p.duration,
        error: p.error,
      }));

      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                projectId,
                path,
                // `??` binds looser than `>`, so the coalesce must be parenthesized
                // first — otherwise a provided `language` (a truthy string) is
                // discarded in favor of the literal 'auto-detected'.
                language: language ?? (result.graph.nodes.size > 0 ? 'auto-detected' : 'unknown'),
                status: result.status,
                force,
                nodeCount,
                edgeCount,
                // **What the store actually took**, beside what the pipeline computed. The two numbers were one number
                // until the graph was discarded, and a caller had no way to tell a stored project from a discarded one.
                persisted,
                // The incremental decision, when the caller opted in. A full/reindex ran the pipeline;
                // the skip path returns earlier with its own report.
                ...(incrementalReport ? { incremental: incrementalReport } : {}),
                phaseCount: result.phases.length,
                phases: phaseStatuses,
                errors: result.errors,
                duration: result.duration,
                message: `Analysis ${result.status}: ${nodeCount} nodes, ${edgeCount} edges in ${result.duration}ms`,
              },
              null,
              2,
            ),
          },
        ],
      };
    }

    // Fallback: basic analysis without pipeline (store-only)
    const graphStore = getStore(store);
    if (graphStore && force) {
      const integrity = graphStore.validateIntegrity(projectId);
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                projectId,
                path,
                language: language ?? 'auto-detected',
                // `force` is guaranteed truthy by the enclosing `if (graphStore && force)`
                // guard, so the 'indexed' arm of the old ternary was provably dead.
                status: 're-indexed',
                force,
                nodeCount: integrity.nodeCount,
                edgeCount: integrity.edgeCount,
                // The store was read, not written: no pipeline ran, so there was nothing to persist.
                persisted: nothingStored(
                  'no pipeline context was attached, so the store was inspected rather than written',
                ),
                message: `Store-based analysis: ${integrity.nodeCount} nodes, ${integrity.edgeCount} edges`,
              },
              null,
              2,
            ),
          },
        ],
      };
    }

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(
            {
              projectId,
              path,
              language: language ?? 'auto-detected',
              status: 'indexing',
              force,
              persisted: nothingStored(
                'no pipeline context and no graph store were attached, so nothing was analysed and nothing was stored',
              ),
              message: `Repository analysis started for ${path}. Use get_graph_schema or cypher_query to inspect results after indexing.`,
            },
            null,
            2,
          ),
        },
      ],
    };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(
            {
              projectId,
              path,
              status: 'failed',
              error: `Analysis failed: ${message}`,
            },
            null,
            2,
          ),
        },
      ],
      isError: true,
    };
  }
}

// ---------------------------------------------------------------------------
// list_projects
// ---------------------------------------------------------------------------

export const listProjectsSchema = {
  type: 'object',
  properties: {
    status: { type: 'string', description: 'Filter by status (idle, indexing, ready, error)' },
    limit: { type: 'number', description: 'Maximum number of projects to return' },
    offset: { type: 'number', description: 'Offset for pagination' },
  },
};

export async function listProjects(
  args: Record<string, unknown>,
  store?: unknown,
): Promise<ToolResult> {
  const params = args;
  const limit = (params['limit'] as number) ?? 50;
  const offset = (params['offset'] as number) ?? 0;

  try {
    const graphStore = getStore(store);
    if (!graphStore) {
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                items: [],
                total: 0,
                returned: 0,
                hasMore: false,
                message: 'No graph store available',
              },
              null,
              2,
            ),
          },
        ],
      };
    }

    // Extract unique project IDs from all nodes
    const allNodes = graphStore.getAllNodes();
    const projectIds = new Set<string>();
    for (const node of allNodes) {
      projectIds.add(node.projectId);
    }

    const allEdges = graphStore.getAllEdges();
    const projects = Array.from(projectIds)
      .slice(offset, offset + limit)
      .map((id) => {
        const own = allNodes.filter((n) => n.projectId === id);
        return {
          projectId: id,
          nodeCount: own.length,
          edgeCount: allEdges.filter((e) => e.projectId === id).length,
          fileCount: countDistinctFiles(own),
          languages: countLanguages(own),
          status: 'ready',
        };
      });

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(
            {
              items: projects,
              total: projectIds.size,
              returned: projects.length,
              hasMore: offset + limit < projectIds.size,
            },
            null,
            2,
          ),
        },
      ],
    };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      content: [{ type: 'text', text: `Error listing projects: ${message}` }],
      isError: true,
    };
  }
}

// ---------------------------------------------------------------------------
// delete_project
// ---------------------------------------------------------------------------

interface DeleteProjectParams {
  projectId: string;
  force?: boolean;
}

export const deleteProjectSchema = {
  type: 'object',
  properties: {
    projectId: { type: 'string', description: 'Project ID to delete' },
    force: { type: 'boolean', description: 'Force deletion without confirmation' },
  },
  required: ['projectId'],
};

export async function deleteProject(
  args: Record<string, unknown>,
  store?: unknown,
): Promise<ToolResult> {
  const params = args as unknown as DeleteProjectParams;
  const projectId = params.projectId;
  const force = Boolean(params.force);

  try {
    const graphStore = getStore(store);
    let deletedNodes = 0;
    let deletedEdges = 0;

    if (graphStore) {
      // Count edges before deleting nodes (deleteNode also removes edges)
      const projectEdges = graphStore.getAllEdges().filter((e) => e.projectId === projectId);
      deletedEdges = projectEdges.length;

      // Delete all nodes for this project
      const projectNodes = graphStore.getAllNodes().filter((n) => n.projectId === projectId);
      for (const node of projectNodes) {
        graphStore.deleteNode(node.id);
        deletedNodes++;
      }
    }

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(
            {
              projectId,
              deleted: true,
              force,
              deletedNodes,
              deletedEdges,
              message: `Project "${projectId}" deleted: ${deletedNodes} nodes, ${deletedEdges} edges removed`,
            },
            null,
            2,
          ),
        },
      ],
    };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(
            {
              projectId,
              deleted: false,
              error: message,
            },
            null,
            2,
          ),
        },
      ],
      isError: true,
    };
  }
}

// ---------------------------------------------------------------------------
// index_status
// ---------------------------------------------------------------------------

interface IndexStatusParams {
  projectId: string;
}

export const indexStatusSchema = {
  type: 'object',
  properties: {
    projectId: { type: 'string', description: 'Project ID to check' },
  },
  required: ['projectId'],
};

export async function indexStatus(
  args: Record<string, unknown>,
  store?: unknown,
): Promise<ToolResult> {
  const params = args as unknown as IndexStatusParams;
  const projectId = params.projectId;

  try {
    const ctx = getToolContext(store);

    if (ctx) {
      const stats = ctx.getGraphStats(projectId);
      const integrity = ctx.store.validateIntegrity(projectId);

      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                projectId,
                status: stats.nodeCount > 0 ? 'ready' : 'empty',
                nodeCount: stats.nodeCount,
                edgeCount: stats.edgeCount,
                fileCount: stats.fileCount,
                labelDistribution: stats.labelDistribution,
                relationshipDistribution: stats.relationshipDistribution,
                valid: integrity.valid,
                issues: integrity.issues.length > 0 ? integrity.issues : undefined,
                indexedAt: integrity.checkedAt,
                message: `${stats.nodeCount} nodes, ${stats.edgeCount} edges indexed for project "${projectId}"`,
              },
              null,
              2,
            ),
          },
        ],
      };
    }

    // Fallback: just query the store directly
    const graphStore = getStore(store);
    if (graphStore) {
      const integrity = graphStore.validateIntegrity(projectId);
      const files = countDistinctFiles(
        graphStore.getAllNodes().filter((node) => node.projectId === projectId),
      );
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                projectId,
                status: integrity.nodeCount > 0 ? 'ready' : 'empty',
                nodeCount: integrity.nodeCount,
                edgeCount: integrity.edgeCount,
                fileCount: files,
                valid: integrity.valid,
                issues: integrity.issues.length > 0 ? integrity.issues : undefined,
                indexedAt: integrity.checkedAt,
                message: `${integrity.nodeCount} nodes, ${integrity.edgeCount} edges indexed for project "${projectId}"`,
              },
              null,
              2,
            ),
          },
        ],
      };
    }

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(
            {
              projectId,
              status: 'unknown',
              nodeCount: 0,
              edgeCount: 0,
              indexedAt: null,
              message: `No store available to check index status for "${projectId}"`,
            },
            null,
            2,
          ),
        },
      ],
    };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(
            {
              projectId,
              status: 'error',
              error: message,
            },
            null,
            2,
          ),
        },
      ],
      isError: true,
    };
  }
}

// ---------------------------------------------------------------------------
// auto_index
// ---------------------------------------------------------------------------

interface AutoIndexParams {
  path: string;
  indexOnConnect?: boolean;
  projectIdPrefix?: string;
}

export const autoIndexSchema = {
  type: 'object',
  properties: {
    path: { type: 'string', description: 'Path to the project to auto-index' },
    indexOnConnect: {
      type: 'boolean',
      description: 'Whether to run indexing immediately (default: true)',
    },
    projectIdPrefix: { type: 'string', description: 'Project ID prefix (default: "project")' },
  },
  required: ['path'],
};

export async function autoIndex(
  args: Record<string, unknown>,
  store?: unknown,
): Promise<ToolResult> {
  const params = args as unknown as AutoIndexParams;
  const path = params.path;
  const indexOnConnect = params.indexOnConnect ?? true;
  const projectIdPrefix = params.projectIdPrefix ?? 'project';

  try {
    // Validate path exists
    if (!existsSync(path)) {
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                path,
                status: 'failed',
                error: `Path does not exist: ${path}`,
              },
              null,
              2,
            ),
          },
        ],
        isError: true,
      };
    }

    const graphStore = getStore(store);
    if (!graphStore) {
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                path,
                status: 'failed',
                error: 'No graph store available for auto-indexing',
              },
              null,
              2,
            ),
          },
        ],
        isError: true,
      };
    }

    // Lazily import AutoIndexer and FileDiscoverer
    const { AutoIndexer } = await import('@code-analyzer/infra');
    const { createFileDiscoverer } = await import('@code-analyzer/infra');

    const discoverer = createFileDiscoverer();
    const indexer = new AutoIndexer(discoverer, graphStore, {
      indexOnConnect,
      projectIdPrefix,
    });

    const result = await indexer.onProjectOpen(path);

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(
            {
              projectId: result.projectId,
              path: result.rootPath,
              status: 'indexed',
              type: result.projectInfo.type,
              languages: result.projectInfo.languages,
              hasDocker: result.projectInfo.hasDocker,
              hasK8s: result.projectInfo.hasK8s,
              packageManager: result.projectInfo.packageManager,
              filesDiscovered: result.filesDiscovered,
              nodesIndexed: result.nodesIndexed,
              durationMs: result.durationMs,
              message: `Auto-indexed ${result.nodesIndexed} nodes from ${result.filesDiscovered} files in ${result.durationMs}ms`,
            },
            null,
            2,
          ),
        },
      ],
    };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(
            {
              path,
              status: 'failed',
              error: `Auto-index failed: ${message}`,
            },
            null,
            2,
          ),
        },
      ],
      isError: true,
    };
  }
}
