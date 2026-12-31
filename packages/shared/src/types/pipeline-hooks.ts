// @code-analyzer/shared — Pipeline hook contract
//
// The observer API a host (or a plugin) registers on the pipeline. The types live in the shared layer for the
// same reason the telemetry port does: the plugin interface in `@code-analyzer/core` and the orchestrator in
// `@code-analyzer/analyzer` both name them, and `core` may not import `analyzer`. The analyzer re-exports
// every type from its package root and owns the GraphView implementation.

import type {
  CodeAnalyzerConfig,
  GraphEdge,
  GraphNode,
  NodeLabel,
  PipelinePhaseId,
  RelationshipType,
} from './graph.js';

/** Terminal status of a pipeline run. */
export type PipelineStatus = 'complete' | 'partial' | 'failed';

/** Status of one phase. */
export type PipelinePhaseStatus = 'success' | 'failed' | 'skipped';

/** Graph size summary handed to `onPipelineEnd`. */
export interface GraphStats {
  readonly nodeCount: number;
  readonly edgeCount: number;
}

/** One node added to the graph during a run. */
export interface GraphNodeEvent {
  readonly phase: PipelinePhaseId;
  /** Monotonically increasing within the run, shared by node and edge events. */
  readonly sequence: number;
  readonly node: Readonly<GraphNode>;
}

/** One edge added to the graph during a run. */
export interface GraphEdgeEvent {
  readonly phase: PipelinePhaseId;
  readonly sequence: number;
  readonly edge: Readonly<GraphEdge>;
}

/** Everything one phase added to and removed from the graph. */
export interface GraphDeltaEvent {
  readonly phase: PipelinePhaseId;
  readonly added: {
    readonly nodes: readonly Readonly<GraphNode>[];
    readonly edges: readonly Readonly<GraphEdge>[];
  };
  readonly removed: {
    readonly nodeIds: readonly number[];
    readonly edgeIds: readonly number[];
  };
  readonly totals: GraphStats;
}

/** Per-phase lifecycle event. `phaseDataKeys` carries key names only, never values. */
export interface PhaseEvent {
  readonly phaseId: PipelinePhaseId;
  readonly status?: PipelinePhaseStatus;
  readonly duration?: number;
  readonly error?: string;
  readonly runId: string;
  readonly phaseDataKeys: readonly string[];
}

/** Lifecycle-end event: `status` and `duration` are always present. */
export interface PhaseEndEvent extends PhaseEvent {
  readonly status: PipelinePhaseStatus;
  readonly duration: number;
}

/**
 * Hooks a host may register. Lifecycle hooks are awaited, ordered and timeout-bounded; `onNode`/`onEdge` are
 * synchronous and high-volume. A hook observes — it never mutates the graph, phase data or result.
 */
export interface PipelineHooks {
  onPipelineStart?(e: {
    runId: string;
    projectId: string;
    rootPath: string;
    config: Readonly<CodeAnalyzerConfig>;
  }): void | Promise<void>;
  onPhaseStart?(e: PhaseEvent): void | Promise<void>;
  onPhaseEnd?(e: PhaseEndEvent): void | Promise<void>;
  onGraphDelta?(e: GraphDeltaEvent): void | Promise<void>;
  onNode?(e: GraphNodeEvent): void;
  onEdge?(e: GraphEdgeEvent): void;
  onError?(e: { runId: string; phaseId: PipelinePhaseId; message: string }): void | Promise<void>;
  onPipelineEnd?(e: {
    runId: string;
    status: PipelineStatus;
    duration: number;
    graph: GraphStats;
  }): void | Promise<void>;
}

/** Read-only view of the graph handed to hooks; no `Map` reaches host code. */
export interface GraphView {
  nodeCount(): number;
  edgeCount(): number;
  getNode(id: number): Readonly<GraphNode> | undefined;
  getEdge(id: number): Readonly<GraphEdge> | undefined;
  nodesByLabel(label: NodeLabel, limit?: number): readonly Readonly<GraphNode>[];
  edgesOf(nodeId: number, type?: RelationshipType, limit?: number): readonly Readonly<GraphEdge>[];
}
