// @code-analyzer/mcp — Cross-Repository Tools
// Real implementations backed by graph store and cross-repo engine

import { InMemoryGraphStore } from '@code-analyzer/infra';
import { EDGE_CALLS } from '@code-analyzer/shared';

import { buildSearchResponse, buildTraceResponse, buildImpactResponse } from './smart-response.js';
import { ToolContextImpl } from './tool-context.js';

import type { ToolResult } from './registry.js';
import type { GitDiff, RepoGroup } from '@code-analyzer/shared';

/**
 * The tool context a cross-repo call should read, whether the caller holds one or handed us the raw graph store.
 *
 * **The HTTP tool route hands every tool the server's `InMemoryGraphStore`, and every path in this file used to
 * require a `ToolContext`** — so over HTTP `cross_repo_search` answered zero items, `sync_contracts` found no
 * shared route and the measured engine behind `cross_repo_trace`/`cross_repo_impact` never ran, while MCP clients
 * (which do pass a context) saw the full answer. The same graph was in hand; only its wrapper was missing. Wrapping
 * the store in a context here gives the browser the answer the agent gets, and keeps a caller that already built a
 * context on that context's own engines.
 */
function asToolContext(store: unknown): ToolContextImpl | null {
  if (ToolContextImpl.isToolContext(store)) return store as ToolContextImpl;
  if (store instanceof InMemoryGraphStore) return new ToolContextImpl(store);
  return null;
}

// ---------------------------------------------------------------------------
// Singleton RepoGroupManager for session-scoped group persistence
// ---------------------------------------------------------------------------

let _groupManagerPromise: Promise<
  InstanceType<(typeof import('@code-analyzer/intelligence'))['RepoGroupManager']>
> | null = null;

async function getGroupManager(): Promise<
  InstanceType<(typeof import('@code-analyzer/intelligence'))['RepoGroupManager']>
> {
  if (!_groupManagerPromise) {
    _groupManagerPromise = (async () => {
      const { RepoGroupManager } = await import('@code-analyzer/intelligence');
      return new RepoGroupManager();
    })();
  }
  return _groupManagerPromise;
}

/**
 * Parse a repo reference into { owner, name }.
 * Supports: owner/name, https://github.com/owner/name, or plain name (defaults owner to '_').
 */
