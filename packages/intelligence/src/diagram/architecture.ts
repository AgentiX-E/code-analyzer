// @code-analyzer/intelligence — an architecture explorer view compiled into a `DiagramSpec`
//
// **One model, two pictures.** The explorer draws a scope view with its own layout; this module compiles the same
// view into the diagram pipeline (`DiagramSpec` → layout → SVG → viewer), so the interactive viewer in the explorer
// page answers with the same nodes, edges and `file:line` evidence the drill-down shows. Steps are derived from the
// layout's dependency columns: one step per column, so "Next" walks the dependency layers instead of dead-ending.
//
// Nothing here calls a model or reads the disk; `applyBudget` collapses a view over sixteen nodes into one named
// cluster rather than shipping an unreadable diagram.

import { layoutDiagram } from './layout.js';
import { applyBudget, compileDiagram } from './spec.js';
import { viewArchitecture, layoutArchitectureView } from '../architecture/architecture-explorer.js';

import type { LayoutResult } from './layout.js';
import type { DiagramEdge, DiagramNode, DiagramSpec, MotionPreset } from './spec.js';
import type { ArchitectureExplorer, DrillDownView } from '../architecture/architecture-explorer.js';

/** A compiled explorer view: the spec, its layout and any budget warning. */
export interface ArchitectureDiagram {
  readonly spec: DiagramSpec;
  readonly layout: LayoutResult;
  readonly warnings: readonly string[];
  readonly scope: string;
}

/** Options of `architectureDiagram`. */
export interface ArchitectureDiagramOptions {
  /** Scope fqn to draw; defaults to the model root (repositories and cross-repository edges). */
  readonly scope?: string;
  /** Title override; defaults to the model title and the scope name. */
  readonly title?: string;
  /** Motion preset; defaults to reveal. */
  readonly motion?: MotionPreset;
}

function evidenceOf(entries: readonly { repo: string; path: string; line?: number | null }[]): {
  readonly filePath: string;
  readonly line: number;
}[] {
  return entries.map((entry) => ({
    filePath: `${entry.repo}:${entry.path}`,
    line: typeof entry.line === 'number' ? entry.line : 1,
  }));
}

/**
 * Compile one explorer scope into a diagram. Returns `null` when the scope is unknown or has no children to draw, so
 * the caller can skip the viewer instead of shipping an empty figure.
 */
export function architectureDiagram(
  model: ArchitectureExplorer,
  options: ArchitectureDiagramOptions = {},
): ArchitectureDiagram | null {
  const scope = options.scope ?? model.root;
  let view: DrillDownView;
  try {
    view = viewArchitecture(model, scope);
  } catch {
    return null;
  }
  if (view.nodes.length === 0) return null;
  const byFqn = new Map(model.nodes.map((node) => [node.fqn, node]));
  const columns = new Map(
    layoutArchitectureView(view).nodes.map((placed) => [placed.fqn, placed.column]),
  );
  const nodes: DiagramNode[] = view.nodes.map((node) => ({
    id: node.fqn,
    label: node.name,
    kind: node.kind,
    // The dependency column is the declared level, so `deriveSteps` reveals one column per step.
    level: columns.get(node.fqn) as number,
    evidence: evidenceOf(byFqn.get(node.fqn)?.evidence ?? []),
  }));
  const edges: DiagramEdge[] = view.edges.map((edge) => ({
    from: edge.source,
    to: edge.target,
    kind: edge.kind,
    label: edge.label,
    count: edge.count,
    evidence: evidenceOf(edge.evidence),
  }));
  const compiled = compileDiagram({
    type: 'architecture',
    title: options.title ?? `${model.title} — ${view.scopeName}`,
    ...(options.motion === undefined ? {} : { motion: options.motion }),
    nodes,
    edges,
  });
  const budgeted = applyBudget(compiled);
  return {
    spec: budgeted.spec,
    layout: layoutDiagram(budgeted.spec.nodes, budgeted.spec.edges),
    warnings: budgeted.warnings,
    scope,
  };
}
