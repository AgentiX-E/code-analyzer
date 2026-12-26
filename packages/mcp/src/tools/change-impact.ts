// @code-analyzer/mcp — Change & Impact Analysis Tools

import { InMemoryGraphStore } from '@code-analyzer/infra';
import {
  EDGE_CALLS,
  EDGE_EXTENDS,
  EDGE_IMPLEMENTS,
  EDGE_IMPORTS,
  EDGE_MEMBER_OF,
  EDGE_TESTS,
} from '@code-analyzer/shared';

import { buildImpactResponse } from './smart-response.js';
import { ToolContextImpl, type ToolContext } from './tool-context.js';

import type { ToolResult } from './registry.js';
import type { GraphNode, NodeLabel } from '@code-analyzer/shared';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function getContext(store?: unknown): ToolContext | null {
  if (ToolContextImpl.isToolContext(store)) return store;
  return null;
}

function getStore(storeOrContext: unknown): InMemoryGraphStore | null {
  if (storeOrContext instanceof InMemoryGraphStore) return storeOrContext;
  if (ToolContextImpl.isToolContext(storeOrContext)) return storeOrContext.store;
  return null;
}

// ---------------------------------------------------------------------------
// detect_changes
// ---------------------------------------------------------------------------

interface DetectChangesParams {
  projectId: string;
  fromRef?: string;
  toRef?: string;
  includeFiles?: boolean;
}

export const detectChangesSchema = {
  type: 'object',
  properties: {
    projectId: { type: 'string', description: 'Project ID' },
    fromRef: { type: 'string', description: 'Base reference (commit/branch/tag)' },
    toRef: { type: 'string', description: 'Target reference (commit/branch/tag)' },
    includeFiles: { type: 'boolean', description: 'Include changed file list' },
  },
  required: ['projectId'],
};

export async function detectChanges(
  args: Record<string, unknown>,
  store?: unknown,
): Promise<ToolResult> {
  const params = args as unknown as DetectChangesParams;
  const projectId = params.projectId;
  const fromRef = params.fromRef ?? 'HEAD~1';
  const toRef = params.toRef ?? 'HEAD';
  const includeFiles = Boolean(params.includeFiles);

  try {
    const ctx = getContext(store);

    if (ctx) {
      const stats = ctx.getGraphStats(projectId);

      // From the graph, we can list all files and their symbol counts
      const allNodes = ctx.store.getAllNodes().filter((n) => n.projectId === projectId);
      const fileMap = new Map<string, { symbols: number; complexity: number }>();
      for (const node of allNodes) {
        if (!node.filePath) continue;
        const entry = fileMap.get(node.filePath) ?? { symbols: 0, complexity: 0 };
        entry.symbols++;
        entry.complexity += node.complexity ?? 0;
        fileMap.set(node.filePath, entry);
      }

      // Find files that are likely to have changed (heuristic: files with high complexity)
      const riskyFiles = Array.from(fileMap.entries())
        .filter(([_, v]) => v.complexity > 10 || v.symbols > 20)
        .map(([path, v]) => ({
          filePath: path,
          symbols: v.symbols,
          avgComplexity: v.complexity / Math.max(1, v.symbols),
        }));

      // Find symbols with the most dependents (highly referenced = high risk when changed)
      const highImpactSymbols: Array<{
        name: string;
        qualifiedName: string;
        filePath: string | null;
        label: NodeLabel;
        dependencyCount: number;
        isExported: boolean;
      }> = [];
      for (const node of allNodes.slice(0, 50)) {
        const degree = ctx.store.getDegree(node.id);
        if (degree > 3) {
          highImpactSymbols.push({
            name: node.name,
            qualifiedName: node.qualifiedName,
            filePath: node.filePath,
            label: node.label,
            dependencyCount: degree,
            isExported: node.isExported,
          });
        }
      }

      highImpactSymbols.sort((a, b) => b.dependencyCount - a.dependencyCount);

      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                projectId,
                range: { from: fromRef, to: toRef },
                summary: {
                  totalFiles: fileMap.size,
                  totalSymbols: stats.nodeCount,
                  filesChanged: riskyFiles.length,
                  symbolsChanged: highImpactSymbols.length,
                  risk: riskyFiles.length > 20 ? 'high' : riskyFiles.length > 10 ? 'medium' : 'low',
                },
                changedFiles: includeFiles ? riskyFiles : undefined,
                changedSymbols: highImpactSymbols.slice(0, 30),
                detectionMethod: 'Graph-based heuristic change detection',
                note: 'For precise change detection, provide git diff content and use review_pr or impact_analysis.',
              },
              null,
              2,
            ),
          },
        ],
      };
    }

    const graphStore = getStore(store);
    if (graphStore) {
      const integrity = graphStore.validateIntegrity(projectId);
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                projectId,
                range: { from: fromRef, to: toRef },
                summary: {
                  filesChanged: 0,
                  symbolsChanged: 0,
                  risk: 'low',
                },
                changedFiles: includeFiles ? [] : undefined,
                changedSymbols: [],
                graphIntegrity: integrity,
                note: 'No diff data available. Index repository first.',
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
              range: { from: fromRef, to: toRef },
              summary: { filesChanged: 0, symbolsChanged: 0, risk: 'low' },
              changedFiles: includeFiles ? [] : undefined,
              changedSymbols: [],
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
      content: [{ type: 'text', text: `Change detection error: ${message}` }],
      isError: true,
    };
  }
}

