// Cross-Service HTTP Taint Composition — the join that turns two half-results into one vulnerability.
//
// The single-service taint engine reports a source -> sink inside one project. The cross-service linker builds
// `CROSS_HTTP_CALLS` / `HTTP_CALLS` edges between a caller in one project and a route in another. Neither half alone
// says "a value tainted in service A reaches a sink in service B". This module composes them over the graph the
// product already produces, and is the design MScan (S&P'25) builds on a service dependency graph.
//
// Scope, stated because the name invites the assumption: this follows HTTP edges that the linker already built. It
// does **not** re-derive taint inside a service, and a taint that only becomes a source *after* crossing is out of
// scope. A hop onto a route with no downstream propagation is deliberately not a finding — a route entry is not a sink.
//
// Pure and deterministic: the same graph and findings always yield the same report. No I/O, no clock, no network.

import type { KnowledgeGraph } from '@code-analyzer/shared';

// The input is a structural subset of the engine's `TaintFinding`, declared here rather than imported from
// `security/taint-engine.ts`: that module is a test-only instrument, and importing its types from a module the public
// entry exports would widen the product's reachable surface to a benchmark instrument. A structural type keeps the
// join decoupled from the engine's module while remaining assignable from a real `TaintFinding`.
export type HttpTaintCategory = string;
export type HttpTaintSeverity = string;

export interface HttpTaintInput {
  id: string;
  sourceNodeId: number;
  sinkNodeId: number;
  category: HttpTaintCategory;
  severity: HttpTaintSeverity;
  cweId?: string;
  sourceDescription: string;
  sinkDescription: string;
  sanitized: boolean;
  confidence: number;
  // Carried by a real `TaintFinding` but not read by the join; accepted so a real finding passes through unchanged.
  path?: number[];
  pathLength?: number;
}

// Edge types are written as literals rather than imported from `@code-analyzer/shared`: that would make this pure
// function pull the package's built `dist` at runtime, so a benchmark script importing the instrument over tsx would
// fail in any job that had not built the workspace first. The literal set matches the linker's own `ServiceEdgeType`
// and the shared relationship names; the neighbouring `cross-service` modules use the same literal convention.
/** The edge types an HTTP hop can travel along. */
const HTTP_EDGES = new Set<string>(['HTTP_CALLS', 'CROSS_HTTP_CALLS']);
/** The edge types that carry a tainted value forward inside one project. */
const FLOW_EDGES = new Set<string>(['DATA_FLOWS', 'CALLS', 'IMPORTS']);
/** Confidence retained per boundary — a boundary is a place the join can be wrong. */
const PER_HOP_CONFIDENCE = 0.9;

export interface HttpTaintHop {
  repoId: string;
  nodeId: number;
  name: string;
  filePath: string;
}

export interface CrossServiceHttpTaintFinding {
  originRepo: string;
  targetRepo: string;
  category: HttpTaintCategory;
  severity: HttpTaintSeverity;
  cweId?: string;
  sourceDescription: string;
  sinkDescription: string;
  /** How many HTTP boundaries the value crossed. */
  boundariesCrossed: number;
  path: HttpTaintHop[];
  /** Lower than the single-service finding it came from, once per boundary. */
  confidence: number;
}

export interface CrossServiceHttpTaintReport {
  findings: CrossServiceHttpTaintFinding[];
  /** The HTTP edges present in the graph, reported so an empty answer is not mistaken for a clean one. */
  crossServiceEdgeCount: number;
  /** The repositories the graph covers. */
  reposCovered: string[];
}

interface OutEdge {
  to: number;
  type: string;
  isHttp: boolean;
}

interface WalkState {
  nodeId: number;
  repoId: string;
  path: HttpTaintHop[];
  boundariesCrossed: number;
  /** The route nodes entered by crossing — named in the finding so a reader sees where the value went. */
  enteredRoutes: string[];
}

/**
 * Finds taint paths that leave one service through an HTTP call and reach a downstream node in another.
 *
 * The walk starts at each non-sanitized finding's source and follows data/control-flow edges, crossing HTTP edges into
 * a different project. A crossing is only reported when the value travels at least one further edge in the target
 * project: the route entry itself is not a sink. Cycles are bounded by a per-walk visited set. For one source finding
 * only the farthest reachable cross-service path is reported, so an intermediate hop is not a second vulnerability.
 */