function parseRepoRef(ref: string): { owner: string; name: string } {
  // owner/name format
  const slashMatch = ref.match(/^([\w.-]+)\/([\w.-]+)$/);
  if (slashMatch) return { owner: slashMatch[1]!, name: slashMatch[2]! };
  // URL format
  try {
    const u = new URL(ref.includes('://') ? ref : `https://${ref}`);
    const parts = u.pathname.replace(/^\//, '').split('/');
    if (parts.length >= 2 && parts[0] && parts[1]) return { owner: parts[0], name: parts[1] };
  } catch {
    /* not a URL */
  }
  // Plain name — use as repo name with default owner
  return { owner: '_', name: ref };
}

/** Convert internal fullName back to a client-facing repo reference. Strips default '_/' prefix. */
function toExternalRepoRef(fullName: string): string {
  return fullName.startsWith('_/') ? fullName.slice(2) : fullName;
}

/** Extract plain repo names from a RepoGroup for client-facing output. */
function extractRepoNames(repos: Array<{ fullName: string }>): string[] {
  return repos.map((r) => toExternalRepoRef(r.fullName));
}

// ---------------------------------------------------------------------------
// cross_repo_search — Search across all indexed repositories
// ---------------------------------------------------------------------------

interface CrossRepoSearchParams {
  query: string;
  groupId?: string;
  repos?: string[];
  limit?: number;
}

export const crossRepoSearchSchema = {
  type: 'object',
  properties: {
    query: { type: 'string', description: 'Search query' },
    groupId: { type: 'string', description: 'Repository group ID' },
    repos: { type: 'array', items: { type: 'string' }, description: 'Specific repos to search' },
    limit: { type: 'number', description: 'Maximum results (default: 20)' },
  },
  required: ['query'],
};

export async function crossRepoSearch(
  args: Record<string, unknown>,
  store?: unknown,
): Promise<ToolResult> {
  const params = args as unknown as CrossRepoSearchParams;
  const query = params.query;
  const repos = params.repos ?? [];
  const limit = params.limit ?? 20;

  const items: Array<Record<string, unknown>> = [];
  const repoBreakdown: Record<string, number> = {};

  const ctx = asToolContext(store);
  if (ctx !== null) {
    try {
      // **The scope is resolved before the ranking, not after it.**
      //
      // This tool used to call `store.searchFts` itself and then drop the rows whose repository was not asked for,
      // which is the same defect the federated engine was repaired for in iteration 135: a filter applied to a page
      // cannot find what the page never held, and the containment channel ranked a name match above the declaration a
      // question describes. Measured over four released repositories on 447 rewritten questions: **173 found in the top
      // ten through `searchFts`, 358 through the engine this now calls.**
      //
      // `groupId` is deliberately turned into a `repoFilter` here rather than passed through: the groups this surface
      // registers live in the module-scoped manager below, and the engine holds the context's own manager. Naming the
      // repositories keeps one meaning for `groupId` across the two.
      const group = params.groupId ? (await getGroupManager()).getGroup(params.groupId) : null;
      const scope =
        repos.length > 0
          ? repos
          : group
            ? group.repos.map((entry) => toExternalRepoRef(entry.fullName))
            : undefined;

      const ranked = await ctx.getFederatedSearch().search(query, {
        maxResults: limit,
        ...(scope === undefined ? {} : { repoFilter: scope }),
      });

      for (const hit of ranked.results) {
        items.push({
          repo: hit.repo,
          symbol: hit.symbol,
          qualifiedName: hit.qualifiedName,
          filePath: hit.filePath,
          startLine: hit.line,
          label: hit.label,
          relevance: hit.relevance,
          snippet: hit.snippet,
        });
        repoBreakdown[hit.repo] = (repoBreakdown[hit.repo] ?? 0) + 1;
      }
    } catch {
      // Graceful degradation
    }
  }

  // Build enriched response if graph store is available
  let enriched = null;
  const enrichCtx = asToolContext(store);
  if (enrichCtx !== null) {
    const gstore = enrichCtx.store;
    const rawItems = items.map((item) => ({
      nodeId: 0,
      name: item['symbol'] as string,
      qualifiedName: item['qualifiedName'] as string,
      label: item['label'] as string,
      filePath: item['filePath'] as string,
      rank: (item['relevance'] as number) * 10,
      snippet: item['snippet'] as string,
    }));
    enriched = buildSearchResponse(rawItems, gstore);
  }

  return {
    content: [
      {
        type: 'text',
        text: JSON.stringify(
          {
            query,
            totalResults: items.length,
            repoBreakdown,
            items,
            reposSearched: Object.keys(repoBreakdown),
            enriched,
          },
          null,
          2,
        ),
      },
    ],
  };
}

// ---------------------------------------------------------------------------
// The measured engine behind the two answering tools
// ---------------------------------------------------------------------------

/*
 * **Two tools answer a cross-repository question, and they answered it from the wrong graph.**
 *
 * `cross_repo_trace` and `cross_repo_impact` walked `CALLS` edges. An import statement does not produce a `CALLS`
 * edge — it produces an `IMPORTS` edge from the importing file to the imported one — so on a pair of separately
 * released packages both tools returned nothing while `CrossRepoIndexer` returned 73 of 73 traces and 49 of 49
 * impacted files. **A figure only a benchmark can see is not a product feature**: the same engine that the
 * measurement grades is what the tools now call.
 *
 * The scan over `CALLS` stays where it was, as the answer for a session with no group registered — the state a bare
 * `cross_repo_impact` call has always worked in — and every response carries `source` so a caller can tell which of
 * the two it got.
 */

/**
 * The group a tool should read, in the manager the engines were built against.
 *
 * **A group can be registered in one of two managers.** `manage_repo_group` writes to the process-wide
 * `RepoGroupManager` this module owns; `ToolContextImpl` builds the engines around one of its own. A group created
 * through the tool was therefore invisible to every engine — the state `cross_repo_review_pr` had already worked
 * around by copying the entry across, and the measured path below needs the same copy. One function instead of two
 * copies, and a session that indexed through its context keeps the entry it already had.
 */
async function groupFor(ctx: ToolContextImpl, groupId: string): Promise<RepoGroup | null> {
  const manager = ctx.getRepoGroupManager();
  if (!manager.hasGroup(groupId)) {
    const registered = (await getGroupManager()).getGroup(groupId);
    if (registered) {
      manager.createGroup(groupId, registered.name, registered.description);
      for (const repo of registered.repos) {
        try {
          manager.addRepo(groupId, repo.owner, repo.repo, repo.fullName, repo.localPath);
        } catch {
          // A repository already in the group is not an error worth failing a read over.
        }
      }
    }
  }
  return manager.getGroup(groupId);
}

/** One group's entry plus whether the symbol's own repository is in it. */
async function measuredContext(
  store: unknown,
  groupId: string,
  symbolQName: string,
): Promise<{
  indexer: ReturnType<ToolContextImpl['getCrossRepoIndexer']>;
  repo: string;
  symbol: string;
} | null> {
  const ctx = asToolContext(store);
  if (ctx === null) return null;

  const group = await groupFor(ctx, groupId);
  if (!group) return null;

  const node = ctx.store.getNodeByQualifiedName(symbolQName);
  if (!node) return null;
  // **The changed repository is the one that declares the symbol**, which is the answer to "where is this asked
  // from" that a qualified name already carries. A group that does not hold it cannot be asked about it.
  if (!group.repos.some((repo) => repo.fullName === node.projectId)) return null;

  return { indexer: ctx.getCrossRepoIndexer(), repo: node.projectId, symbol: node.name };
}

async function measuredTrace(
  store: unknown,
  groupId: string,
  symbolQName: string,
): Promise<Array<Record<string, unknown>> | null> {
  const context = await measuredContext(store, groupId, symbolQName);
  if (!context) return null;

  const traces = await context.indexer.traceSymbolDependencies(
    groupId,
    context.repo,
    context.symbol,
  );

  // One trace per matching *node*, so the same (source, target, relation) arrives more than once.
  const seen = new Set<string>();
  const unique: Array<Record<string, unknown>> = [];
  for (const trace of traces) {
    const key = `${trace.sourceSymbol}\u0000${trace.targetSymbol}\u0000${trace.dependencyType}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push({
      fromRepo: trace.sourceRepo,
      toRepo: trace.targetRepo,
      fromSymbol: trace.sourceSymbol,
      toSymbol: trace.targetSymbol,
      relationship: trace.dependencyType,
      confidence: trace.confidence,
      depth: trace.depth,
      sourceFile: trace.sourceFile,
      targetFile: trace.targetFile,
    });
  }
  return unique;
}

function measuredTraceResponse(
  edges: Array<Record<string, unknown>>,
  sourceSymbol: string,
  groupId: string,
  maxDepth: number,
): ToolResult {
  const within = edges.filter((edge) => (edge['depth'] as number) <= maxDepth);
  const reposVisited = [...new Set(within.map((edge) => edge['toRepo'] as string))];
  const path = [
    { symbol: sourceSymbol, repo: within[0]?.['fromRepo'] ?? null, label: 'Symbol', depth: 0 },
    ...within.map((edge) => ({
      symbol: edge['toSymbol'] as string,
      repo: edge['toRepo'] as string,
      label: 'Symbol',
      filePath: edge['targetFile'] as string,
      depth: edge['depth'] as number,
    })),
  ];

  return {
    content: [
      {
        type: 'text',
        text: JSON.stringify(
          {
            sourceSymbol,
            groupId,
            maxDepth,
            source: 'cross-repo-indexer',
            path,
            crossRepoEdges: within,
            reposVisited,
            crossRepoConnections: within.length,
            // **The engine's `enriched` block does not exist**, and saying so is better than wrapping the same
            // answer twice: every field a caller needs is already per edge.
            enriched: null,
          },
          null,
          2,
        ),
      },
    ],
  };
}

// ---------------------------------------------------------------------------
// cross_repo_trace — Trace symbol across repositories
// ---------------------------------------------------------------------------

interface CrossRepoTraceParams {
  sourceSymbol: string;
  groupId: string;
  targetRepo?: string;
  depth?: number;
}

export const crossRepoTraceSchema = {
  type: 'object',
  properties: {
    sourceSymbol: { type: 'string', description: 'Source symbol to trace (qualified name)' },
    groupId: { type: 'string', description: 'Repository group ID' },
    targetRepo: { type: 'string', description: 'Target repository to trace into' },
    depth: { type: 'number', description: 'Maximum traversal depth (default: 5)' },
  },
  required: ['sourceSymbol', 'groupId'],
};

export async function crossRepoTrace(
  args: Record<string, unknown>,
  store?: unknown,
): Promise<ToolResult> {
  const params = args as unknown as CrossRepoTraceParams;
  const sourceSymbol = params.sourceSymbol;
  const groupId = params.groupId;
  const maxDepth = params.depth ?? 5;

  /*
   * **The measured engine answers first, and this tool used to answer from `CALLS` alone.**
   *
   * On flask 3.0.3 + werkzeug 3.0.3 there is not one `CALLS` edge between the two checkouts: the relation an
   * import statement creates is `IMPORTS`, and the walk that finds it starts at the importing *file*. The tool
   * therefore returned an empty path for every question the library answers with 73 of 73 traces — a figure only a
   * benchmark could see, which is not a product feature. The scan below stays as the fallback for a session that has
   * no group registered, and the response says which of the two answered.
   */
  const measured = await measuredTrace(store, groupId, sourceSymbol);
  if (measured) {
    return measuredTraceResponse(measured, sourceSymbol, groupId, maxDepth);
  }

  const path: Array<Record<string, unknown>> = [];
  const crossRepoEdges: Array<Record<string, unknown>> = [];
  const reposVisited = new Set<string>();

  const ctx = asToolContext(store);
  if (ctx !== null) {
    try {
      const gstore = ctx.store;

      // Find the source node
      const sourceNode = gstore.getNodeByQualifiedName(sourceSymbol);
      if (sourceNode) {
        reposVisited.add(sourceNode.projectId);
        path.push({
          symbol: sourceNode.name,
          repo: sourceNode.projectId,
          label: sourceNode.label,
          filePath: sourceNode.filePath ?? '',
          depth: 0,
        });

        // BFS to find cross-repo connections
        const visited = new Set<number>([sourceNode.id]);
        const queue: Array<{ nodeId: number; depth: number }> = [
          { nodeId: sourceNode.id, depth: 0 },
        ];

        while (queue.length > 0) {
          const current = queue.shift()!;
          if (current.depth >= maxDepth) continue;

          const edges = gstore.getEdgesForNode(current.nodeId, EDGE_CALLS);
          for (const edge of edges) {
            const targetId = edge.targetId;
            if (visited.has(targetId)) continue;
            visited.add(targetId);

            // Invariant: insertEdge() rejects edges whose endpoints are absent
            // and deleteNode() cascades to every connected edge, so the target
            // of an edge returned by getEdgesForNode() always resolves.
            const targetNode = gstore.getNode(targetId)!;

            // Check if this is a cross-repo call
            if (
              targetNode.projectId !== sourceNode.projectId &&
              !reposVisited.has(targetNode.projectId)
            ) {
              reposVisited.add(targetNode.projectId);
              crossRepoEdges.push({
                fromRepo: sourceNode.projectId,
                toRepo: targetNode.projectId,
                fromSymbol: sourceNode.name,
                toSymbol: targetNode.name,
                relationship: EDGE_CALLS,
              });
            }

            path.push({
              symbol: targetNode.name,
              repo: targetNode.projectId,
              label: targetNode.label,
              filePath: targetNode.filePath ?? '',
              depth: current.depth + 1,
            });

            queue.push({ nodeId: targetId, depth: current.depth + 1 });
          }
        }
      }
    } catch {
      // Graceful degradation
    }
  }

  // Build enriched trace response if graph store is available
  let enrichedTrace = null;
  const enrichCtx = asToolContext(store);
  if (enrichCtx !== null) {
    const gstore = enrichCtx.store;
    enrichedTrace = buildTraceResponse(
      {
        path: path.map((p) => ({
          symbol: p['symbol'] as string,
          depth: p['depth'] as number,
          relationship: EDGE_CALLS,
          filePath: p['filePath'] as string,
        })),
        found: path.length > 1,
        maxDepthReached: false,
      },
      gstore,
    );
  }

  return {
    content: [
      {
        type: 'text',
        text: JSON.stringify(
          {
            sourceSymbol,
            groupId,
            maxDepth,
            path,
            crossRepoEdges,
            reposVisited: Array.from(reposVisited),
            crossRepoConnections: crossRepoEdges.length,
            // The fallback answered: this session has no group holding the symbol's repository.
            source: 'call-graph',
            enriched: enrichedTrace,
          },
          null,
          2,
        ),
      },
    ],
  };
}

// ---------------------------------------------------------------------------
// cross_repo_impact — Analyze cross-repo impact of a symbol change
// ---------------------------------------------------------------------------

interface CrossRepoImpactParams {
  symbol: string;
  groupId: string;
  includeConsumers?: boolean;
}

export const crossRepoImpactSchema = {
  type: 'object',
  properties: {
    symbol: { type: 'string', description: 'Symbol to analyze (qualified name)' },
    groupId: { type: 'string', description: 'Repository group ID' },
    includeConsumers: { type: 'boolean', description: 'Include downstream consumers' },
  },
  required: ['symbol', 'groupId'],
};

/** The engine's answer, restated as this tool's response. */
function measuredImpactResponse(
  impact: {
    changedRepo: string;
    changedSymbols?: string[];
    analysis: Array<{
      repo: string;
      affectedSymbols: string[];
      affectedFiles: string[];
      impactLevel: 'critical' | 'high' | 'medium' | 'low';
      reason: string;
    }>;
  },
  symbolName: string,
  groupId: string,
  includeConsumers: boolean,
): ToolResult {
  const repos = impact.analysis.map((entry) => ({
    repo: entry.repo,
    // **The names the import statements asked for**, which is what a change to this symbol takes away.
    affectedSymbols: entry.affectedSymbols,
    affectedFiles: entry.affectedFiles,
    impactLevel: entry.impactLevel,
    reason: entry.reason,
  }));

  const levels = new Set(repos.map((entry) => entry.impactLevel));
  const riskLevel =
    levels.has('critical') || levels.has('high') ? 'high' : repos.length > 0 ? 'medium' : 'low';

  return {
    content: [
      {
        type: 'text',
        text: JSON.stringify(
          {
            symbol: symbolName,
            groupId,
            source: 'cross-repo-indexer',
            changedRepo: impact.changedRepo,
            riskLevel,
            impactedRepos: repos,
            totalImpactedRepos: repos.length,
            // **Not `totalCallers`**: the engine reports the names a repository imports, and calling them callers
            // would put a different quantity under the old label — the mistake the strict-precision column exists
            // to keep visible.
            totalAffectedSymbols: repos.reduce(
              (sum, entry) => sum + entry.affectedSymbols.length,
              0,
            ),
            affectedFiles: [...new Set(repos.flatMap((entry) => entry.affectedFiles))].sort(),
            includeConsumers,
            enriched: null,
          },
          null,
          2,
        ),
      },
    ],
  };
}

export async function crossRepoImpact(
  args: Record<string, unknown>,
  store?: unknown,
): Promise<ToolResult> {
  const params = args as unknown as CrossRepoImpactParams;
  const symbolName = params.symbol;
  const groupId = params.groupId;
  const includeConsumers = Boolean(params.includeConsumers);

  /*
   * **The measured engine answers first.** `cross_repo_impact` walked `CALLS` edges, which an import between two
   * released packages does not create: on flask 3.0.3 + werkzeug 3.0.3 the tool answered "0 repositories" to a
   * question the library answers with 49 files. See the note above `measuredContext`.
   */
  const context = await measuredContext(store, groupId, symbolName);
  if (context) {
    const impact = await context.indexer.analyzeCrossRepoImpact(groupId, context.repo, [
      context.symbol,
    ]);
    return measuredImpactResponse(impact, symbolName, groupId, includeConsumers);
  }

  const impactedRepos: Array<Record<string, unknown>> = [];
  let riskLevel = 'low';

  const ctx = asToolContext(store);
  if (ctx !== null) {
    try {
      const gstore = ctx.store;
      const node = gstore.getNodeByQualifiedName(symbolName);

      if (node) {
        // Find all callers of this symbol
        const allNodes = gstore.getAllNodes();
        for (const potentialCaller of allNodes) {
          if (potentialCaller.label === 'Function' || potentialCaller.label === 'Method') {
            const callerEdges = gstore.getEdgesForNode(potentialCaller.id, EDGE_CALLS);
            for (const edge of callerEdges) {
              if (edge.targetId === node.id) {
                // Found a caller — check if it's in a different repo
                if (potentialCaller.projectId !== node.projectId) {
                  const existing = impactedRepos.find(
                    (r) => r['repo'] === potentialCaller.projectId,
                  );
                  if (existing) {
                    (existing['callers'] as string[]).push(potentialCaller.name);
                  } else {
                    impactedRepos.push({
                      repo: potentialCaller.projectId,
                      callers: [potentialCaller.name],
                      fileCount: 1,
                    });
                  }
                }
              }
            }
          }
        }
      }

      // Determine risk level
      if (impactedRepos.length > 3) riskLevel = 'high';
      else if (impactedRepos.length > 0) riskLevel = 'medium';
    } catch {
      // Graceful degradation
    }
  }

  // Build enriched impact response if graph store is available
  let enrichedImpact = null;
  const enrichCtx = asToolContext(store);
  if (enrichCtx !== null) {
    const gstore = enrichCtx.store;
    const impactResult = {
      changedFiles: [],
      changedSymbols: [],
      impactTree: [] as unknown[],
      riskLevel,
      processesAffected: [] as unknown[],
      estimatedEffort: riskLevel === 'high' ? 'high' : riskLevel === 'medium' ? 'medium' : 'low',
      // Invariant: every entry pushed into `impactedRepos` is constructed with
      // a `callers` array, so the lookup and its length are always defined.
      directDependents: impactedRepos.reduce(
        (sum, r) => sum + (r['callers'] as string[]).length,
        0,
      ),
      indirectDependents: 0,
      totalImpact: impactedRepos.length,
    };

    for (const repo of impactedRepos) {
      // Same invariant as `directDependents` above.
      const callers = repo['callers'] as string[];
      for (const caller of callers) {
        impactResult.impactTree.push({
          symbolQname: caller,
          label: 'Function',
          filePath: null,
          impactType: 'direct',
          depth: 1,
          children: [],
        });
      }
    }

    enrichedImpact = buildImpactResponse(impactResult, gstore, symbolName);
  }

  return {
    content: [
      {
        type: 'text',
        text: JSON.stringify(
          {
            symbol: symbolName,
            groupId,
            riskLevel,
            impactedRepos,
            totalImpactedRepos: impactedRepos.length,
            // The fallback answered: this session has no group holding the symbol's repository.
            source: 'call-graph',
            totalCallers: impactedRepos.reduce(
              (sum, r) => sum + (r['callers'] as string[]).length,
              0,
            ),
            includeConsumers,
            enriched: enrichedImpact,
          },
          null,
          2,
        ),
      },
    ],
  };
}

// ---------------------------------------------------------------------------
// manage_repo_group — CRUD for repository groups
// ---------------------------------------------------------------------------

interface ManageRepoGroupParams {
  action: string;
  groupId?: string;
  name?: string;
  description?: string;
  repos?: string[];
}

export const manageRepoGroupSchema = {
  type: 'object',
  properties: {
    action: {
      type: 'string',
      description: 'Group action',
      enum: ['create', 'list', 'get', 'update', 'delete', 'add_repo', 'remove_repo'],
    },
    groupId: { type: 'string', description: 'Group ID' },
    name: { type: 'string', description: 'Group name (for create/update)' },
    description: { type: 'string', description: 'Group description' },
    repos: { type: 'array', items: { type: 'string' }, description: 'Repository IDs' },
  },
  required: ['action'],
};

export async function manageRepoGroup(args: Record<string, unknown>): Promise<ToolResult> {
  const params = args as unknown as ManageRepoGroupParams;
  const action = params.action;
  const groupId = params.groupId;
  const name = params.name;
  const description = params.description ?? '';
  const repos = params.repos ?? [];

  const manager = await getGroupManager();
  const result: Record<string, unknown> = { action };

  try {
    switch (action) {
      case 'create': {
        const newId = groupId ?? `group_${Date.now()}`;
        manager.createGroup(newId, name ?? newId, description);
        for (const repo of repos) {
          const parsed = parseRepoRef(repo);
          manager.addRepo(newId, parsed.owner, parsed.name, repo, '');
        }
        const created = manager.getGroup(newId)!;
        result['groupId'] = created.id;
        result['name'] = created.name;
        result['repos'] = extractRepoNames(created.repos);
        result['created'] = true;
        break;
      }
      case 'list': {
        const groups = manager.listGroups();
        result['groups'] = groups.map((g) => ({
          groupId: g.id,
          name: g.name,
          description: g.description,
          repos: extractRepoNames(g.repos),
          repoCount: g.repos.length,
        }));
        result['total'] = groups.length;
        break;
      }
      case 'get': {
        const group = groupId ? manager.getGroup(groupId) : undefined;
        if (group) {
          result['groupId'] = group.id;
          result['name'] = group.name;
          result['description'] = group.description;
          result['repos'] = extractRepoNames(group.repos);
          result['repoCount'] = group.repos.length;
          result['found'] = true;
        } else {
          result['groupId'] = groupId;
          result['found'] = false;
        }
        break;
      }
      case 'update': {
        if (!groupId) {
          result['error'] = 'groupId is required for update';
        } else {
          const updated = manager.updateGroup(groupId, {
            ...(name ? { name } : {}),
            ...(description ? { description } : {}),
          });
          if (updated) {
            // Repos parameter replaces the entire repo list
            if (params.repos !== undefined) {
              // Remove all existing repos.
              // Invariant: this branch is only reached when updateGroup()
              // returned true, which means the group exists.
              const currentRepos = manager.getGroup(groupId)!.repos;
              for (const r of currentRepos) {
                try {
                  manager.removeRepo(groupId, r.fullName);
                } catch {
                  /* ignore */
                }
              }
              // Add new repos
              for (const repo of repos) {
                const parsed = parseRepoRef(repo);
                try {
                  manager.addRepo(groupId, parsed.owner, parsed.name, repo, '');
                } catch {
                  /* skip duplicate */
                }
              }
            }
            result['groupId'] = groupId;
            result['updated'] = true;
          } else {
            result['groupId'] = groupId;
            result['updated'] = false;
          }
        }
        break;
      }
      case 'delete': {
        if (!groupId) {
          result['error'] = 'groupId is required for delete';
        } else {
          try {
            manager.deleteGroup(groupId);
            result['groupId'] = groupId;
            result['deleted'] = true;
          } catch {
            result['groupId'] = groupId;
            result['deleted'] = false;
          }
        }
        break;
      }
      case 'add_repo': {
        if (!groupId || repos.length === 0) {
          result['error'] = 'groupId and repos are required for add_repo';
        } else {
          const group = manager.getGroup(groupId);
          if (group) {
            const added: string[] = [];
            for (const repo of repos) {
              const parsed = parseRepoRef(repo);
              try {
                manager.addRepo(groupId, parsed.owner, parsed.name, repo, '');
                added.push(toExternalRepoRef(`${parsed.owner}/${parsed.name}`));
              } catch {
                /* skip duplicate */
              }
            }
            result['groupId'] = groupId;
            result['addedRepos'] = added;
            // Invariant: `group` is non-null here. Re-read the group instead of
            // reusing that reference, because getGroup() returns a copy and the
            // add/remove loop above has since mutated the stored group.
            result['totalRepos'] = manager.getGroup(groupId)!.repos.length;
          } else {
            result['error'] = 'Group not found';
          }
        }
        break;
      }
      case 'remove_repo': {
        if (!groupId || repos.length === 0) {
          result['error'] = 'groupId and repos are required for remove_repo';
        } else {
          const group = manager.getGroup(groupId);
          if (group) {
            const removed: string[] = [];
            for (const repo of repos) {
              const parsed = parseRepoRef(repo);
              const repoFullName = `${parsed.owner}/${parsed.name}`;
              try {
                manager.removeRepo(groupId, repoFullName);
                removed.push(toExternalRepoRef(repoFullName));
              } catch {
                /* not in group */
              }
            }
            result['groupId'] = groupId;
            result['removedRepos'] = removed;
            // Invariant: `group` is non-null here. Re-read the group instead of
            // reusing that reference, because getGroup() returns a copy and the
            // add/remove loop above has since mutated the stored group.
            result['totalRepos'] = manager.getGroup(groupId)!.repos.length;
          } else {
            result['error'] = 'Group not found';
          }
        }
        break;
      }
    }
  } catch (err) {
    result['error'] = err instanceof Error ? err.message : String(err);
  }

  return {
    content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
  };
}

// ---------------------------------------------------------------------------
// sync_contracts — Sync API contracts across repos
// ---------------------------------------------------------------------------

interface SyncContractsParams {
  groupId: string;
  direction?: string;
  contracts?: Record<string, unknown>[];
}

export const syncContractsSchema = {
  type: 'object',
  properties: {
    groupId: { type: 'string', description: 'Repository group ID' },
    direction: {
      type: 'string',
      description: 'Sync direction',
      enum: ['upstream', 'downstream', 'bidirectional'],
    },
    contracts: {
      type: 'array',
      items: { type: 'object' },
      description: 'Contract definitions to sync',
    },
  },
  required: ['groupId'],
};

export async function syncContracts(
  args: Record<string, unknown>,
  store?: unknown,
): Promise<ToolResult> {
  const params = args as unknown as SyncContractsParams;
  const groupId = params.groupId;
  const direction = params.direction ?? 'bidirectional';
  const contracts = params.contracts ?? [];

  // Conflict detection is not implemented: no code path ever records a
  // conflict. The response therefore reports the reserved `conflicts` and
  // `conflictDetails` fields as empty, and `status` has no 'partial' arm.
  // Reintroduce both when a conflict detector lands.
  const synced: string[] = [];
  const manager = await getGroupManager();
  const group = manager.getGroup(groupId);

  const ctx = group ? asToolContext(store) : null;
  if (group && ctx !== null) {
    const gstore = ctx.store;

    // Discover contracts from graph: Routes with HANDLES_ROUTE edges
    const repoPlainNames = extractRepoNames(group.repos);
    for (const repo of repoPlainNames) {
      const allNodes = gstore.getAllNodes();
      const repoRoutes = allNodes.filter((n) => n.label === 'Route' && n.projectId === repo);

      for (const route of repoRoutes) {
        const routePath = route.properties?.routePath ?? 'unknown';
        const routeMethod = route.properties?.routeMethod ?? 'GET';
        const contractKey = `${routeMethod}:${routePath}`;

        // Check if this route exists in other repos
        for (const otherRepo of repoPlainNames) {
          if (otherRepo === repo) continue;
          const otherRoute = allNodes.find(
            (n) =>
              n.label === 'Route' &&
              n.projectId === otherRepo &&
              n.properties?.routePath === routePath &&
              n.properties?.routeMethod === routeMethod,
          );

          if (otherRoute) {
            synced.push(`${repo}:${contractKey} ↔ ${otherRepo}:${contractKey}`);
          }
        }
      }
    }
  }

  // Also track provided contracts
  for (const contract of contracts) {
    synced.push(JSON.stringify(contract));
  }

  return {
    content: [
      {
        type: 'text',
        text: JSON.stringify(
          {
            groupId,
            direction,
            synced: synced.length,
            conflicts: 0,
            syncDetails: synced.map((s) => ({ contract: s, status: 'synced' })),
            conflictDetails: [],
            status: synced.length > 0 ? 'success' : 'no-changes',
          },
          null,
          2,
        ),
      },
    ],
  };
}

// ---------------------------------------------------------------------------
// discover_related_repos — Find repos related by import/call patterns
// ---------------------------------------------------------------------------

interface DiscoverRelatedReposParams {
  projectId: string;
  maxResults?: number;
}

export const discoverRelatedReposSchema = {
  type: 'object',
  properties: {
    projectId: { type: 'string', description: 'Project ID to find related repos for' },
    maxResults: { type: 'number', description: 'Maximum results (default: 10)' },
  },
  required: ['projectId'],
};

export async function discoverRelatedRepos(
  args: Record<string, unknown>,
  store?: unknown,
): Promise<ToolResult> {
  const params = args as unknown as DiscoverRelatedReposParams;
  const projectId = params.projectId;
  const maxResults = params.maxResults ?? 10;

  const relatedRepos: Array<{
    repo: string;
    relationType: string;
    sharedSymbols: string[];
    relevance: number;
  }> = [];

  const ctx = asToolContext(store);
  if (ctx !== null) {
    try {
      const gstore = ctx.store;
      const allNodes = gstore.getAllNodes();

      // Find all projects in the store besides the current one
      const otherProjects = new Set<string>();
      for (const node of allNodes) {
        if (node.projectId !== projectId && !node.projectId.startsWith('cross-repo:')) {
          otherProjects.add(node.projectId);
        }
      }

      // For each other project, count shared symbol names (fuzzy relatedness)
      const projectSymbols = new Map<string, Set<string>>();
      for (const node of allNodes) {
        if (node.projectId === projectId) {
          // Track our symbols
        } else if (otherProjects.has(node.projectId)) {
          const symbols = projectSymbols.get(node.projectId) ?? new Set();
          if (node.name) symbols.add(node.name.toLowerCase());
          projectSymbols.set(node.projectId, symbols);
        }
      }

      // Get this project's symbols
      const ourSymbols = new Set<string>();
      for (const node of allNodes) {
        if (node.projectId === projectId && node.name) {
          ourSymbols.add(node.name.toLowerCase());
        }
      }

      // Calculate overlap
      for (const [otherProject, theirSymbols] of projectSymbols) {
        let shared = 0;
        const sharedList: string[] = [];
        for (const sym of theirSymbols) {
          if (ourSymbols.has(sym)) {
            shared++;
            sharedList.push(sym);
          }
        }

        if (shared > 0) {
          relatedRepos.push({
            repo: otherProject,
            relationType: shared > 10 ? 'strong' : shared > 3 ? 'moderate' : 'weak',
            sharedSymbols: sharedList.slice(0, 5),
            relevance: Math.min(shared / ourSymbols.size, 1),
          });
        }
      }
    } catch {
      // Graceful degradation
    }
  }

  // Also include repos from groups
  const mgr = await getGroupManager();

  for (const group of mgr.listGroups()) {
    const repoPlainNames = extractRepoNames(group.repos);
    if (repoPlainNames.includes(projectId)) {
      for (const repo of repoPlainNames) {
        if (repo !== projectId && !relatedRepos.find((r) => r.repo === repo)) {
          relatedRepos.push({
            repo,
            relationType: 'group_member',
            sharedSymbols: ['(group: ' + group.name + ')'],
            relevance: 0.8,
          });
        }
      }
    }
  }

  return {
    content: [
      {
        type: 'text',
        text: JSON.stringify(
          {
            projectId,
            relatedRepos: relatedRepos.slice(0, maxResults),
            total: relatedRepos.length,
          },
          null,
          2,
        ),
      },
    ],
  };
}

// ---------------------------------------------------------------------------
// cross_repo_review_pr — Cross-Repo PR Review
// ---------------------------------------------------------------------------

interface CrossRepoReviewPRParams {
  groupId: string;
  sourceRepoId: string;
  prNumber?: number;
  diffs?: Array<{
    filePath: string;
    changeType: string;
    oldPath?: string;
    ranges?: Array<{
      oldStart: number;
      oldEnd: number;
      newStart: number;
      newEnd: number;
      changeType: string;
    }>;
  }>;
}

export const crossRepoReviewPRSchema = {
  type: 'object',
  properties: {
    groupId: { type: 'string', description: 'Repository group ID' },
    sourceRepoId: { type: 'string', description: 'Source repository full name (owner/name)' },
    prNumber: { type: 'number', description: 'Pull request number' },
    diffs: {
      type: 'array',
      items: { type: 'object' },
      description: 'Array of git diff objects for the PR',
    },
  },
  required: ['groupId', 'sourceRepoId'],
};

export async function crossRepoReviewPR(
  args: Record<string, unknown>,
  store?: unknown,
): Promise<ToolResult> {
  const params = args as unknown as CrossRepoReviewPRParams;
  const groupId = params.groupId;
  const sourceRepoId = params.sourceRepoId;
  const prNumber = params.prNumber;

  const ctx = asToolContext(store);
  if (ctx === null) {
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(
            {
              error:
                'ToolContext with graph store is required for cross-repo PR review. Run analyze_repository first.',
            },
            null,
            2,
          ),
        },
      ],
    };
  }

  // Convert plain repo name to owner/name format if needed.
  // Invariant: parseRepoRef() cannot throw for a string — its only fallible
  // call, new URL(), is already guarded internally — so the try/catch that
  // used to fall back to the raw value was unreachable.
  const parsed = parseRepoRef(sourceRepoId);
  const parsedSourceRepo = `${parsed.owner}/${parsed.name}`;

  try {
    // Build GitDiff objects from raw diffs
    const diffs: GitDiff[] = (params.diffs ?? []).map((d) => ({
      filePath: d.filePath,
      oldHash: '',
      newHash: '',
      changeType: (d.changeType ?? 'modified') as 'modified' | 'added' | 'deleted' | 'renamed',
      oldPath: d.oldPath,
      ranges: (d.ranges ?? []).map((r) => ({
        oldStart: r.oldStart,
        oldEnd: r.oldEnd,
        newStart: r.newStart,
        newEnd: r.newEnd,
        changeType: (r.changeType ?? 'modified') as 'modified' | 'added' | 'removed',
      })),
    }));

    // Construct a minimal PullRequest object
    const pr = {
      number: prNumber ?? 0,
      title: `Cross-repo review for ${parsedSourceRepo}`,
      body: '',
      state: 'open' as const,
      base: {
        ref: 'main',
        sha: '',
        repo: {
          id: 0,
          // Invariant: parseRepoRef() always returns both parts, so
          // `parsedSourceRepo` is `owner/name` and split() yields two elements.
          owner: parsedSourceRepo.split('/')[0]!,
          name: parsedSourceRepo.split('/')[1]!,
          fullName: parsedSourceRepo,
          defaultBranch: 'main',
          cloneUrl: '',
          language: 'typescript',
          topics: [],
          isPrivate: false,
          description: '',
        },
      },
      head: {
        ref: 'feature',
        sha: '',
        repo: {
          id: 0,
          // Invariant: parseRepoRef() always returns both parts, so
          // `parsedSourceRepo` is `owner/name` and split() yields two elements.
          owner: parsedSourceRepo.split('/')[0]!,
          name: parsedSourceRepo.split('/')[1]!,
          fullName: parsedSourceRepo,
          defaultBranch: 'main',
          cloneUrl: '',
          language: 'typescript',
          topics: [],
          isPrivate: false,
          description: '',
        },
      },
      user: { login: 'unknown' },
      labels: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const engine = ctx.getCrossRepoPRReviewEngine();

    // The engine was built around the context's manager; a group registered through `manage_repo_group` lives in
    // the process-wide one, and `groupFor` is the single place that copies it across.
    await groupFor(ctx, groupId);

    const result = await engine.reviewPRWithCrossRepoContext(pr, groupId, parsedSourceRepo, diffs);

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(
            {
              sourceRepo: toExternalRepoRef(parsedSourceRepo),
              crossRepoRisk: result.summary.crossRepoRisk,
              mergeRecommendation: result.summary.mergeRecommendation,
              reposImpacted: result.summary.reposImpacted,
              breakingChanges: result.summary.breakingChanges,
              crossRepoImpacts: result.crossRepoImpacts,
              apiBreakingChanges: result.apiBreakingChanges,
              testPredictions: result.testPredictions,
              recommendations: result.summary.recommendations,
            },
            null,
            2,
          ),
        },
      ],
    };
  } catch (err) {
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(
            {
              error: err instanceof Error ? err.message : String(err),
              groupId,
              sourceRepoId: toExternalRepoRef(parsedSourceRepo),
            },
            null,
            2,
          ),
        },
      ],
    };
  }
}