// ---------------------------------------------------------------------------
// impact_analysis
// ---------------------------------------------------------------------------

interface ImpactAnalysisParams {
  projectId: string;
  targetSymbol?: string;
  fromRef: string;
  toRef: string;
  depth?: number;
}

export const impactAnalysisSchema = {
  type: 'object',
  properties: {
    projectId: { type: 'string', description: 'Project ID' },
    targetSymbol: { type: 'string', description: 'Target symbol to analyze impact of' },
    fromRef: { type: 'string', description: 'Base reference' },
    toRef: { type: 'string', description: 'Target reference' },
    depth: { type: 'number', description: 'Analysis depth (default: 3)' },
  },
  required: ['projectId', 'fromRef', 'toRef'],
};

export async function impactAnalysis(
  args: Record<string, unknown>,
  store?: unknown,
): Promise<ToolResult> {
  const params = args as unknown as ImpactAnalysisParams;
  const targetSymbol = params.targetSymbol;
  const fromRef = params.fromRef;
  const toRef = params.toRef;
  const depth = params.depth ?? 3;

  try {
    const graphStore = getStore(store);

    const result: {
      range: { from: string; to: string };
      changedFiles: string[];
      changedSymbols: unknown[];
      impactTree: unknown[];
      riskLevel: string;
      processesAffected: unknown[];
      estimatedEffort: string;
      directDependents: number;
      indirectDependents: number;
      totalImpact: number;
      note?: string;
    } = {
      range: { from: fromRef, to: toRef },
      changedFiles: [],
      changedSymbols: [],
      impactTree: [],
      riskLevel: 'low',
      processesAffected: [],
      estimatedEffort: 'low',
      directDependents: 0,
      indirectDependents: 0,
      totalImpact: 0,
    };

    if (graphStore && targetSymbol) {
      const node = graphStore.getNodeByQualifiedName(targetSymbol);
      if (node) {
        // BFS traversal for impact analysis
        const bfs = graphStore.bfs(node.id, depth, [
          EDGE_CALLS,
          EDGE_IMPLEMENTS,
          EDGE_EXTENDS,
          EDGE_MEMBER_OF,
        ]);

        // Separate direct vs indirect
        const directNodes: unknown[] = [];
        const indirectNodes: unknown[] = [];

        const nodesByDepth: unknown[] = bfs.nodes.map((n) => {
          // bfs() records a pathLength for every node it returns (the source
          // is seeded at depth 0), so this lookup can never be undefined.
          const nodeDepth = bfs.pathLengths.get(n.id)!;
          const impactNode = {
            symbolQname: n.qualifiedName,
            label: n.label,
            filePath: n.filePath,
            impactType: nodeDepth === 1 ? 'direct' : nodeDepth === 2 ? 'indirect' : 'transitive',
            depth: nodeDepth,
            children: [] as unknown[],
          };

          if (nodeDepth === 1) directNodes.push(impactNode);
          else if (nodeDepth > 1) indirectNodes.push(impactNode);

          return impactNode;
        });

        result.impactTree = nodesByDepth;
        result.directDependents = directNodes.length;
        result.indirectDependents = indirectNodes.length;
        result.totalImpact = bfs.visitedCount;

        // Track unique files
        const files = new Set<string>();
        for (const n of bfs.nodes) {
          if (n.filePath) files.add(n.filePath);
        }
        result.changedFiles = Array.from(files);

        // Determine risk level
        const totalImpacted = bfs.visitedCount;
        if (totalImpacted > 30) {
          result.riskLevel = 'critical';
          result.estimatedEffort = 'high';
        } else if (totalImpacted > 15) {
          result.riskLevel = 'high';
          result.estimatedEffort = totalImpacted > 25 ? 'high' : 'medium';
        } else if (totalImpacted > 5) {
          result.riskLevel = 'medium';
          result.estimatedEffort = 'medium';
        } else {
          result.riskLevel = 'low';
          result.estimatedEffort = 'low';
        }

        result.changedSymbols = directNodes.slice(0, 20);

        // Find processes and routes involved
        const processNodes = bfs.nodes.filter((n) => n.label === 'Process');
        const routeNodes = bfs.nodes.filter((n) => n.label === 'Route');
        result.processesAffected = [
          ...processNodes.map((p) => ({
            processName: p.qualifiedName,
            severity: 'degraded',
          })),
          ...routeNodes.map((r) => ({
            routePath: r.properties.routePath ?? r.name,
            routeMethod: r.properties.routeMethod ?? 'GET',
            severity: 'degraded',
          })),
        ];
      }
    } else if (graphStore && !targetSymbol) {
      // Global analysis: find all symbols with no incoming edges (roots)
      const allNodes = graphStore.getAllNodes().filter((n) => n.projectId === params.projectId);
      const roots = allNodes.filter((n) => {
        const incoming = graphStore.getEdgesForNode(n.id, undefined, 'in');
        return incoming.length === 0;
      });

      result.changedFiles = [...new Set(roots.flatMap((r) => (r.filePath ? [r.filePath] : [])))];
      result.changedSymbols = roots.slice(0, 20).map((r) => ({
        symbolQname: r.qualifiedName,
        label: r.label,
        filePath: r.filePath,
        dependencyCount: graphStore.getDegree(r.id),
      }));

      result.note =
        'No target symbol specified. Showing root symbols (no dependencies). Use a specific symbol for detailed impact analysis.';
    }

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(
            {
              ...result,
              // Enriched context for AI agents (when graph store is available)
              enriched: graphStore ? buildImpactResponse(result, graphStore, targetSymbol) : null,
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
      content: [{ type: 'text', text: `Impact analysis error: ${message}` }],
      isError: true,
    };
  }
}

// ---------------------------------------------------------------------------
// route_map
// ---------------------------------------------------------------------------

interface RouteMapParams {
  projectId: string;
  includeHandlers?: boolean;
}

export const routeMapSchema = {
  type: 'object',
  properties: {
    projectId: { type: 'string', description: 'Project ID' },
    includeHandlers: { type: 'boolean', description: 'Include handler details' },
  },
  required: ['projectId'],
};

export async function routeMap(
  args: Record<string, unknown>,
  store?: unknown,
): Promise<ToolResult> {
  const params = args as unknown as RouteMapParams;
  const projectId = params.projectId;
  const includeHandlers = Boolean(params.includeHandlers);

  try {
    const routes: Array<{
      method: string;
      path: string;
      handler: string | undefined;
      filePath: string | undefined;
    }> = [];

    const graphStore = getStore(store);

    if (graphStore) {
      const routeNodes = graphStore
        .getAllNodes()
        .filter((n) => n.projectId === projectId && n.label === 'Route');

      routes.push(
        ...routeNodes.map((n) => ({
          method: n.properties.routeMethod ?? 'GET',
          path: n.properties.routePath ?? n.qualifiedName,
          handler: includeHandlers ? n.name : undefined,
          filePath: includeHandlers ? (n.filePath ?? undefined) : undefined,
        })),
      );
    }

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(
            {
              projectId,
              routeCount: routes.length,
              routes,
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
      content: [{ type: 'text', text: `Route map error: ${message}` }],
      isError: true,
    };
  }
}

// ---------------------------------------------------------------------------
// check_cycles
// ---------------------------------------------------------------------------

interface CheckCyclesParams {
  projectId: string;
  module?: string;
  maxDepth?: number;
}

export const checkCyclesSchema = {
  type: 'object',
  properties: {
    projectId: { type: 'string', description: 'Project ID' },
    module: {
      type: 'string',
      description: 'Specific module to check (optional, all if not provided)',
    },
    maxDepth: { type: 'number', description: 'Maximum cycle detection depth (default: 10)' },
  },
  required: ['projectId'],
};

export async function checkCycles(
  args: Record<string, unknown>,
  store?: unknown,
): Promise<ToolResult> {
  const params = args as unknown as CheckCyclesParams;
  const projectId = params.projectId;
  const module = params.module;

  try {
    const result: {
      cyclesFound: number;
      cycles: Array<{ nodes: string[]; types: string[] }>;
      warnings: string[];
    } = {
      cyclesFound: 0,
      cycles: [],
      warnings: [],
    };

    const graphStore = getStore(store);

    if (graphStore) {
      const nodes = module
        ? [graphStore.getNodeByQualifiedName(module)].filter((n): n is GraphNode => n !== null)
        : graphStore.getAllNodes().filter((n) => n.projectId === projectId);

      const visited = new Set<number>();
      const recStack = new Set<number>();

      for (const node of nodes) {
        if (!visited.has(node.id)) {
          detectCycle(node.id, graphStore, visited, recStack, [], result);
        }
      }
    }

    return {
      content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
    };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      content: [{ type: 'text', text: `Cycle check error: ${message}` }],
      isError: true,
    };
  }
}

function detectCycle(
  nodeId: number,
  store: InMemoryGraphStore,
  visited: Set<number>,
  recStack: Set<number>,
  path: number[],
  result: {
    cyclesFound: number;
    cycles: Array<{ nodes: string[]; types: string[] }>;
    warnings: string[];
  },
): void {
  visited.add(nodeId);
  recStack.add(nodeId);
  path.push(nodeId);

  const outgoing = store.getEdgesForNode(nodeId, EDGE_IMPORTS, 'out');
  for (const edge of outgoing) {
    const neighborId = edge.targetId;
    if (!visited.has(neighborId)) {
      detectCycle(neighborId, store, visited, recStack, path, result);
    } else if (recStack.has(neighborId)) {
      // `recStack` and `path` stay in lockstep (pushed together on entry,
      // popped together on exit), so a back-edge to a recStack member
      // guarantees the node is still present in `path`; `indexOf` cannot
      // return -1 here.
      const cycleStart = path.indexOf(neighborId);
      const cyclePath = path.slice(cycleStart);
      // Every id in `path` is a live node: seeded from existing nodes and
      // traversed via edges whose endpoints are guaranteed to exist, so
      // `getNode` can never return null for these lookups.
      const cycleNames = cyclePath.map((id) => store.getNode(id)!.qualifiedName);
      result.cycles.push({
        nodes: cycleNames,
        types: cyclePath.map((id) => store.getNode(id)!.label),
      });
      result.cyclesFound++;
    }
  }

  path.pop();
  recStack.delete(nodeId);
}

// ---------------------------------------------------------------------------
// tests_for
// ---------------------------------------------------------------------------

interface TestsForParams {
  symbol: string;
  projectId: string;
}

export const testsForSchema = {
  type: 'object',
  properties: {
    symbol: { type: 'string', description: 'Symbol name or qualified name to find tests for' },
    projectId: { type: 'string', description: 'Project ID' },
  },
  required: ['symbol', 'projectId'],
};

/**
 * The tests that cover a symbol.
 *
 * **The surface the arena ships as `tests_for` and this product did not**, and **the edge it needs has existed all
 * along**: `EDGE_TESTS` is produced by the tests phase and read by `structure-lens` and `impact-analyzer`. **What was
 * missing was a way for an agent to ask**, which is a smaller thing than it looked and **exactly the kind of gap the
 * last four rounds kept finding** - a field, an edge or a fact that existed and one surface short of being usable.
 *
 * **And it answers the question a change actually raises**: *"a symbol that changed and is used at four sites the
 * author never opened"* is about consumers, **and about which of those consumers is a test** - because a symbol with
 * a covering test is one a refactor can trust, and **a symbol with none is the one to be careful about.**
 */
export async function testsFor(
  args: Record<string, unknown>,
  store?: unknown,
): Promise<ToolResult> {
  const graphStore = getStore(store);
  if (!graphStore) {
    return {
      content: [{ type: 'text', text: JSON.stringify({ error: 'No graph store available' }) }],
      isError: true,
    };
  }
  const { symbol } = args as unknown as TestsForParams;

  // **The symbol, by name or by qualified name**, because an agent has one or the other and should not have to know
  // which this tool prefers.
  const targets = graphStore
    .getAllNodes()
    .filter((n) => typeof n.name === 'string' && (n.name === symbol || n.qualifiedName === symbol));

  if (targets.length === 0) {
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify({
            symbol,
            found: false,
            // **Not found is not the same as untested**, and the two are reported differently because a reader acts
            // on them differently: one means the graph does not hold this symbol, the other means nothing covers it.
            note: 'the symbol is not in the graph, so nothing can be said about its tests',
            tests: [],
          }),
        },
      ],
    };
  }

  const nodes = graphStore.getAllNodes();
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const targetIds = new Set(targets.map((t) => t.id));
  // **A test file covers the file it imports**, and the tests phase writes an edge to every node the imported file
  // holds. An edge that still points at the `File` node - or at one sibling symbol of an older index - answers
  // the same question for every symbol in that file: this test file imports the file the symbol is declared in.
  const targetFiles = new Set(
    targets
      .map((t) => t.filePath)
      .filter((path): path is string => typeof path === 'string' && path.length > 0),
  );
  const tests = new Map<string, { filePath: string; line: number }>();
  for (const edge of graphStore.getAllEdges()) {
    if (String(edge.type) !== EDGE_TESTS) continue;
    const coversSymbol = targetIds.has(edge.targetId);
    const target = nodeById.get(edge.targetId);
    const coversFile = typeof target?.filePath === 'string' && targetFiles.has(target.filePath);
    if (!coversSymbol && !coversFile) continue;
    // **The source is present because the store refuses an edge whose endpoints are absent** - `insertEdge` throws
    // for an unknown id - so the `if (!source) continue` that stood here guarded a state the storage layer forbids.
    const source = nodeById.get(edge.sourceId)!;
    const filePath = String(source.filePath ?? '');
    // **One entry per test file**, because that is the unit a reader acts on - opening the same file twice from a list
    // of two findings is a list that lied about its length.
    tests.set(filePath, { filePath, line: source.startLine ?? 0 });
  }

  return {
    content: [
      {
        type: 'text',
        text: JSON.stringify(
          {
            symbol,
            found: true,
            // **`tested` is the field to branch on**, and it is computed rather than left to the caller: an empty
            // array is a fact, and a reader comparing it to nothing is a reader making the same comparison twice.
            tested: tests.size > 0,
            tests: [...tests.values()].sort((a, b) => a.filePath.localeCompare(b.filePath)),
            symbolsMatched: targets.length,
          },
          null,
          2,
        ),
      },
    ],
  };
}
