// @code-analyzer/intelligence — `DiagramSpec` v2: a diagram is compiled from facts, never drawn by a model
//
// **A diagram is a specification first.** Nodes carry the graph node id they came from and at least one evidence
// pointer; edges carry a count when the graph aggregated several relations into one; steps are derived from declared
// levels or from edge depth, capped at twelve, and each step names exactly what it reveals. The renderer, the viewer,
// the motion plan and the export all read this one structure, so a diagram cannot show something the graph does not
// hold.

/** The six diagram forms, each bound to a fact source the pipeline already produces. */
export type DiagramType =
  'architecture' | 'dependency' | 'layers' | 'sequence' | 'routes' | 'symbol-tree';

/** The five motion presets, adopted from SeeCode's constraint set. */
export type MotionPreset = 'none' | 'reveal' | 'trace' | 'step' | 'loop';

/** A pointer from a diagram element back to the graph line that justifies it. */
export interface DiagramEvidence {
  readonly filePath: string;
  readonly line: number;
}

/** A diagram node. */
export interface DiagramNode {
  readonly id: string;
  readonly label: string;
  readonly kind: string;
  readonly group?: string;
  /** Optional declared level: when present, steps follow levels instead of edge depth. */
  readonly level?: number;
  readonly evidence: readonly DiagramEvidence[];
}

/** A diagram edge. */
export interface DiagramEdge {
  readonly from: string;
  readonly to: string;
  readonly kind: string;
  readonly label?: string;
  /** How many graph relations this edge aggregates. Defaults to 1. */
  readonly count?: number;
  readonly evidence: readonly DiagramEvidence[];
}

/** One step of a diagram: the elements revealed up to and including it. */
export interface DiagramStep {
  readonly index: number;
  readonly title: string;
  /** Cumulative: every node visible at this step. */
  readonly nodeIds: readonly string[];
  /** Cumulative: every edge whose endpoints are both visible at this step. */
  readonly edgeIds: readonly string[];
  readonly caption: string;
}

/** The complete specification a renderer can draw without reading anything else. */
export interface DiagramSpec {
  readonly schemaVersion: 2;
  readonly type: DiagramType;
  readonly title: string;
  readonly subtitle?: string;
  readonly nodes: readonly DiagramNode[];
  readonly edges: readonly DiagramEdge[];
  readonly focus?: string;
  readonly steps: readonly DiagramStep[];
  readonly motion: MotionPreset;
  readonly budget: { readonly maxNodes: number; readonly maxEdges: number };
}

/** Input to `compileDiagram`: the facts, without the derived steps or budget. */
export interface DiagramInput {
  readonly type: DiagramType;
  readonly title: string;
  readonly subtitle?: string;
  readonly nodes: readonly DiagramNode[];
  readonly edges: readonly DiagramEdge[];
  readonly focus?: string;
  readonly motion?: MotionPreset;
}

export const DIAGRAM_BUDGET = { maxNodes: 9, maxEdges: 12 } as const;
export const DIAGRAM_COLLAPSE_NODES = 16;
export const DIAGRAM_COLLAPSE_EDGES = 24;
export const MAX_DIAGRAM_STEPS = 12;

/** The canonical id of an edge in a spec. */
export function edgeId(edge: { from: string; to: string; kind: string }): string {
  return `${edge.from}->${edge.to}:${edge.kind}`;
}

function assertUniqueNodes(nodes: readonly DiagramNode[]): void {
  const seen = new Set<string>();
  for (const node of nodes) {
    if (seen.has(node.id)) throw new Error(`diagram has a duplicate node id: ${node.id}`);
    seen.add(node.id);
  }
}

function assertEdgesResolve(nodes: readonly DiagramNode[], edges: readonly DiagramEdge[]): void {
  const ids = new Set(nodes.map((node) => node.id));
  for (const edge of edges) {
    if (!ids.has(edge.from)) throw new Error(`diagram edge references unknown node: ${edge.from}`);
    if (!ids.has(edge.to)) throw new Error(`diagram edge references unknown node: ${edge.to}`);
  }
}

/** Edge depth from the sources (nodes with no incoming edge); nodes in a cycle keep depth 0. */
function depthsOf(
  nodes: readonly DiagramNode[],
  edges: readonly DiagramEdge[],
): Map<string, number> {
  const depth = new Map<string, number>(nodes.map((node) => [node.id, 0]));
  const sorted = [...edges].sort(
    (a, b) =>
      a.from.localeCompare(b.from) || a.to.localeCompare(b.to) || a.kind.localeCompare(b.kind),
  );
  for (let pass = 0; pass < nodes.length; pass++) {
    let changed = false;
    for (const edge of sorted) {
      const next = (depth.get(edge.from) as number) + 1;
      if (next > (depth.get(edge.to) as number)) {
        depth.set(edge.to, next);
        changed = true;
      }
    }
    if (!changed) break;
  }
  return depth;
}

function stepLevels(spec: Omit<DiagramSpec, 'steps'>): Map<number, string[]> {
  const levels = new Map<number, string[]>();
  const declared = spec.nodes.some((node) => node.level !== undefined);
  if (declared) {
    for (const node of spec.nodes) {
      const level = node.level ?? 0;
      const list = levels.get(level) ?? [];
      list.push(node.id);
      levels.set(level, list);
    }
    return levels;
  }
  const depths = depthsOf(spec.nodes, spec.edges);
  for (const node of spec.nodes) {
    const level = depths.get(node.id) as number;
    const list = levels.get(level) ?? [];
    list.push(node.id);
    levels.set(level, list);
  }
  return levels;
}

