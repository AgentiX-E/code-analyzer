// @code-analyzer/analyzer — Pipeline hooks (implementation)
//
// Types live in `@code-analyzer/shared` because the plugin interface in `@code-analyzer/core` and the
// orchestrator here both name them; this module implements the read-only graph view and the bounded,
// error-isolated lifecycle invocation the orchestrator uses, and re-exports the contract from the
// package root.

import type {
  GraphEdge,
  GraphNode,
  GraphView,
  KnowledgeGraph,
  NodeLabel,
  RelationshipType,
} from '@code-analyzer/shared';

/** Result of one lifecycle hook invocation. */
export interface HookInvocationResult {
  readonly status: 'ok' | 'error' | 'timeout';
  readonly durationMs: number;
  /** Present when `status === 'error'`. */
  readonly error?: string;
}

/** Message of an unknown throw, without assuming it is an `Error`. */
export function hookErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** A frozen shallow projection of a node, with frozen properties, so a hook cannot mutate the graph. */
export function freezeNodeProjection(node: GraphNode): Readonly<GraphNode> {
  return Object.freeze({ ...node, properties: Object.freeze({ ...node.properties }) });
}

/** A frozen shallow projection of an edge, with frozen properties. */
export function freezeEdgeProjection(edge: GraphEdge): Readonly<GraphEdge> {
  return Object.freeze({ ...edge, properties: Object.freeze({ ...edge.properties }) });
}

/** Build the read-only view hooks receive; no `Map` and no mutable node reaches host code. */
export function createGraphView(graph: KnowledgeGraph): GraphView {
  return {
    nodeCount: () => graph.nodes.size,
    edgeCount: () => graph.edges.size,
    getNode(id: number): Readonly<GraphNode> | undefined {
      const node = graph.nodes.get(id);
      return node ? freezeNodeProjection(node) : undefined;
    },
    getEdge(id: number): Readonly<GraphEdge> | undefined {
      const edge = graph.edges.get(id);
      return edge ? freezeEdgeProjection(edge) : undefined;
    },
    nodesByLabel(label: NodeLabel, limit?: number): readonly Readonly<GraphNode>[] {
      const found: Readonly<GraphNode>[] = [];
      for (const node of graph.nodes.values()) {
        if (node.label !== label) continue;
        found.push(freezeNodeProjection(node));
        if (limit !== undefined && found.length >= limit) break;
      }
      return Object.freeze(found);
    },
    edgesOf(
      nodeId: number,
      type?: RelationshipType,
      limit?: number,
    ): readonly Readonly<GraphEdge>[] {
      const found: Readonly<GraphEdge>[] = [];
      for (const edge of graph.edges.values()) {
        if (edge.sourceId !== nodeId && edge.targetId !== nodeId) continue;
        if (type !== undefined && edge.type !== type) continue;
        found.push(freezeEdgeProjection(edge));
        if (limit !== undefined && found.length >= limit) break;
      }
      return Object.freeze(found);
    },
  };
}

/**
 * Run one lifecycle callback, awaiting it with a bound. A throw or rejection is reported as `error`, a
 * callback still running after `timeoutMs` as `timeout` (the pipeline continues; the callback is
 * abandoned rather than cancelled, because a promise cannot be cancelled).
 */
export async function invokeLifecycleHook(
  callback: () => void | Promise<void>,
  timeoutMs: number,
): Promise<HookInvocationResult> {
  const started = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<'timeout'>((resolve) => {
      timer = setTimeout(() => resolve('timeout'), timeoutMs);
    });
    const work: Promise<'ok'> = Promise.resolve()
      .then(callback)
      .then(() => 'ok');
    const outcome = await Promise.race([work, timeout]);
    return { status: outcome, durationMs: Date.now() - started };
  } catch (error) {
    return { status: 'error', durationMs: Date.now() - started, error: hookErrorMessage(error) };
  } finally {
    clearTimeout(timer);
  }
}
