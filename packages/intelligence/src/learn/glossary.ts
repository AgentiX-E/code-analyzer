// @code-analyzer/intelligence — the project glossary: the codebase's own terms, hidden until they occur
//
// **A glossary entry is a term the repository really declares, with the `file:line` that declares it.** Entries are
// ranked by how many recorded relations touch the symbol (hubs first), deduplicated by name, capped and sorted by a
// total order, so the same graph always produces the same glossary. A node with no recorded file and line is not a
// term a reader can open, so it is omitted rather than shown as a definition without a pointer; a node whose kind is
// not a teachable label (a folder, a project) is omitted for the same reason.

import { TEACHING_LABELS } from './tour.js';

import type { LearnGraph, LearnGraphNode } from './tour.js';
import type { FactRef } from '@code-analyzer/shared';

/** One term of the project glossary, defined from graph facts only. */
export interface GlossaryEntry {
  readonly term: string;
  readonly kind: string;
  readonly definition: string;
  readonly whereInRepo: readonly FactRef[];
}

/** Default number of entries a glossary carries. */
export const GLOSSARY_LIMIT = 12;

/** How many connected names the definition lists before the relation count speaks for the rest. */
const CONNECTION_LIMIT = 3;

function addNeighbour(neighbours: Map<number, Set<string>>, id: number, name: string): void {
  const set = neighbours.get(id) ?? new Set<string>();
  set.add(name);
  neighbours.set(id, set);
}

/**
 * Build the glossary of a teaching graph: every teachable node with a real occurrence and a recorded file and line,
 * ordered by relation count, then name, then id, one entry per distinct name.
 */
export function projectGlossary(
  graph: LearnGraph,
  options?: { readonly limit?: number },
): GlossaryEntry[] {
  const requested = options?.limit ?? GLOSSARY_LIMIT;
  const limit = Number.isFinite(requested) ? Math.max(0, Math.floor(requested)) : GLOSSARY_LIMIT;
  if (limit === 0) return [];
  const teachable = new Set<string>(TEACHING_LABELS);
  const placed = new Map<number, LearnGraphNode>();
  for (const node of graph.nodes) {
    if (node.filePath !== null && node.startLine !== null) placed.set(node.id, node);
  }
  const inbound = new Map<number, number>();
  const outbound = new Map<number, number>();
  const neighbours = new Map<number, Set<string>>();
  for (const edge of graph.edges) {
    const source = placed.get(edge.sourceId);
    const target = placed.get(edge.targetId);
    if (source === undefined || target === undefined) continue;
    outbound.set(source.id, (outbound.get(source.id) ?? 0) + 1);
    inbound.set(target.id, (inbound.get(target.id) ?? 0) + 1);
    addNeighbour(neighbours, source.id, target.name);
    addNeighbour(neighbours, target.id, source.name);
  }
  const degreeOf = (id: number): number => (inbound.get(id) ?? 0) + (outbound.get(id) ?? 0);
  const ranked = [...placed.values()]
    .filter((node) => teachable.has(node.label))
    .sort((a, b) => {
      const diff = degreeOf(b.id) - degreeOf(a.id);
      if (diff !== 0) return diff;
      const byName = a.name.localeCompare(b.name);
      return byName !== 0 ? byName : a.id - b.id;
    });
  const entries: GlossaryEntry[] = [];
  const seen = new Set<string>();
  for (const node of ranked) {
    if (seen.has(node.name)) continue;
    seen.add(node.name);
    const filePath = node.filePath as string;
    const line = node.startLine as number;
    const inCount = inbound.get(node.id) ?? 0;
    const outCount = outbound.get(node.id) ?? 0;
    const degree = inCount + outCount;
    const names = [...(neighbours.get(node.id) ?? [])]
      .sort((a, b) => a.localeCompare(b))
      .slice(0, CONNECTION_LIMIT);
    const connected =
      degree === 0 ? '' : `, connected to ${names.map((name) => `\`${name}\``).join(', ')}`;
    const relations =
      degree === 0
        ? 'with no recorded relations'
        : `with ${String(degree)} recorded ${degree === 1 ? 'relation' : 'relations'} (${String(inCount)} in, ${String(outCount)} out)${connected}`;
    const article = /^[aeiou]/iu.test(node.label) ? 'an' : 'a';
    const definition = `\`${node.name}\` is ${article} ${node.label.toLowerCase()} in ${filePath}:${line} ${relations}.`;
    entries.push({
      term: node.name,
      kind: node.label,
      definition,
      whereInRepo: [{ filePath, line, symbol: node.name }],
    });
    if (entries.length >= limit) break;
  }
  return entries;
}
