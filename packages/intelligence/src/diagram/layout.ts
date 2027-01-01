// @code-analyzer/intelligence — deterministic layered layout, crossings first
//
// **Purchase (GD 1997) found edge crossings the aesthetic that matters most for understanding**, with bends and
// symmetry behind it and minimum angle / orthogonal grids not significant. The layout therefore optimises the one
// thing readers feel: layers are assigned from declared levels or edge depth, nodes inside a layer are ordered by
// barycentre sweeps with fixed tie-breaks, and the resulting crossing count is computed and returned so the viewer
// and the gate can print the same number. No randomness, no timers, no DOM.

/** A node as the layout reads it. */
export interface LayoutNode {
  readonly id: string;
  readonly level?: number;
}

/** An edge as the layout reads it. */
export interface LayoutEdge {
  readonly from: string;
  readonly to: string;
}

/** One placed node. */
export interface LayoutPosition {
  readonly x: number;
  readonly y: number;
  readonly layer: number;
  readonly order: number;
}

/** The layout result: every node placed, the crossing count and the canvas extent. */
export interface LayoutResult {
  readonly positions: Readonly<Record<string, LayoutPosition>>;
  readonly crossings: number;
  readonly width: number;
  readonly height: number;
}

export const LAYOUT_COLUMN_GAP = 180;
export const LAYOUT_ROW_GAP = 84;
export const LAYOUT_SWEEP_PASSES = 4;

/** Assign every node a layer: declared levels when every node has one, otherwise longest-path from depth 0. */
export function assignLayers(
  nodes: readonly LayoutNode[],
  edges: readonly LayoutEdge[],
): Map<string, number> {
  const layer = new Map<string, number>();
  for (const node of nodes) layer.set(node.id, node.level ?? 0);
  if (nodes.every((node) => node.level !== undefined)) return layer;
  const sorted = [...edges].sort(
    (a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to),
  );
  for (let pass = 0; pass < nodes.length; pass++) {
    let changed = false;
    for (const edge of sorted) {
      const fromLayer = layer.get(edge.from);
      const toLayer = layer.get(edge.to);
      if (fromLayer === undefined || toLayer === undefined) continue;
      if (fromLayer + 1 > toLayer) {
        layer.set(edge.to, fromLayer + 1);
        changed = true;
      }
    }
    if (!changed) break;
  }
  return layer;
}

function neighbours(edges: readonly LayoutEdge[]): {
  readonly predecessors: Map<string, string[]>;
  readonly successors: Map<string, string[]>;
} {
  const predecessors = new Map<string, string[]>();
  const successors = new Map<string, string[]>();
  for (const edge of edges) {
    const preds = predecessors.get(edge.to) ?? [];
    preds.push(edge.from);
    predecessors.set(edge.to, preds);
    const succs = successors.get(edge.from) ?? [];
    succs.push(edge.to);
    successors.set(edge.from, succs);
  }
  return { predecessors, successors };
}

function barycentreOrder(
  ids: readonly string[],
  neighbourMap: ReadonlyMap<string, readonly string[]>,
  indexOf: ReadonlyMap<string, number>,
): string[] {
  const scored = ids.map((id, index) => {
    let sum = 0;
    let count = 0;
    for (const neighbour of neighbourMap.get(id) ?? []) {
      const position = indexOf.get(neighbour);
      if (position === undefined) continue;
      sum += position;
      count++;
    }
    return { id, index, score: count === 0 ? index : sum / count };
  });
  scored.sort((a, b) => a.score - b.score || a.index - b.index);
  return scored.map((entry) => entry.id);
}

/**
 * Lay a diagram out. Layers run left to right, nodes inside a layer top to bottom, and four barycentre sweeps
 * (down, up, down, up) reduce crossings; ties fall back to the node's current index so the output is deterministic.
 */
export function layoutDiagram(
  nodes: readonly LayoutNode[],
  edges: readonly LayoutEdge[],
): LayoutResult {
  const layerOf = assignLayers(nodes, edges);
  const layers = new Map<number, string[]>();
  for (const id of nodes.map((node) => node.id).sort((a, b) => a.localeCompare(b))) {
    const layer = layerOf.get(id) as number;
    const list = layers.get(layer) ?? [];
    list.push(id);
    layers.set(layer, list);
  }
  const keys = [...layers.keys()].sort((a, b) => a - b);
  const { predecessors, successors } = neighbours(edges);
  for (let pass = 0; pass < LAYOUT_SWEEP_PASSES; pass++) {
    const downward = pass % 2 === 0;
    const sequence = downward ? keys : [...keys].reverse();
    for (const key of sequence) {
      const indexOf = new Map<string, number>();
      for (const other of keys) {
        (layers.get(other) as string[]).forEach((id, index) => indexOf.set(id, index));
      }
      const ordered = barycentreOrder(
        layers.get(key) as string[],
        downward ? predecessors : successors,
        indexOf,
      );
      layers.set(key, ordered);
    }
  }
  const positions: Record<string, LayoutPosition> = {};
  let maxOrder = 0;
  keys.forEach((key, rank) => {
    (layers.get(key) as string[]).forEach((id, order) => {
      maxOrder = Math.max(maxOrder, order);
      positions[id] = {
        x: rank * LAYOUT_COLUMN_GAP,
        y: order * LAYOUT_ROW_GAP,
        layer: key,
        order,
      };
    });
  });
  return {
    positions,
    crossings: countCrossings(edges, positions),
    width: Math.max(0, (keys.length - 1) * LAYOUT_COLUMN_GAP),
    height: maxOrder * LAYOUT_ROW_GAP,
  };
}

/**
 * Count edge crossings: two forward edges between the same pair of layers cross when their endpoint orders are in
 * opposite order. Edges whose endpoint is unknown, whose layers are not the same pair, or that do not move forward
 * are ignored, which is what makes this safe to call on whatever spec a user has in hand.
 */
export function countCrossings(
  edges: readonly LayoutEdge[],
  positions: Readonly<Record<string, LayoutPosition>>,
): number {
  const placed = edges.filter(
    (edge) => positions[edge.from] !== undefined && positions[edge.to] !== undefined,
  );
  let crossings = 0;
  for (let i = 0; i < placed.length; i++) {
    const a = placed[i] as LayoutEdge;
    const aFrom = positions[a.from] as LayoutPosition;
    const aTo = positions[a.to] as LayoutPosition;
    if (aFrom.layer >= aTo.layer) continue;
    for (let j = i + 1; j < placed.length; j++) {
      const b = placed[j] as LayoutEdge;
      const bFrom = positions[b.from] as LayoutPosition;
      const bTo = positions[b.to] as LayoutPosition;
      if (aFrom.layer !== bFrom.layer || aTo.layer !== bTo.layer) continue;
      const sourceOrder = aFrom.order - bFrom.order;
      const targetOrder = aTo.order - bTo.order;
      if (sourceOrder * targetOrder < 0) crossings++;
    }
  }
  return crossings;
}
