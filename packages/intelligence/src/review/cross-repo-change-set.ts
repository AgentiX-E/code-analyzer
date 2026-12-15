// @code-analyzer/intelligence — Cross-repository change-set coordination (R-273)
//
// **The story.** A change set spans repositories: a provider pull request edits a shared contract and a consumer
// pull request touches the importing file in another repository, while downstream services depend on both. A
// single-repository reviewer sees one patch; this module traverses a supplied consumer -> provider topology,
// reports each pull request's blast radius with hop-decayed confidence, and emits the cross-repository conflicts
// with one notification per author.
//
// **What it borrows.** The reverse consumer discovery and per-hop confidence decay follow the cross-repository
// dependency graph described by the agentic contract-testing literature (consumer -> provider edges, configurable
// depth, per-hop decay, monotone max composition). CodeRabbit's multi-repo analysis / blast-radius map and
// Greptile's codebase graph are the product references: changed components, downstream consumers, and evidence
// per relationship, without inventing edges that the topology does not contain. The change-set conflict rules are
// deterministic and zero-model-call; semantic intent classification remains a later, measured lane.

import { declarationsOf, parsePrFilePatches } from './pr-coordination.js';

import type {
  CrossRepoAnalysisOptions,
  CrossRepoConflictFinding,
  CrossRepoConflictKind,
  CrossRepoCoordinationReport,
  CrossRepoDependencyEdge,
  CrossRepoDependencyKind,
  CrossRepoImpactHop,
  CrossRepoNotification,
  CrossRepoTopology,
  GraphEdge,
  GraphNode,
  PrBlastRadius,
  PrRef,
  PullRequestChange,
} from '@code-analyzer/shared';

const DEFAULT_MAX_DEPTH = 3;
const DEFAULT_DECAY = 0.7;
const CRITICAL_SCORE = 0.9;
const CRITICAL_PATH_SCORE = 0.65;

/** Minimal read surface of a graph store, so the adapter does not depend on a concrete storage class. */
export interface CrossRepoGraphReader {
  getAllNodes(): readonly GraphNode[];
  getAllEdges(): readonly GraphEdge[];
}

