// @code-analyzer — the judge harness's plumbing: flags, adjacency and a cached line reader
//
// Kept out of the CLI script so a unit test can drive every branch without spawning a process or importing the
// indexer. Nothing here reads the clock or the environment beyond the checkout path it is handed.

import { readFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { LineReader } from './learn-judge-rubric.js';

const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));

/** The command line, parsed once. */
export interface JudgeArgs {
  readonly corpus: string;
  readonly cache: string | undefined;
  readonly out: string | undefined;
  readonly check: string | undefined;
  readonly repo: string | undefined;
  readonly part: string | undefined;
  readonly json: boolean;
  readonly requireGates: boolean;
  readonly help: boolean;
}

/** Parse `process.argv.slice(2)` into the flag set the usage block documents. */
export function parseArgs(argv: readonly string[]): JudgeArgs {
  let corpus = 'tests/fixtures/learn-golden/corpus.json';
  let cache: string | undefined;
  let out: string | undefined;
  let check: string | undefined;
  let repo: string | undefined;
  let part: string | undefined;
  let json = false;
  let requireGates = false;
  let help = false;
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index] as string;
    switch (flag) {
      case '--corpus':
        corpus = argv[++index] as string;
        break;
      case '--cache':
        cache = argv[++index] as string;
        break;
      case '--out':
        out = argv[++index] as string;
        break;
      case '--check':
        check = argv[++index] as string;
        break;
      case '--repo':
        repo = argv[++index] as string;
        break;
      case '--part':
        part = argv[++index] as string;
        break;
      case '--json':
        json = true;
        break;
      case '--require-gates':
        requireGates = true;
        break;
      case '--help':
        help = true;
        break;
      default:
        throw new Error(`Unknown flag: ${flag}`);
    }
  }
  return { corpus, cache, out, check, repo, part, json, requireGates, help };
}

/** Resolve a path relative to the repository root, leaving absolute paths as they are. */
export function parentFor(filePath: string): string {
  return isAbsolute(filePath) ? filePath : join(ROOT, filePath);
}

/** A cached line reader over one checkout; every path is repository-relative. */
export function makeLineReader(checkout: string): LineReader {
  const cache = new Map<string, readonly string[] | null>();
  return (filePath, line) => {
    let lines = cache.get(filePath);
    if (lines === undefined) {
      try {
        lines = readFileSync(join(checkout, filePath), 'utf8').split('\n');
      } catch {
        lines = null;
      }
      cache.set(filePath, lines);
    }
    if (lines === null) return null;
    if (!Number.isInteger(line) || line < 1 || line > lines.length) return null;
    return lines[line - 1] ?? null;
  };
}

/** The adjacency a fact pack for a node needs, computed once per repository from every edge in the store. */
export interface Adjacency {
  readonly inbound: ReadonlyMap<number, number>;
  readonly outbound: ReadonlyMap<number, number>;
  readonly neighbours: ReadonlyMap<number, ReadonlySet<number>>;
}

/** Count every edge and remember both endpoints' neighbour sets. */
export function buildAdjacency(
  nodes: readonly { readonly id: number; readonly name: string }[],
  edges: readonly { readonly sourceId: number; readonly targetId: number }[],
): {
  adjacency: Adjacency;
  names: ReadonlyMap<number, string>;
} {
  const inbound = new Map<number, number>();
  const outbound = new Map<number, number>();
  const neighbours = new Map<number, Set<number>>();
  const bump = (map: Map<number, number>, id: number): void => {
    map.set(id, (map.get(id) ?? 0) + 1);
  };
  const link = (id: number, other: number): void => {
    const set = neighbours.get(id) ?? new Set<number>();
    set.add(other);
    neighbours.set(id, set);
  };
  for (const edge of edges) {
    bump(outbound, edge.sourceId);
    bump(inbound, edge.targetId);
    link(edge.sourceId, edge.targetId);
    link(edge.targetId, edge.sourceId);
  }
  const names = new Map<number, string>();
  for (const node of nodes) names.set(node.id, node.name);
  return { adjacency: { inbound, outbound, neighbours }, names };
}

/** The neighbour names of a node, sorted the way `explain_node` sorts them. */
export function neighbourNames(
  adjacency: Adjacency,
  names: ReadonlyMap<number, string>,
  id: number,
): string[] {
  return [...(adjacency.neighbours.get(id) ?? new Set<number>())]
    .map((neighborId) => names.get(neighborId))
    .filter((name): name is string => name !== undefined)
    .sort();
}
