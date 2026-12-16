// @code-analyzer/intelligence — paired-commit DriftF1 scoring (R-285, G6)
//
// **The story.** A reviewer has two real commits of a workspace and wants to know whether the drift compiler's
// added/removed/moved file facts match what actually changed. This module scores a compiled drift document against
// an independent gold fact set expressed in the same file identities (`repository|path`) the explorer uses.
//
// **Why the gold is independent.** For real commits the gold is the repository tree diff: a path present only after
// the change is an added file, a path present only before is removed, and an identical-content path relocation with
// the same basename is a move (the only move shape the conservative compiler pairs). The gold never reads the
// explorer or the compiler output, so a disagreement is a real compiler error rather than a tautology.
//
// **Scope.** The explorer models the files that participate in cross-repository relations. The gold is projected
// onto that modelled file universe (before ∪ after file identities), so files the explorer never claims to model do
// not count as misses. A modelled file that still exists in the repository but left the relation graph shows up as a
// compiler false positive, which is honest: the drift compiler compares models, not repositories.

import { ARCHITECTURE_RELATION_LABELS } from './architecture-explorer.js';
import { fileIdentity } from './architecture-recovery.js';

import type { ArchitectureDrift, ArchitectureDriftRelationRef } from './architecture-drift.js';
import type {
  ArchitectureExplorer,
  ArchitectureNode,
  ArchitectureRelation,
} from './architecture-explorer.js';
import type { CrossRepoDependencyKind } from '@code-analyzer/shared';

/** One file-move fact in the gold set: both sides are `repository|path` identities. */
export interface ArchitectureDriftMoveFact {
  readonly from: string;
  readonly to: string;
}

/** Independent gold file-drift facts for a paired-commit evaluation. */
export interface ArchitectureDriftGold {
  readonly added: readonly string[];
  readonly removed: readonly string[];
  readonly moved?: readonly ArchitectureDriftMoveFact[];
}

/** Precision/recall/F1 for one drift operation (added, removed or moved). */
export interface ArchitectureDriftOperationScore {
  readonly gold: number;
  readonly predicted: number;
  readonly truePositive: number;
  readonly falsePositive: number;
  readonly falseNegative: number;
  readonly precision: number;
  readonly recall: number;
  readonly f1: number;
}

/** File-level DriftF1 reading for one paired-commit evaluation. */
export interface ArchitectureDriftF1Reading {
  readonly files: {
    readonly added: ArchitectureDriftOperationScore;
    readonly removed: ArchitectureDriftOperationScore;
    readonly moved: ArchitectureDriftOperationScore;
    readonly overall: ArchitectureDriftOperationScore;
  };
  readonly unexpected: readonly string[];
  readonly missed: readonly string[];
  readonly deterministic: boolean;
}

interface FileFacts {
  readonly added: readonly string[];
  readonly removed: readonly string[];
  readonly moved: readonly string[];
}

function fileNodesByFqn(model: ArchitectureExplorer): Map<string, ArchitectureNode> {
  return new Map(model.nodes.map((node) => [node.fqn, node] as const));
}

function uniqueFileNode(
  model: ArchitectureExplorer,
  parent: string,
  name: string,
): ArchitectureNode | undefined {
  const matches = model.nodes.filter(
    (node) => node.kind === 'file' && node.parent === parent && node.name === name,
  );
  return matches.length === 1 ? matches[0] : undefined;
}

/** File-level facts reported by a compiled drift document, resolved back to `repository|path` identities. */
export function fileDriftFacts(
  before: ArchitectureExplorer,
  after: ArchitectureExplorer,
  drift: ArchitectureDrift,
): FileFacts {
  if (drift.files !== null) {
    return {
      added: [...drift.files.added].sort((a, b) => a.localeCompare(b)),
      removed: [...drift.files.removed].sort((a, b) => a.localeCompare(b)),
      moved: drift.files.moved
        .map((move) => `${move.from} -> ${move.to}`)
        .sort((a, b) => a.localeCompare(b)),
    };
  }
  const beforeNodes = fileNodesByFqn(before);
  const afterNodes = fileNodesByFqn(after);
  const added: string[] = [];
  for (const node of drift.nodes.added) {
    if (node.kind !== 'file') continue;
    const target = afterNodes.get(node.fqn);
    if (target !== undefined) added.push(fileIdentity(after, target.fqn));
  }
  const removed: string[] = [];
  for (const node of drift.nodes.removed) {
    if (node.kind !== 'file') continue;
    const source = beforeNodes.get(node.fqn);
    if (source !== undefined) removed.push(fileIdentity(before, source.fqn));
  }
  const moved: string[] = [];
  for (const move of drift.nodes.moved) {
    if (move.kind !== 'file') continue;
    const source = uniqueFileNode(before, move.from, move.name);
    const target = uniqueFileNode(after, move.to, move.name);
    if (source === undefined || target === undefined) continue;
    moved.push(`${fileIdentity(before, source.fqn)} -> ${fileIdentity(after, target.fqn)}`);
  }
  return {
    added: added.sort((a, b) => a.localeCompare(b)),
    removed: removed.sort((a, b) => a.localeCompare(b)),
    moved: moved.sort((a, b) => a.localeCompare(b)),
  };
}