function normalizePath(path: string): string {
  return path.replace(/^\.\//, '').replace(/\\/g, '/');
}

function repoKey(repo: string): string {
  return repo.toLowerCase();
}

function roundScore(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/**
 * Build a consumer -> provider topology from a workspace graph.
 *
 * Cross-repository import edges run `provider file -> consumer file` in this repository's graph convention
 * (`source` is the imported file, `target` the importer), so the adapter flips them into `consumerRepo ->
 * providerRepo`. Only `IMPORTS` and `CALLS` edges crossing project ids are read; a namespace import (`*`) falls
 * back to the provider node name so a real edge is never dropped silently.
 */
export function buildCrossRepoTopologyFromGraph(reader: CrossRepoGraphReader): CrossRepoTopology {
  const nodes = new Map<number, GraphNode>();
  for (const node of reader.getAllNodes()) nodes.set(node.id, node);

  const grouped = new Map<
    string,
    {
      consumerRepo: string;
      providerRepo: string;
      kind: CrossRepoDependencyKind;
      symbols: Set<string>;
      consumerFiles: Set<string>;
      providerFiles: Set<string>;
    }
  >();

  for (const edge of reader.getAllEdges()) {
    if (edge.type !== 'IMPORTS' && edge.type !== 'CALLS') continue;
    const provider = nodes.get(edge.sourceId);
    const consumer = nodes.get(edge.targetId);
    if (provider === undefined || consumer === undefined) continue;
    if (repoKey(provider.projectId) === repoKey(consumer.projectId)) continue;

    const kind: CrossRepoDependencyKind = edge.type === 'IMPORTS' ? 'import' : 'call';
    const rawImported = edge.properties['importedSymbols'];
    const imported = Array.isArray(rawImported)
      ? rawImported.filter(
          (value): value is string =>
            typeof value === 'string' && value.length > 0 && value !== '*',
        )
      : [];
    const symbols = imported.length > 0 ? imported : [provider.name];
    const consumerFile = consumer.filePath === null ? '' : normalizePath(consumer.filePath);
    const providerFile = provider.filePath === null ? '' : normalizePath(provider.filePath);
    const key = `${repoKey(consumer.projectId)}\u0000${repoKey(provider.projectId)}\u0000${kind}\u0000${consumerFile}\u0000${providerFile}`;
    let group = grouped.get(key);
    if (group === undefined) {
      group = {
        consumerRepo: consumer.projectId,
        providerRepo: provider.projectId,
        kind,
        symbols: new Set(),
        consumerFiles: new Set(),
        providerFiles: new Set(),
      };
      grouped.set(key, group);
    }
    for (const symbol of symbols) group.symbols.add(symbol);
    if (consumerFile.length > 0) group.consumerFiles.add(consumerFile);
    if (providerFile.length > 0) group.providerFiles.add(providerFile);
  }

  const edges: CrossRepoDependencyEdge[] = [...grouped.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([, group]) => ({
      consumerRepo: group.consumerRepo,
      providerRepo: group.providerRepo,
      kind: group.kind,
      symbols: [...group.symbols].sort(),
      consumerFiles: [...group.consumerFiles].sort(),
      providerFiles: [...group.providerFiles].sort(),
    }));

  return { edges };
}

interface PreparedChange {
  readonly ref: PrRef;
  readonly repoKey: string;
  readonly files: ReadonlySet<string>;
  readonly changedIdentifiers: ReadonlySet<string>;
  readonly addedDeclarations: ReadonlySet<string>;
  readonly removedDeclarations: ReadonlySet<string>;
  readonly addedSymbols: ReadonlySet<string>;
  readonly removedSymbols: ReadonlySet<string>;
  readonly modifiedSymbols: ReadonlySet<string>;
  readonly declarationChanges: ReadonlySet<string>;
  readonly changedUniverse: ReadonlySet<string>;
}

function prepareChange(change: PullRequestChange): PreparedChange {
  const parsed = parsePrFilePatches(change.files);
  const addedDeclarations = new Set(parsed.flatMap((file) => [...file.addedDeclarations]));
  const removedDeclarations = new Set(
    parsed.flatMap((file) => file.removed.flatMap((line) => declarationsOf(line))),
  );
  const removedSymbols = new Set(
    [...removedDeclarations].filter((name) => !addedDeclarations.has(name)),
  );
  const addedSymbols = new Set(
    [...addedDeclarations].filter((name) => !removedDeclarations.has(name)),
  );
  const modifiedSymbols = new Set(
    [...removedDeclarations].filter((name) => addedDeclarations.has(name)),
  );
  const declarationChanges = new Set([...addedDeclarations, ...removedDeclarations]);
  const changedIdentifiers = new Set(
    parsed
      .flatMap((file) => [...file.added.map((entry) => entry.text), ...file.removed])
      .flatMap((line) => line.match(/[A-Za-z_$][\w$]*/g) ?? [])
      .map((identifier) => identifier.toLowerCase()),
  );
  const changedUniverse = new Set([...changedIdentifiers, ...declarationChanges]);
  return {
    ref: {
      repo: change.repo,
      number: change.number,
      title: change.title,
      author: change.author,
    },
    repoKey: repoKey(change.repo),
    files: new Set(change.files.map((file) => normalizePath(file.path))),
    changedIdentifiers,
    addedDeclarations,
    removedDeclarations,
    addedSymbols,
    removedSymbols,
    modifiedSymbols,
    declarationChanges,
    changedUniverse,
  };
}

interface PreparedEdge {
  readonly consumerDisplay: string;
  readonly providerDisplay: string;
  readonly consumerKey: string;
  readonly providerKey: string;
  readonly kind: CrossRepoDependencyKind;
  readonly symbols: readonly string[];
  readonly consumerFiles: readonly string[];
  readonly providerFiles: readonly string[];
}

interface TopologyIndex {
  readonly edges: readonly PreparedEdge[];
  readonly byProvider: ReadonlyMap<string, readonly PreparedEdge[]>;
}

function prepareTopology(topology: CrossRepoTopology): TopologyIndex {
  const displayByKey = new Map<string, string>();
  const remember = (repo: string): string => {
    const key = repoKey(repo);
    if (!displayByKey.has(key)) displayByKey.set(key, repo);
    return displayByKey.get(key)!;
  };
  const edges: PreparedEdge[] = topology.edges.map((edge) => ({
    consumerDisplay: remember(edge.consumerRepo),
    providerDisplay: remember(edge.providerRepo),
    consumerKey: repoKey(edge.consumerRepo),
    providerKey: repoKey(edge.providerRepo),
    kind: edge.kind,
    symbols: [...new Set(edge.symbols)].sort(),
    consumerFiles: [...new Set((edge.consumerFiles ?? []).map(normalizePath))].sort(),
    providerFiles: [...new Set((edge.providerFiles ?? []).map(normalizePath))].sort(),
  }));
  const byProvider = new Map<string, PreparedEdge[]>();
  for (const edge of edges) {
    const list = byProvider.get(edge.providerKey);
    if (list === undefined) byProvider.set(edge.providerKey, [edge]);
    else list.push(edge);
  }
  const edgeKey = (edge: PreparedEdge): string =>
    `${edge.consumerKey}\u0000${edge.providerKey}\u0000${edge.kind}\u0000${edge.symbols.join(',')}`;
  for (const list of byProvider.values()) list.sort((a, b) => edgeKey(a).localeCompare(edgeKey(b)));
  return { edges, byProvider };
}

interface ContractTouch {
  readonly edge: PreparedEdge;
  readonly symbols: readonly string[];
  readonly baseScore: number;
  readonly breaking: boolean;
}

function symbolBase(
  prepared: PreparedChange,
  symbol: string,
): { score: number; breaking: boolean } {
  const lower = symbol.toLowerCase();
  if (prepared.removedSymbols.has(lower)) return { score: 1, breaking: true };
  if (prepared.modifiedSymbols.has(lower)) return { score: 0.95, breaking: true };
  if (prepared.addedSymbols.has(lower)) return { score: 0.85, breaking: false };
  return { score: 0.75, breaking: false };
}

function providerTouches(prepared: PreparedChange, topology: TopologyIndex): ContractTouch[] {
  const edges = topology.byProvider.get(prepared.repoKey) ?? [];
  const touches: ContractTouch[] = [];
  for (const edge of edges) {
    const matched = edge.symbols.filter((symbol) =>
      prepared.changedUniverse.has(symbol.toLowerCase()),
    );
    if (matched.length === 0) continue;
    let baseScore = 0;
    let breaking = false;
    for (const symbol of matched) {
      const base = symbolBase(prepared, symbol);
      if (base.score > baseScore) baseScore = base.score;
      breaking = breaking || base.breaking;
    }
    touches.push({ edge, symbols: matched, baseScore, breaking });
  }
  return touches;
}

function consumerMatches(
  prepared: PreparedChange,
  touch: ContractTouch,
): { readonly files: readonly string[]; readonly symbols: readonly string[] } | null {
  if (prepared.repoKey !== touch.edge.consumerKey) return null;
  const files = touch.edge.consumerFiles.filter((file) => prepared.files.has(file));
  const symbols = touch.edge.symbols.filter((symbol) =>
    prepared.changedIdentifiers.has(symbol.toLowerCase()),
  );
  if (files.length === 0 && symbols.length === 0) return null;
  return { files, symbols };
}

function severityOfScore(score: number): 'critical' | 'high' | 'none' {
  if (score <= 0) return 'none';
  return score >= CRITICAL_SCORE ? 'critical' : 'high';
}

interface BlastOutcome {
  readonly radius: PrBlastRadius;
  readonly affectedKeys: ReadonlySet<string>;
}

function computeBlastRadius(
  prepared: PreparedChange,
  touches: readonly ContractTouch[],
  topology: TopologyIndex,
  options: { readonly maxDepth: number; readonly decay: number },
): BlastOutcome {
  const sourceKey = prepared.repoKey;
  const direct = new Map<
    string,
    { repo: string; score: number; symbols: Set<string>; chain: readonly string[] }
  >();

  for (const touch of touches) {
    const consumerKey = touch.edge.consumerKey;
    if (consumerKey === sourceKey) continue;
    const existing = direct.get(consumerKey);
    if (existing === undefined) {
      direct.set(consumerKey, {
        repo: touch.edge.consumerDisplay,
        score: touch.baseScore,
        symbols: new Set(touch.symbols),
        chain: [prepared.ref.repo, touch.edge.consumerDisplay],
      });
    } else if (touch.baseScore > existing.score) {
      existing.score = touch.baseScore;
      existing.symbols = new Set(touch.symbols);
    } else if (touch.baseScore === existing.score) {
      for (const symbol of touch.symbols) existing.symbols.add(symbol);
    }
  }

  const best = new Map<string, CrossRepoImpactHop & { readonly key: string }>();
  let frontier: (CrossRepoImpactHop & { readonly key: string })[] = [];
  const directKeys = [...direct.keys()].sort();
  for (const key of directKeys) {
    const seed = direct.get(key)!;
    const hop = {
      key,
      repo: seed.repo,
      depth: 1,
      viaSymbols: [...seed.symbols].sort(),
      score: roundScore(seed.score),
      chain: seed.chain,
    };
    best.set(key, hop);
    frontier.push(hop);
  }

  const directImpact = [...best.values()].sort((a, b) => a.key.localeCompare(b.key));
  const transitiveImpact: (CrossRepoImpactHop & { readonly key: string })[] = [];
  for (let depth = 2; depth <= options.maxDepth; depth += 1) {
    if (frontier.length === 0) break;
    const candidates = new Map<string, CrossRepoImpactHop & { readonly key: string }>();
    for (const hop of frontier) {
      const edges = topology.byProvider.get(hop.key) ?? [];
      for (const edge of edges) {
        if (edge.consumerKey === sourceKey || best.has(edge.consumerKey)) continue;
        const candidate = {
          key: edge.consumerKey,
          repo: edge.consumerDisplay,
          depth,
          viaSymbols: edge.symbols,
          score: roundScore(hop.score * options.decay),
          chain: [...hop.chain, edge.consumerDisplay],
        };
        const existing = candidates.get(edge.consumerKey);
        if (existing === undefined || candidate.score > existing.score) {
          candidates.set(edge.consumerKey, candidate);
        }
      }
    }
    frontier = [];
    for (const key of [...candidates.keys()].sort()) {
      const hop = candidates.get(key)!;
      best.set(key, hop);
      frontier.push(hop);
      transitiveImpact.push(hop);
    }
  }

  const allHops = [...directImpact, ...transitiveImpact].sort(
    (a, b) => a.depth - b.depth || a.key.localeCompare(b.key),
  );
  const maxScore = allHops.reduce((max, hop) => Math.max(max, hop.score), 0);
  const propagated = new Set<string>();
  for (const hop of allHops) for (const symbol of hop.viaSymbols) propagated.add(symbol);
  const changedSymbols = new Map<string, string>();
  for (const touch of touches) {
    for (const symbol of touch.symbols) changedSymbols.set(symbol.toLowerCase(), symbol);
  }
  for (const symbol of prepared.declarationChanges) {
    if (!changedSymbols.has(symbol)) changedSymbols.set(symbol, symbol);
  }
  const criticalPaths = allHops
    .filter((hop) => hop.score >= CRITICAL_PATH_SCORE)
    .map((hop) => hop.chain);
  const affectedKeys = new Set(allHops.map((hop) => hop.key));

  const radius: PrBlastRadius = {
    pr: prepared.ref,
    changedSymbols: [...changedSymbols.values()].sort(),
    propagatedSymbols: [...propagated].sort(),
    directImpact: directImpact.map(stripKey),
    transitiveImpact: transitiveImpact.map(stripKey),
    totalAffected: allHops.length,
    severity: severityOfScore(maxScore),
    criticalPaths,
  };
  return { radius, affectedKeys };
}

function stripKey(hop: CrossRepoImpactHop & { readonly key: string }): CrossRepoImpactHop {
  return {
    repo: hop.repo,
    depth: hop.depth,
    viaSymbols: hop.viaSymbols,
    score: hop.score,
    chain: hop.chain,
  };
}

const ACTION_BY_KIND: Record<CrossRepoConflictKind, string> = {
  mutual_dependency_cycle:
    'Land the two contract changes in a coordinated order and keep both repositories on a compatible intermediate revision.',
  contract_break_race:
    'Merge the provider contract change with the consumer update in one coordinated rollout or keep the old contract until consumers migrate.',
  competing_contract_change:
    'Agree on one owner for the shared declaration and land it once before updating either consumer.',
  blast_radius_overlap:
    'Review the shared downstream repositories together and sequence the two pull requests so their combined impact is tested.',
};

const KIND_PRIORITY: Record<CrossRepoConflictKind, number> = {
  mutual_dependency_cycle: 4,
  contract_break_race: 3,
  competing_contract_change: 2,
  blast_radius_overlap: 1,
};

interface PairSignal {
  readonly kind: CrossRepoConflictKind;
  readonly severity: 'critical' | 'high' | 'medium' | 'low';
  readonly confidence: number;
  readonly evidence: string[];
  readonly symbols: Set<string>;
  readonly repos: Set<string>;
}

function repoLabel(ref: PrRef): string {
  return `${ref.repo}#${ref.number}`;
}

function pairKey(left: PrRef, right: PrRef, tail = ''): string {
  const encode = (ref: PrRef): string =>
    `${repoKey(ref.repo)}\u0000${String(ref.number).padStart(8, '0')}`;
  return `${encode(left)}\u0000${encode(right)}\u0000${tail}`;
}

function canonicalPair(a: PairInput, b: PairInput): readonly [PairInput, PairInput] {
  const keyA = `${a.prep.repoKey}\u0000${String(a.prep.ref.number).padStart(8, '0')}`;
  const keyB = `${b.prep.repoKey}\u0000${String(b.prep.ref.number).padStart(8, '0')}`;
  return keyA <= keyB ? [a, b] : [b, a];
}

interface PairInput {
  readonly prep: PreparedChange;
  readonly touches: readonly ContractTouch[];
  readonly blast: BlastOutcome;
}

function compareCrossRepoPair(
  a: PairInput,
  b: PairInput,
): { readonly signal: PairSignal; readonly confidence: number } | null {
  const signals: PairSignal[] = [];

  // 1. Mutual dependency cycle: both pull requests touch contracts the other repository consumes.
  const forward = a.touches.filter((touch) => touch.edge.consumerKey === b.prep.repoKey);
  const backward = b.touches.filter((touch) => touch.edge.consumerKey === a.prep.repoKey);
  if (forward.length > 0 && backward.length > 0) {
    const symbols = new Set<string>();
    const evidence: string[] = [];
    let breaking = false;
    for (const touch of forward) {
      for (const symbol of touch.symbols) symbols.add(symbol);
      evidence.push(
        `${repoLabel(a.prep.ref)} edits ${touch.symbols.join(', ')} consumed by ${b.prep.ref.repo} over ${touch.edge.kind}`,
      );
      breaking = breaking || touch.breaking;
    }
    for (const touch of backward) {
      for (const symbol of touch.symbols) symbols.add(symbol);
      evidence.push(
        `${repoLabel(b.prep.ref)} edits ${touch.symbols.join(', ')} consumed by ${a.prep.ref.repo} over ${touch.edge.kind}`,
      );
      breaking = breaking || touch.breaking;
    }
    signals.push({
      kind: 'mutual_dependency_cycle',
      severity: breaking ? 'critical' : 'high',
      confidence: 0.9,
      evidence,
      symbols,
      repos: new Set([a.prep.ref.repo, b.prep.ref.repo]),
    });
  }

  // 2. Contract break race: the provider pull request edits a contract a concurrent consumer PR touches.
  const raceEvidence: string[] = [];
  const raceSymbols = new Set<string>();
  let raceBreaking = false;
  for (const [provider, consumer] of [
    [a, b],
    [b, a],
  ] as const) {
    for (const touch of provider.touches) {
      const affinity = consumerMatches(consumer.prep, touch);
      if (affinity === null) continue;
      raceBreaking = raceBreaking || touch.breaking;
      for (const symbol of touch.symbols) raceSymbols.add(symbol);
      raceEvidence.push(
        `${repoLabel(provider.prep.ref)} edits ${touch.symbols.join(', ')} consumed by ${consumer.prep.ref.repo} over ${touch.edge.kind} (${touch.edge.providerFiles.join(', ') || 'provider file'} -> ${touch.edge.consumerFiles.join(', ') || 'consumer file'})`,
      );
      raceEvidence.push(
        `${repoLabel(consumer.prep.ref)} touches ${affinity.files.join(', ') || `consumer symbol(s) ${affinity.symbols.join(', ')}`}`,
      );
    }
  }
  if (raceEvidence.length > 0) {
    signals.push({
      kind: 'contract_break_race',
      severity: raceBreaking ? 'critical' : 'high',
      confidence: 0.85,
      evidence: raceEvidence,
      symbols: raceSymbols,
      repos: new Set([a.prep.ref.repo, b.prep.ref.repo]),
    });
  }

  // 3. Competing contract change: both repositories change the same declaration name.
  const sharedDeclarations = [...a.prep.declarationChanges]
    .filter((name) => b.prep.declarationChanges.has(name))
    .sort();
  if (sharedDeclarations.length > 0) {
    signals.push({
      kind: 'competing_contract_change',
      severity: 'high',
      confidence: 0.85,
      evidence: [`both pull requests change declarations: ${sharedDeclarations.join(', ')}`],
      symbols: new Set(sharedDeclarations),
      repos: new Set([a.prep.ref.repo, b.prep.ref.repo]),
    });
  }

  // 4. Blast-radius overlap: the two pull requests reach the same downstream repository or one reaches the other.
  const sharedAffected = [...a.blast.affectedKeys]
    .filter((key) => b.blast.affectedKeys.has(key))
    .sort();
  const aReachesB = a.blast.affectedKeys.has(b.prep.repoKey);
  const bReachesA = b.blast.affectedKeys.has(a.prep.repoKey);
  if (sharedAffected.length > 0 || aReachesB || bReachesA) {
    const affected = new Set<string>(sharedAffected);
    if (aReachesB) affected.add(b.prep.repoKey);
    if (bReachesA) affected.add(a.prep.repoKey);
    const evidence: string[] = [];
    if (sharedAffected.length > 0) {
      evidence.push(
        `both pull requests reach shared downstream repositories: ${sharedAffected.join(', ')}`,
      );
    }
    if (aReachesB) evidence.push(`${repoLabel(a.prep.ref)} reaches ${b.prep.ref.repo}`);
    if (bReachesA) evidence.push(`${repoLabel(b.prep.ref)} reaches ${a.prep.ref.repo}`);
    signals.push({
      kind: 'blast_radius_overlap',
      severity: 'medium',
      confidence: 0.8,
      evidence,
      symbols: new Set(),
      repos: affected,
    });
  }

  if (signals.length === 0) return null;
  const strongest = [...signals].sort(
    (left, right) => KIND_PRIORITY[right.kind] - KIND_PRIORITY[left.kind],
  )[0]!;
  const confidence =
    strongest.kind === 'contract_break_race' && strongest.severity === 'critical'
      ? 0.95
      : strongest.confidence;
  return { signal: strongest, confidence };
}

/**
 * Analyse cross-repository concurrent pull requests against a dependency topology.
 *
 * Blast radius is computed per pull request with per-hop decay and monotone max composition; conflicts are
 * detected deterministically over the topology and the parsed patches. Pairs in the same repository are skipped
 * with a reason because same-repository coordination is `detectCrossPrConflicts`'s job.
 */
export function analyzeCrossRepoChangeSet(
  changes: readonly PullRequestChange[],
  topology: CrossRepoTopology,
  options: CrossRepoAnalysisOptions = {},
): CrossRepoCoordinationReport {
  const maxDepth = options.maxDepth ?? DEFAULT_MAX_DEPTH;
  const decay = options.decay ?? DEFAULT_DECAY;
  const index = prepareTopology(topology);
  const prepared = changes.map(prepareChange);
  const inputs: PairInput[] = prepared.map((prep) => {
    const touches = providerTouches(prep, index);
    const blast = computeBlastRadius(prep, touches, index, { maxDepth, decay });
    return { prep, touches, blast };
  });

  const conflicts: CrossRepoConflictFinding[] = [];
  const skippedPairs: { prA: PrRef; prB: PrRef; reason: string }[] = [];
  let checkedPairs = 0;

  for (let i = 0; i < inputs.length; i += 1) {
    for (let j = i + 1; j < inputs.length; j += 1) {
      const [inputLeft, inputRight] = canonicalPair(inputs[i]!, inputs[j]!);
      const left = inputLeft.prep;
      const right = inputRight.prep;
      if (left.repoKey === right.repoKey) {
        skippedPairs.push({
          prA: left.ref,
          prB: right.ref,
          reason: left.ref.number === right.ref.number ? 'same pull request' : 'same repository',
        });
        continue;
      }
      checkedPairs += 1;
      const compared = compareCrossRepoPair(inputLeft, inputRight);
      if (compared === null) continue;
      const { signal, confidence } = compared;
      const [prA, prB] = [left.ref, right.ref];
      conflicts.push({
        prA,
        prB,
        kind: signal.kind,
        severity: signal.severity,
        confidence,
        evidence: signal.evidence,
        repos: [...signal.repos].sort(),
        symbols: [...signal.symbols].sort(),
        summary: `${repoLabel(prA)} (@${prA.author}) and ${repoLabel(prB)} (@${prB.author}) collide as ${signal.kind}.`,
        suggestedAction: ACTION_BY_KIND[signal.kind],
      });
    }
  }

  conflicts.sort((a, b) => pairKey(a.prA, a.prB).localeCompare(pairKey(b.prA, b.prB)));
  skippedPairs.sort((a, b) =>
    pairKey(a.prA, a.prB, a.reason).localeCompare(pairKey(b.prA, b.prB, b.reason)),
  );

  const notifications: CrossRepoNotification[] = [];
  for (const conflict of conflicts) {
    for (const [recipientPr, counterpart] of [
      [conflict.prA, conflict.prB],
      [conflict.prB, conflict.prA],
    ] as const) {
      notifications.push({
        recipient: recipientPr.author,
        recipientPr,
        counterpart,
        kind: conflict.kind,
        severity: conflict.severity,
        message:
          `@${recipientPr.author}: your PR ${repoLabel(recipientPr)} conflicts with ` +
          `${repoLabel(counterpart)} by @${counterpart.author} (${conflict.kind}). ${conflict.suggestedAction}`,
        evidence: conflict.evidence,
        suggestedAction: conflict.suggestedAction,
      });
    }
  }

  const blastRadii = inputs
    .map((input) => input.blast.radius)
    .sort((a, b) =>
      `${repoKey(a.pr.repo)}\u0000${String(a.pr.number).padStart(8, '0')}`.localeCompare(
        `${repoKey(b.pr.repo)}\u0000${String(b.pr.number).padStart(8, '0')}`,
      ),
    );

  return { blastRadii, conflicts, notifications, checkedPairs, skippedPairs };
}