/** Derive at most twelve cumulative steps from levels or edge depth. */
export function deriveSteps(spec: Omit<DiagramSpec, 'steps'>): DiagramStep[] {
  const levels = stepLevels(spec);
  const ordered = [...levels.keys()].sort((a, b) => a - b);
  const grouped: string[][] = ordered.map((level) => levels.get(level) as string[]);
  while (grouped.length > MAX_DIAGRAM_STEPS) {
    const last = grouped.pop() as string[];
    const previous = grouped[grouped.length - 1] as string[];
    previous.push(...last);
  }
  const revealedNodes: string[] = [];
  const steps: DiagramStep[] = [];
  for (let index = 0; index < grouped.length; index++) {
    revealedNodes.push(...(grouped[index] as string[]));
    const nodeSet = new Set(revealedNodes);
    const revealedEdges = spec.edges
      .filter((edge) => nodeSet.has(edge.from) && nodeSet.has(edge.to))
      .map(edgeId);
    steps.push({
      index: index + 1,
      title: `${spec.title} — step ${index + 1}`,
      nodeIds: [...revealedNodes],
      edgeIds: revealedEdges,
      caption: `${nodeSet.size} nodes, ${revealedEdges.length} edges`,
    });
  }
  return steps;
}

/**
 * Compile a diagram spec. **A dangling edge, a duplicate node id or an empty diagram fails loudly** — a diagram that
 * silently drops a relation teaches the wrong picture. Steps are derived, never authored; motion defaults to `reveal`.
 */
export function compileDiagram(input: DiagramInput): DiagramSpec {
  assertUniqueNodes(input.nodes);
  assertEdgesResolve(input.nodes, input.edges);
  if (input.nodes.length === 0) throw new Error('diagram has no nodes');
  const base = {
    schemaVersion: 2 as const,
    type: input.type,
    title: input.title,
    ...(input.subtitle === undefined ? {} : { subtitle: input.subtitle }),
    nodes: input.nodes,
    edges: input.edges,
    ...(input.focus === undefined ? {} : { focus: input.focus }),
    motion: input.motion ?? 'reveal',
    budget: { ...DIAGRAM_BUDGET },
  };
  return { ...base, steps: deriveSteps(base) };
}

/** The result of applying the size budget: the (possibly collapsed) spec and any warnings. */
export interface BudgetResult {
  readonly spec: DiagramSpec;
  readonly warnings: readonly string[];
}

/**
 * Apply the size budget. **Over 9 nodes or 12 edges warns without blocking**; over 16 nodes or 24 edges the lowest
 * degree nodes collapse into one named cluster node (`+N more`) so the picture stays readable, and edges are
 * re-targeted, de-duplicated and stripped of self-loops. The warning says what was collapsed.
 */
export function applyBudget(spec: DiagramSpec): BudgetResult {
  const warnings: string[] = [];
  if (spec.nodes.length > DIAGRAM_BUDGET.maxNodes) {
    warnings.push(`nodes ${spec.nodes.length} exceed ${DIAGRAM_BUDGET.maxNodes}`);
  }
  if (spec.edges.length > DIAGRAM_BUDGET.maxEdges) {
    warnings.push(`edges ${spec.edges.length} exceed ${DIAGRAM_BUDGET.maxEdges}`);
  }
  const mustCollapse =
    spec.nodes.length > DIAGRAM_COLLAPSE_NODES || spec.edges.length > DIAGRAM_COLLAPSE_EDGES;
  if (!mustCollapse) return { spec, warnings };
  const degree = new Map<string, number>(spec.nodes.map((node) => [node.id, 0]));
  for (const edge of spec.edges) {
    degree.set(edge.from, (degree.get(edge.from) as number) + 1);
    degree.set(edge.to, (degree.get(edge.to) as number) + 1);
  }
  const ranked = [...spec.nodes].sort((a, b) => {
    const diff = (degree.get(b.id) as number) - (degree.get(a.id) as number);
    return diff !== 0 ? diff : a.id.localeCompare(b.id);
  });
  const kept = ranked.slice(0, DIAGRAM_COLLAPSE_NODES - 1);
  const rest = ranked.slice(DIAGRAM_COLLAPSE_NODES - 1);
  const keptIds = new Set(kept.map((node) => node.id));
  const clusterId = 'cluster:rest';
  const mapId = (id: string): string => (keptIds.has(id) ? id : clusterId);
  const nodes: DiagramNode[] = [
    ...kept,
    {
      id: clusterId,
      label: `+${rest.length} more`,
      kind: 'cluster',
      evidence: [],
    },
  ];
  const edges: DiagramEdge[] = [];
  const seen = new Set<string>();
  for (const edge of spec.edges) {
    const from = mapId(edge.from);
    const to = mapId(edge.to);
    if (from === to) continue;
    const mapped: DiagramEdge = { ...edge, from, to };
    const id = edgeId(mapped);
    if (seen.has(id)) continue;
    seen.add(id);
    edges.push(mapped);
  }
  const base: Omit<DiagramSpec, 'steps'> = {
    schemaVersion: 2,
    type: spec.type,
    title: spec.title,
    ...(spec.subtitle === undefined ? {} : { subtitle: spec.subtitle }),
    nodes,
    edges,
    ...(spec.focus === undefined ? {} : { focus: spec.focus }),
    motion: spec.motion,
    budget: spec.budget,
  };
  warnings.push(`collapsed ${rest.length} nodes into ${clusterId}`);
  return { spec: { ...base, steps: deriveSteps(base) }, warnings };
}