function scoreSets(
  gold: ReadonlySet<string>,
  predicted: ReadonlySet<string>,
): {
  score: ArchitectureDriftOperationScore;
  unexpected: string[];
  missed: string[];
} {
  let truePositive = 0;
  const unexpected: string[] = [];
  for (const fact of predicted) {
    if (gold.has(fact)) truePositive += 1;
    else unexpected.push(fact);
  }
  const missed: string[] = [];
  for (const fact of gold) if (!predicted.has(fact)) missed.push(fact);
  const falsePositive = unexpected.length;
  const falseNegative = missed.length;
  const precision = predicted.size === 0 ? 1 : truePositive / predicted.size;
  const recall = gold.size === 0 ? 1 : truePositive / gold.size;
  const f1 = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);
  return {
    score: {
      gold: gold.size,
      predicted: predicted.size,
      truePositive,
      falsePositive,
      falseNegative,
      precision,
      recall,
      f1,
    },
    unexpected: unexpected.sort((a, b) => a.localeCompare(b)),
    missed: missed.sort((a, b) => a.localeCompare(b)),
  };
}

function moveKeys(moved: readonly ArchitectureDriftMoveFact[]): string[] {
  return moved.map((move) => `${move.from} -> ${move.to}`);
}

function scoreOnce(
  before: ArchitectureExplorer,
  after: ArchitectureExplorer,
  drift: ArchitectureDrift,
  gold: ArchitectureDriftGold,
): Omit<ArchitectureDriftF1Reading, 'deterministic'> {
  const predicted = fileDriftFacts(before, after, drift);
  const added = scoreSets(new Set(gold.added), new Set(predicted.added));
  const removed = scoreSets(new Set(gold.removed), new Set(predicted.removed));
  const moved = scoreSets(new Set(moveKeys(gold.moved ?? [])), new Set(predicted.moved));
  const truePositive =
    added.score.truePositive + removed.score.truePositive + moved.score.truePositive;
  const falsePositive =
    added.score.falsePositive + removed.score.falsePositive + moved.score.falsePositive;
  const falseNegative =
    added.score.falseNegative + removed.score.falseNegative + moved.score.falseNegative;
  const goldTotal = added.score.gold + removed.score.gold + moved.score.gold;
  const predictedTotal = added.score.predicted + removed.score.predicted + moved.score.predicted;
  const precision = predictedTotal === 0 ? 1 : truePositive / predictedTotal;
  const recall = goldTotal === 0 ? 1 : truePositive / goldTotal;
  const f1 = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);
  return {
    files: {
      added: added.score,
      removed: removed.score,
      moved: moved.score,
      overall: {
        gold: goldTotal,
        predicted: predictedTotal,
        truePositive,
        falsePositive,
        falseNegative,
        precision,
        recall,
        f1,
      },
    },
    unexpected: [
      ...added.unexpected.map((fact) => `added:${fact}`),
      ...removed.unexpected.map((fact) => `removed:${fact}`),
      ...moved.unexpected.map((fact) => `moved:${fact}`),
    ],
    missed: [
      ...added.missed.map((fact) => `added:${fact}`),
      ...removed.missed.map((fact) => `removed:${fact}`),
      ...moved.missed.map((fact) => `moved:${fact}`),
    ],
  };
}

/**
 * Score a compiled drift document against independent gold file facts. Both empty on an operation is exact
 * agreement (precision, recall and F1 of 1); one empty and the other not is a full miss (F1 of 0).
 */
