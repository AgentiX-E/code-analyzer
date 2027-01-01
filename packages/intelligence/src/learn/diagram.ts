// @code-analyzer/intelligence — the diagram a tour carries
//
// **A tour's diagram is drawn from the tour itself.** One level per step, nodes only the ones a step visited, edges only
// between visited nodes and only the traversal relations the planner follows. This is the single implementation the
// CLI report, the MCP tool and the web panel all read, so the picture and the steps cannot disagree.
//
// **A diagram is a specification first**: `tourDiagramSpec` compiles the spec, `tourDiagram` lays it out and renders
// the end frame, and `elementStep` says which step first shows each SVG element so a viewer can reveal a tour step by
// step without another round trip.

import { TRAVERSAL_RELATIONS } from './tour.js';
import { layoutDiagram } from '../diagram/layout.js';
import { compileDiagram } from '../diagram/spec.js';
import { renderDiagramSvg } from '../diagram/svg.js';

import type { LearnGraph } from './tour.js';
import type { LayoutResult } from '../diagram/layout.js';
import type { DiagramEdge, DiagramNode, DiagramSpec } from '../diagram/spec.js';
import type { ThemeName } from '../diagram/svg.js';
import type { LearnTour } from '@code-analyzer/shared';

/** The diagram of a tour together with the layout, the end-frame SVG and the first step each element shows in. */
export interface TourDiagram {
  readonly spec: DiagramSpec;
  readonly layout: LayoutResult;
  readonly svg: string;
  /** SVG element id (node id or edge id) to the 1-based step that first shows it. */
  readonly elementStep: Readonly<Record<string, number>>;
}

/**
 * Compile the diagram specification of a tour: one level per step, the nodes each step names, and the traversal
 * edges between selected nodes. Returns `null` when the tour visits no node the graph still holds.
 */
export function tourDiagramSpec(tour: LearnTour, graph: LearnGraph): DiagramSpec | null {
  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  const selected = new Map<number, DiagramNode>();
  tour.steps.forEach((step, index) => {
    for (const id of step.nodeIds) {
      const node = byId.get(id);
      if (node === undefined || selected.has(id)) continue;
      selected.set(id, {
        id: `n${id}`,
        label: node.name,
        kind: node.label.toLowerCase(),
        level: index,
        evidence:
          node.filePath === null ? [] : [{ filePath: node.filePath, line: node.startLine ?? 1 }],
      });
    }
  });
  if (selected.size === 0) return null;
  const edges: DiagramEdge[] = graph.edges
    .filter(
      (edge) =>
        selected.has(edge.sourceId) &&
        selected.has(edge.targetId) &&
        TRAVERSAL_RELATIONS.includes(edge.type),
    )
    .map((edge) => {
      const target = byId.get(edge.targetId) as LearnGraph['nodes'][number];
      return {
        from: `n${edge.sourceId}`,
        to: `n${edge.targetId}`,
        kind: edge.type.toLowerCase(),
        evidence:
          target.filePath === null
            ? []
            : [{ filePath: target.filePath, line: edge.lineNumber ?? 1 }],
      };
    });
  return compileDiagram({
    type: 'architecture',
    title: `${tour.projectId} — ${tour.persona} tour`,
    nodes: [...selected.values()],
    edges,
    motion: 'reveal',
  });
}

/** Compile, lay out and render a tour's diagram. Returns `null` when the tour has no node the graph holds. */
export function tourDiagram(
  tour: LearnTour,
  graph: LearnGraph,
  options?: { readonly theme?: ThemeName },
): TourDiagram | null {
  const spec = tourDiagramSpec(tour, graph);
  if (spec === null) return null;
  const layout = layoutDiagram(spec.nodes, spec.edges);
  const svg = renderDiagramSvg(spec, layout, { theme: options?.theme ?? 'paper' });
  const elementStep: Record<string, number> = {};
  // **First step wins**, because each step lists the cumulative set it reveals: an element that appears in step 1 and
  // step 2 was first shown in step 1.
  spec.steps.forEach((step, index) => {
    for (const id of step.nodeIds) {
      if (elementStep[id] === undefined) elementStep[id] = index + 1;
    }
    for (const id of step.edgeIds) {
      if (elementStep[id] === undefined) elementStep[id] = index + 1;
    }
  });
  return { spec, layout, svg, elementStep };
}
