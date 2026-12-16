// @code-analyzer/intelligence — architecture drift compiler (R-278, G6)
//
// **The story.** A reviewer opens the explorer for a new commit and asks what changed between two revisions of the
// same workspace: which repositories, modules, files or symbols appeared, disappeared or moved, and which dependency
// facts were added or removed. This module compares two already-validated explorers and emits a deterministic drift
// document; it never guesses a move when the name is ambiguous.
//
// **What it borrows.** Archify's `drift` and `verify-change` commands (a change is explained as added/removed/moved
// facts against a pinned previous revision) and the drift component of the attachment's ARC-F1. The move rule here is
// deliberately conservative: a node is "moved" only when its `(kind, name)` is unique among removals and additions and
// both sides share a repository, so a workspace with two `index.ts` files reports remove + add instead of inventing a
// pairing. Drift precision against a human-labelled commit pair is not claimed until a paired-commit corpus exists.

import type {
  ArchitectureExplorer,
  ArchitectureNode,
  ArchitectureRelation,
  ArchitectureNodeKind,
  ArchitectureLevel,
} from './architecture-explorer.js';

export interface ArchitectureDriftNodeRef {
  readonly fqn: string;
  readonly name: string;
  readonly kind: ArchitectureNodeKind;
  readonly level: ArchitectureLevel;
  readonly parent: string | null;
}

export interface ArchitectureDriftNodeMove {
  readonly name: string;
  readonly kind: ArchitectureNodeKind;
  readonly from: string;
  readonly to: string;
}

export interface ArchitectureDriftRelationRef {
  readonly id: string;
  readonly source: string;
  readonly target: string;
  readonly kind: ArchitectureRelation['kind'];
}

export interface ArchitectureDrift {
  readonly version: '1.0';
  readonly before: string | null;
  readonly after: string | null;
  readonly nodes: {
    readonly added: readonly ArchitectureDriftNodeRef[];
    readonly removed: readonly ArchitectureDriftNodeRef[];
    readonly moved: readonly ArchitectureDriftNodeMove[];
  };
  readonly relations: {
    readonly added: readonly ArchitectureDriftRelationRef[];
    readonly removed: readonly ArchitectureDriftRelationRef[];
  };
  readonly summary: {
    readonly nodesAdded: number;
    readonly nodesRemoved: number;
    readonly nodesMoved: number;
    readonly relationsAdded: number;
    readonly relationsRemoved: number;
    readonly unchangedNodes: number;
    readonly unchangedRelations: number;
  };
}

function nodeRef(node: ArchitectureNode): ArchitectureDriftNodeRef {
  return {
    fqn: node.fqn,
    name: node.name,
    kind: node.kind,
    level: node.level,
    parent: node.parent,
  };
}

function relationRef(relation: ArchitectureRelation): ArchitectureDriftRelationRef {
  return {
    id: relation.id,
    source: relation.source,
    target: relation.target,
    kind: relation.kind,
  };
}

function repoOfFqn(fqn: string): string {
  const parts = fqn.split('.');
  return parts[parts.indexOf('repo') + 1] as string;
}

function moveSignature(node: ArchitectureNode): string | null {
  if (node.kind !== 'file' && node.kind !== 'symbol') return null;
  return `${node.kind}|${node.name}|${repoOfFqn(node.fqn)}`;
}

/** Compile the deterministic drift between two explorers of the same workspace. */
export function diffArchitectureExplorers(
  before: ArchitectureExplorer,
  after: ArchitectureExplorer,
): ArchitectureDrift {
  const beforeNodes = new Map(before.nodes.map((node) => [node.fqn, node] as const));
  const afterNodes = new Map(after.nodes.map((node) => [node.fqn, node] as const));

  const removedCandidates = [...before.nodes]
    .filter((node) => !afterNodes.has(node.fqn))
    .sort((left, right) => left.fqn.localeCompare(right.fqn));
  const addedCandidates = [...after.nodes]
    .filter((node) => !beforeNodes.has(node.fqn))
    .sort((left, right) => left.fqn.localeCompare(right.fqn));

  const group = (nodes: readonly ArchitectureNode[]): Map<string, ArchitectureNode[]> => {
    const map = new Map<string, ArchitectureNode[]>();
    for (const node of nodes) {
      const signature = moveSignature(node);
      if (signature === null) continue;
      const list = map.get(signature) ?? [];
      list.push(node);
      map.set(signature, list);
    }
    return map;
  };
  const removedBySignature = group(removedCandidates);
  const addedBySignature = group(addedCandidates);

  const movedRemoved = new Set<string>();
  const movedAdded = new Set<string>();
  const moved: ArchitectureDriftNodeMove[] = [];
  for (const [signature, removed] of [...removedBySignature.entries()].sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    const added = addedBySignature.get(signature);
    if (added === undefined) continue;
    if (removed.length !== 1 || added.length !== 1) continue;
    const from = removed[0] as ArchitectureNode;
    const to = added[0] as ArchitectureNode;
    movedRemoved.add(from.fqn);
    movedAdded.add(to.fqn);
    moved.push({
      name: from.name,
      kind: from.kind,
      from: from.parent as string,
      to: to.parent as string,
    });
  }
  moved.sort((left, right) =>
    `${left.kind}|${left.name}|${left.from}`.localeCompare(
      `${right.kind}|${right.name}|${right.from}`,
    ),
  );

  const beforeRelations = new Map(
    before.relations.map((relation) => [relation.id, relation] as const),
  );
  const afterRelations = new Map(
    after.relations.map((relation) => [relation.id, relation] as const),
  );
  const relationsAdded = [...after.relations]
    .filter((relation) => !beforeRelations.has(relation.id))
    .map(relationRef)
    .sort((left, right) => left.id.localeCompare(right.id));
  const relationsRemoved = [...before.relations]
    .filter((relation) => !afterRelations.has(relation.id))
    .map(relationRef)
    .sort((left, right) => left.id.localeCompare(right.id));

  const added = addedCandidates.filter((node) => !movedAdded.has(node.fqn)).map(nodeRef);
  const removed = removedCandidates.filter((node) => !movedRemoved.has(node.fqn)).map(nodeRef);

  return {
    version: '1.0',
    before: before.commit,
    after: after.commit,
    nodes: { added, removed, moved },
    relations: { added: relationsAdded, removed: relationsRemoved },
    summary: {
      nodesAdded: added.length,
      nodesRemoved: removed.length,
      nodesMoved: moved.length,
      relationsAdded: relationsAdded.length,
      relationsRemoved: relationsRemoved.length,
      unchangedNodes: before.nodes.length - removed.length - moved.length,
      unchangedRelations: before.relations.length - relationsRemoved.length,
    },
  };
}

/** One-line summary printed by the CLI. */
export function summarizeArchitectureDrift(drift: ArchitectureDrift): string {
  const { summary } = drift;
  return (
    `Architecture drift: nodes +${String(summary.nodesAdded)} -${String(summary.nodesRemoved)} ` +
    `~${String(summary.nodesMoved)}, relations +${String(summary.relationsAdded)} ` +
    `-${String(summary.relationsRemoved)} (unchanged ${String(summary.unchangedNodes)} nodes / ` +
    `${String(summary.unchangedRelations)} relations)\n`
  );
}