export function scoreArchitectureDriftF1(
  before: ArchitectureExplorer,
  after: ArchitectureExplorer,
  drift: ArchitectureDrift,
  gold: ArchitectureDriftGold,
): ArchitectureDriftF1Reading {
  const first = scoreOnce(before, after, drift, gold);
  const second = scoreOnce(before, after, drift, gold);
  return {
    files: first.files,
    unexpected: first.unexpected,
    missed: first.missed,
    deterministic: JSON.stringify(first) === JSON.stringify(second),
  };
}

/** One independent relation fact: a consumer symbol importing a provider symbol from one source file to another. */
export interface ArchitectureRelationFact {
  readonly consumerRepo: string;
  readonly consumerPath: string;
  readonly providerRepo: string;
  readonly providerPath: string;
  readonly symbol: string;
  readonly kind: CrossRepoDependencyKind;
}

/** Independent gold relation sets for a paired-commit evaluation (both revisions, never the drift output). */
export interface ArchitectureRelationDriftGold {
  readonly before: readonly ArchitectureRelationFact[];
  readonly after: readonly ArchitectureRelationFact[];
}

/** Relation-level DriftF1 reading for one paired-commit evaluation. */
export interface ArchitectureRelationDriftF1Reading {
  readonly relations: {
    readonly added: ArchitectureDriftOperationScore;
    readonly removed: ArchitectureDriftOperationScore;
    readonly overall: ArchitectureDriftOperationScore;
  };
  readonly unexpected: readonly string[];
  readonly missed: readonly string[];
  readonly deterministic: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requiredFactString(record: Record<string, unknown>, key: string, where: string): string {
  const value = record[key];
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`${where}: "${key}" must be a non-empty string`);
  }
  return value;
}

function validateFactPath(path: string, key: string, where: string): void {
  if (
    path.startsWith('/') ||
    path.includes('\\') ||
    path.split('/').some((segment) => segment === '' || segment === '.' || segment === '..')
  ) {
    throw new Error(`${where}: "${key}" must be a normalized repository-relative path`);
  }
}

function parseRelationFact(raw: unknown, where: string): ArchitectureRelationFact {
  if (!isRecord(raw)) throw new Error(`${where}: must be an object`);
  const consumerRepo = requiredFactString(raw, 'consumerRepo', where);
  const consumerPath = requiredFactString(raw, 'consumerPath', where);
  const providerRepo = requiredFactString(raw, 'providerRepo', where);
  const providerPath = requiredFactString(raw, 'providerPath', where);
  const symbol = requiredFactString(raw, 'symbol', where);
  const kind = requiredFactString(raw, 'kind', where);
  if (!Object.hasOwn(ARCHITECTURE_RELATION_LABELS, kind)) {
    throw new Error(`${where}: "kind" must be a declared relation kind`);
  }
  validateFactPath(consumerPath, 'consumerPath', where);
  validateFactPath(providerPath, 'providerPath', where);
  return {
    consumerRepo,
    consumerPath,
    providerRepo,
    providerPath,
    symbol,
    kind: kind as CrossRepoDependencyKind,
  };
}

/** Parse a stored relation-drift gold document fail-closed with named refusals. */
export function parseArchitectureRelationDriftGold(value: unknown): ArchitectureRelationDriftGold {
  if (!isRecord(value)) throw new Error('relation drift gold must be an object');
  if (value['version'] !== '1.0') throw new Error('relation drift gold version must be "1.0"');
  const parseSide = (side: 'before' | 'after'): ArchitectureRelationFact[] => {
    const raw = value[side];
    if (!Array.isArray(raw)) throw new Error(`relation drift gold "${side}" must be an array`);
    const facts = raw.map((entry, index) =>
      parseRelationFact(entry, `relation drift gold ${side}[${String(index)}]`),
    );
    const seen = new Set<string>();
    for (const fact of facts) {
      const key = relationFactKey(fact);
      if (seen.has(key)) throw new Error(`relation drift gold ${side}: duplicate fact "${key}"`);
      seen.add(key);
    }
    return facts;
  };
  return { before: parseSide('before'), after: parseSide('after') };
}

/** Stable identity of one relation fact, carrying every field that makes it a distinct dependency. */
export function relationFactKey(fact: ArchitectureRelationFact): string {
  return [
    fact.consumerRepo,
    fact.consumerPath,
    fact.providerRepo,
    fact.providerPath,
    fact.symbol,
    fact.kind,
  ].join('|');
}

function repositoryNameFor(repos: ReadonlyMap<string, string>, fqn: string): string | null {
  let best: string | null = null;
  for (const prefix of repos.keys()) {
    if (fqn.startsWith(`${prefix}.`) && (best === null || prefix.length > best.length))
      best = prefix;
  }
  return best === null ? null : (repos.get(best) as string);
}