export function findCrossServiceHttpTaint(
  graph: KnowledgeGraph,
  findings: HttpTaintInput[],
): CrossServiceHttpTaintReport {
  const reposCovered = new Set<string>();
  for (const node of graph.nodes.values()) reposCovered.add(String(node.projectId));

  // Outgoing adjacency built once, deterministically by edge id, carrying the edge type so a non-HTTP step needs no
  // second scan of the edge table.
  const outgoing = new Map<number, OutEdge[]>();
  let crossServiceEdgeCount = 0;
  const edges = [...graph.edges.values()].sort((a, b) => a.id - b.id);
  for (const edge of edges) {
    const isHttp = HTTP_EDGES.has(String(edge.type));
    if (isHttp) crossServiceEdgeCount++;
    const list = outgoing.get(edge.sourceId) ?? [];
    list.push({ to: edge.targetId, type: String(edge.type), isHttp });
    outgoing.set(edge.sourceId, list);
  }

  // With no HTTP edges every answer is empty. Report the prerequisite rather than implying a clean analysis.
  if (crossServiceEdgeCount === 0) {
    return { findings: [], crossServiceEdgeCount: 0, reposCovered: [...reposCovered].sort() };
  }

  const out: CrossServiceHttpTaintFinding[] = [];

  for (const finding of findings) {
    if (finding.sanitized) continue;
    const sourceNode = graph.nodes.get(finding.sourceNodeId);
    if (!sourceNode) continue;

    const originRepo = String(sourceNode.projectId);
    const start: WalkState = {
      nodeId: finding.sourceNodeId,
      repoId: originRepo,
      path: [hopOf(sourceNode)],
      boundariesCrossed: 0,
      enteredRoutes: [],
    };

    // Iterative DFS; a visited set keeps cycles finite and each walk independent.
    const stack: WalkState[] = [start];
    const visited = new Set<number>([finding.sourceNodeId]);
    /** The farthest cross-service path found for this finding: most boundaries, then longest path. */
    let best: WalkState | null = null;

    while (stack.length > 0) {
      const state = stack.pop()!;

      for (const next of outgoing.get(state.nodeId) ?? []) {
        const target = graph.nodes.get(next.to);
        if (!target) continue; // A dangling edge is a corpus fact, not a finding.
        const targetRepo = String(target.projectId);
        const crossing = next.isHttp && targetRepo !== state.repoId;

        if (crossing) {
          // A cycle back into a repo this path already visited is not a new boundary; stop that branch.
          if (state.path.some((h) => h.repoId === targetRepo)) continue;
        } else if (next.isHttp || !FLOW_EDGES.has(next.type)) {
          // An HTTP edge whose target is in the same project is a self-call, not a boundary and not a flow step.
          continue;
        }

        if (visited.has(next.to)) continue;
        visited.add(next.to);

        const child: WalkState = {
          nodeId: next.to,
          repoId: crossing ? targetRepo : state.repoId,
          path: [...state.path, hopOf(target)],
          boundariesCrossed: state.boundariesCrossed + (crossing ? 1 : 0),
          enteredRoutes: crossing
            ? [...state.enteredRoutes, String(target.name)]
            : state.enteredRoutes,
        };

        // A non-HTTP step after at least one hop reached a downstream node in the target service: reportable.
        if (!crossing && child.boundariesCrossed > 0) {
          if (isFarter(child, best)) best = child;
        }
        stack.push(child);
      }
    }

    if (best) out.push(toFinding(finding, originRepo, best));
  }

  return { findings: out, crossServiceEdgeCount, reposCovered: [...reposCovered].sort() };
}

/** More boundaries wins; ties break on a longer path, so the report is deterministic. */
function isFarter(candidate: WalkState, current: WalkState | null): boolean {
  if (current === null) return true;
  if (candidate.boundariesCrossed !== current.boundariesCrossed) {
    return candidate.boundariesCrossed > current.boundariesCrossed;
  }
  return candidate.path.length > current.path.length;
}

function hopOf(node: {
  id: number;
  projectId: string;
  name: string;
  filePath: string | null;
}): HttpTaintHop {
  return {
    repoId: String(node.projectId),
    nodeId: node.id,
    name: String(node.name),
    filePath: node.filePath ?? '',
  };
}

function toFinding(
  source: HttpTaintInput,
  originRepo: string,
  state: WalkState,
): CrossServiceHttpTaintFinding {
  // A reportable state has crossed at least one boundary, so it has entered at least one route.
  const targetRepo = state.path[state.path.length - 1]!.repoId;
  const entered = ` via ${state.enteredRoutes.join(' -> ')}`;
  return {
    originRepo,
    targetRepo,
    category: source.category,
    severity: source.severity,
    cweId: source.cweId,
    sourceDescription: source.sourceDescription,
    sinkDescription: `${source.sinkDescription} - reached ${targetRepo}${entered}`,
    boundariesCrossed: state.boundariesCrossed,
    path: state.path,
    confidence: source.confidence * Math.pow(PER_HOP_CONFIDENCE, state.boundariesCrossed),
  };
}
