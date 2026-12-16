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

import { fileIdentity } from './architecture-recovery.js';

import type {
  ArchitectureExplorer,
  ArchitectureNode,
  ArchitectureRelation,
  ArchitectureNodeKind,
  ArchitectureLevel,
} from './architecture-explorer.js';
import type { ArchitectureFileInventory } from './architecture-lifecycle.js';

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

export interface ArchitectureDriftFileMove {
  readonly from: string;
  readonly to: string;
}

/**
 * Lifecycle-aware file facts: created, deleted or renamed on disk versus still present on disk but entering or
 * leaving the relation graph the explorer models. `null` when the compiler was not given repository inventories.
 */
export interface ArchitectureDriftFileClassification {
  readonly added: readonly string[];
  readonly removed: readonly string[];
  readonly moved: readonly ArchitectureDriftFileMove[];
  readonly graphEntered: readonly string[];
  readonly graphLeft: readonly string[];
}

export interface ArchitectureDriftOptions {
  readonly beforeInventory?: ArchitectureFileInventory;
  readonly afterInventory?: ArchitectureFileInventory;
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
  readonly files: ArchitectureDriftFileClassification | null;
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

function inventorySet(
  model: ArchitectureExplorer,
  inventory: ArchitectureFileInventory,
  side: 'before' | 'after',
): Set<string> {
  const present = new Set(inventory.files);
  for (const node of model.nodes) {
    if (node.kind !== 'file') continue;
    const identity = fileIdentity(model, node.fqn);
    if (!present.has(identity)) {
      throw new Error(
        `${side} inventory does not cover modelled file "${identity}"; the inventory must list every file the explorer models`,
      );
    }
  }
  return present;
}

function sorted(values: string[]): string[] {
  return [...new Set(values)].sort((left, right) => left.localeCompare(right));
}

/** Compile the deterministic drift between two explorers of the same workspace. */
export function diffArchitectureExplorers(
  before: ArchitectureExplorer,
  after: ArchitectureExplorer,
  options: ArchitectureDriftOptions = {},
): ArchitectureDrift {
  const beforeNodes = new Map(before.nodes.map((node) => [node.fqn, node] as const));
  const afterNodes = new Map(after.nodes.map((node) => [node.fqn, node] as const));

  const beforeInventory = options.beforeInventory;
  const afterInventory = options.afterInventory;
  if ((beforeInventory === undefined) !== (afterInventory === undefined)) {
    throw new Error('before and after inventories must be supplied together');
  }
  const beforePresent =
    beforeInventory === undefined ? null : inventorySet(before, beforeInventory, 'before');
  const afterPresent =
    afterInventory === undefined ? null : inventorySet(after, afterInventory, 'after');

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
  const lifecycleMoved: ArchitectureDriftFileMove[] = [];
  const lifecycleAdded: string[] = [];
  const lifecycleRemoved: string[] = [];
  const graphEntered: string[] = [];
  const graphLeft: string[] = [];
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
    if (beforePresent !== null && afterPresent !== null && from.kind === 'file') {
      const fromId = fileIdentity(before, from.fqn);
      const toId = fileIdentity(after, to.fqn);
      if (!afterPresent.has(fromId) && !beforePresent.has(toId)) {
        lifecycleMoved.push({ from: fromId, to: toId });
      } else {
        if (afterPresent.has(fromId)) graphLeft.push(fromId);
        else lifecycleRemoved.push(fromId);
        if (beforePresent.has(toId)) graphEntered.push(toId);
        else lifecycleAdded.push(toId);
      }
    }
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

  let files: ArchitectureDriftFileClassification | null = null;
  if (beforePresent !== null && afterPresent !== null) {
    for (const node of addedCandidates) {
      if (node.kind !== 'file' || movedAdded.has(node.fqn)) continue;
      const identity = fileIdentity(after, node.fqn);
      if (beforePresent.has(identity)) graphEntered.push(identity);
      else lifecycleAdded.push(identity);
    }
    for (const node of removedCandidates) {
      if (node.kind !== 'file' || movedRemoved.has(node.fqn)) continue;
      const identity = fileIdentity(before, node.fqn);
      if (afterPresent.has(identity)) graphLeft.push(identity);
      else lifecycleRemoved.push(identity);
    }
    files = {
      added: sorted(lifecycleAdded),
      removed: sorted(lifecycleRemoved),
      moved: [...lifecycleMoved].sort((left, right) =>
        `${left.from} -> ${left.to}`.localeCompare(`${right.from} -> ${right.to}`),
      ),
      graphEntered: sorted(graphEntered),
      graphLeft: sorted(graphLeft),
    };
  }

  return {
    version: '1.0',
    before: before.commit,
    after: after.commit,
    nodes: { added, removed, moved },
    relations: { added: relationsAdded, removed: relationsRemoved },
    files,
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
  const base =
    `Architecture drift: nodes +${String(summary.nodesAdded)} -${String(summary.nodesRemoved)} ` +
    `~${String(summary.nodesMoved)}, relations +${String(summary.relationsAdded)} ` +
    `-${String(summary.relationsRemoved)} (unchanged ${String(summary.unchangedNodes)} nodes / ` +
    `${String(summary.unchangedRelations)} relations)\n`;
  if (drift.files === null) return base;
  return (
    `${base}File lifecycle: +${String(drift.files.added.length)} -${String(drift.files.removed.length)} ` +
    `~${String(drift.files.moved.length)} (graph entered ${String(drift.files.graphEntered.length)} / ` +
    `left ${String(drift.files.graphLeft.length)})\n`
  );
}