function relationFactOf(
  relation: ArchitectureRelation,
  repos: ReadonlyMap<string, string>,
): ArchitectureRelationFact | null {
  const consumerRepo = repositoryNameFor(repos, relation.source);
  const providerRepo = repositoryNameFor(repos, relation.target);
  const symbol = relation.symbols[0];
  if (consumerRepo === null || providerRepo === null || symbol === undefined) return null;
  const consumer = relation.evidence.find((entry) => entry.repo === consumerRepo);
  const provider = relation.evidence.find((entry) => entry.repo === providerRepo);
  if (consumer === undefined || provider === undefined) return null;
  return {
    consumerRepo,
    consumerPath: consumer.path,
    providerRepo,
    providerPath: provider.path,
    symbol,
    kind: relation.kind,
  };
}

function relationRefFacts(
  model: ArchitectureExplorer,
  refs: readonly ArchitectureDriftRelationRef[],
): string[] {
  const byId = new Map(model.relations.map((relation) => [relation.id, relation] as const));
  const repos = new Map(
    model.nodes
      .filter((node) => node.level === 'repository')
      .map((node) => [node.fqn, node.name] as const),
  );
  const facts: string[] = [];
  for (const ref of refs) {
    const relation = byId.get(ref.id);
    if (relation === undefined) continue;
    const fact = relationFactOf(relation, repos);
    if (fact === null) continue;
    facts.push(relationFactKey(fact));
  }
  return facts;
}

function scoreRelationsOnce(
  before: ArchitectureExplorer,
  after: ArchitectureExplorer,
  drift: ArchitectureDrift,
  gold: ArchitectureRelationDriftGold,
): Omit<ArchitectureRelationDriftF1Reading, 'deterministic'> {
  const goldBefore = new Set(gold.before.map(relationFactKey));
  const goldAfter = new Set(gold.after.map(relationFactKey));
  const goldAdded = new Set([...goldAfter].filter((fact) => !goldBefore.has(fact)));
  const goldRemoved = new Set([...goldBefore].filter((fact) => !goldAfter.has(fact)));
  const predictedAdded = new Set(relationRefFacts(after, drift.relations.added));
  const predictedRemoved = new Set(relationRefFacts(before, drift.relations.removed));
  const added = scoreSets(goldAdded, predictedAdded);
  const removed = scoreSets(goldRemoved, predictedRemoved);
  const goldTotal = added.score.gold + removed.score.gold;
  const predictedTotal = added.score.predicted + removed.score.predicted;
  const truePositive = added.score.truePositive + removed.score.truePositive;
  const falsePositive = added.score.falsePositive + removed.score.falsePositive;
  const falseNegative = added.score.falseNegative + removed.score.falseNegative;
  const precision = predictedTotal === 0 ? 1 : truePositive / predictedTotal;
  const recall = goldTotal === 0 ? 1 : truePositive / goldTotal;
  const f1 = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);
  return {
    relations: {
      added: added.score,
      removed: removed.score,
      overall: {
        gold: goldTotal,
        predicted: predictedTotal,
        truePositive,
        falsePositive,
        falseNegative,
        precision,
        recall,
        f1,
      },
    },
    unexpected: [
      ...added.unexpected.map((fact) => `added:${fact}`),
      ...removed.unexpected.map((fact) => `removed:${fact}`),
    ],
    missed: [
      ...added.missed.map((fact) => `added:${fact}`),
      ...removed.missed.map((fact) => `removed:${fact}`),
    ],
  };
}

/**
 * Score a compiled drift document's relation changes against an independent symbol-level gold. Both sides are
 * reduced to the same fact identity (consumer repo/path, provider repo/path, symbol, kind), so a model-space
 * artefact such as a module-level symbol is an honest false positive instead of a silent match.
 */
export function scoreArchitectureRelationDriftF1(
  before: ArchitectureExplorer,
  after: ArchitectureExplorer,
  drift: ArchitectureDrift,
  gold: ArchitectureRelationDriftGold,
): ArchitectureRelationDriftF1Reading {
  const first = scoreRelationsOnce(before, after, drift, gold);
  const second = scoreRelationsOnce(before, after, drift, gold);
  return {
    relations: first.relations,
    unexpected: first.unexpected,
    missed: first.missed,
    deterministic: JSON.stringify(first) === JSON.stringify(second),
  };
}
