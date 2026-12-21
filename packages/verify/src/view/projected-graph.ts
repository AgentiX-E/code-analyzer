// @code-analyzer/verify — a projected graph is the one statechart data source a checker explored.
// Rendering and parsing go through the same `stateDiagram-v2` grammar so the chart shown to a reader
// can be fed back to a checker without a second hand-authored model.

export type ProjectionTrust = 'checked' | 'trusted' | 'tested' | 'proven' | 'not-applicable';

export interface ProjectedEdge {
  readonly from: string;
  readonly to: string;
  readonly label?: string;
}

export interface ProjectedGraph {
  readonly initial: string;
  readonly states: readonly string[];
  readonly edges: readonly ProjectedEdge[];
  readonly trust: ProjectionTrust;
}

export interface ParsedTransition {
  readonly from: string;
  readonly to: string;
  readonly label: string;
}

export interface ParsedStateChart {
  readonly initial: string;
  readonly states: readonly string[];
  readonly transitions: readonly ParsedTransition[];
}

function cleanId(value: string): string {
  const id = value.replace(/[:;%{}]/g, '_').replace(/\s+/g, '_');
  if (id.length === 0) throw new Error('state id must not be empty');
  return id;
}

/** Project an explored graph to Mermaid `stateDiagram-v2`. Deterministic; no verdict is re-derived. */
export function fromProjectedGraph(graph: ProjectedGraph): string {
  if (!graph.states.includes(graph.initial)) {
    throw new Error(`projected graph initial state '${graph.initial}' is not in states`);
  }
  const lines = [
    'stateDiagram-v2',
    '    direction LR',
    `    %% projection trust: ${graph.trust}`,
    `    [*] --> ${cleanId(graph.initial)}`,
  ];
  for (const edge of graph.edges) {
    const label = edge.label === undefined ? '' : ` : ${cleanId(edge.label)}`;
    lines.push(`    ${cleanId(edge.from)} --> ${cleanId(edge.to)}${label}`);
  }
  return lines.join('\n');
}

const TRANSITION = /^\s*(\[\*\]|[^\s:]+)\s*-->\s*(\[\*\]|[^\s:]+)(?:\s*:\s*(.*?))?\s*$/;

/** Parse the subset of `stateDiagram-v2` emitted by code-analyzer (states, transitions, comments). */
export function parseStateChart(chart: string): ParsedStateChart {
  const lines = chart.split('\n');
  const header = lines[0]?.trim();
  if (header !== 'stateDiagram-v2' && header !== 'stateDiagram') {
    throw new Error('chart must start with stateDiagram-v2 or stateDiagram');
  }
  const states: string[] = [];
  const seen = new Set<string>();
  const transitions: ParsedTransition[] = [];
  let initial = '';
  for (const raw of lines.slice(1)) {
    const line = raw.trim();
    if (line.length === 0 || line.startsWith('%%') || line.startsWith('note ')) continue;
    if (line === 'end note' || line.startsWith('direction ') || line.startsWith('classDef '))
      continue;
    if (line.startsWith('class ') || line.startsWith('state ')) continue;
    const match = TRANSITION.exec(line);
    if (match === null) continue;
    const from = match[1]!;
    const to = match[2]!;
    const label = (match[3] ?? '').trim();
    if (from === '[*]') {
      if (initial.length === 0 && to !== '[*]') initial = to;
    } else if (!seen.has(from)) {
      seen.add(from);
      states.push(from);
    }
    if (to !== '[*]' && !seen.has(to)) {
      seen.add(to);
      states.push(to);
    }
    transitions.push({ from, to, label });
  }
  return { initial, states, transitions };
}
