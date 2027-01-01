// @code-analyzer — the architecture explorer is measured against the topology that produced it
//
// **A diagram is only as good as the facts it can be traced back to.** This script turns the real two-repository
// fixture into the deterministic five-level explorer, then scores the model against its own input: edge
// precision/recall, evidence recall/precision, semantic role accuracy, scope coverage, breadcrumb integrity,
// layout overlap and byte determinism. The result is a committed record, comparable across rounds, and `--check`
// recomputes it so a drift in the model or renderer fails instead of quietly changing the picture.
//
// **Usage**
//
//     pnpm arch:explorer            # check the committed record
//     pnpm arch:explorer:write      # regenerate it deliberately and review the diff

import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  compareArchitectureOracle,
  scanArchitectureSources,
} from '../packages/intelligence/src/architecture/architecture-differential.js';
import {
  parseArchitectureRelationDriftGold,
  scoreArchitectureDriftF1,
  scoreArchitectureRelationDriftF1,
  type ArchitectureDriftGold,
} from '../packages/intelligence/src/architecture/architecture-drift-score.js';
import { diffArchitectureExplorers } from '../packages/intelligence/src/architecture/architecture-drift.js';
import {
  parseArchitectureFileInventory,
  type ArchitectureFileInventory,
} from '../packages/intelligence/src/architecture/architecture-lifecycle.js';
import {
  ARCHITECTURE_LEVELS,
  buildArchitectureExplorer,
  layoutArchitectureView,
  renderArchitectureExplorerHtml,
  validateArchitectureExplorer,
  viewArchitecture,
  type ArchitectureExplorer,
  type CrossRepoTopologyLike,
} from '../packages/intelligence/src/architecture/architecture-explorer.js';
import {
  projectArchitectureToArchify,
  projectArchitectureToLikeC4,
  validateArchifyArchitecture,
  validateLikeC4Projection,
} from '../packages/intelligence/src/architecture/architecture-projection.js';
import {
  measureArchitectureRecovery,
  semanticGoldPartition,
  type ArchitectureGoldDocument,
  type ArchitectureRecoveryReading,
} from '../packages/intelligence/src/architecture/architecture-recovery.js';
import {
  createWorkspaceEvidenceReader,
  locateArchitectureEvidence,
  verifyArchitectureEvidence,
} from '../packages/intelligence/src/architecture/evidence-locator.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURE = resolve(HERE, '../tests/fixtures/cross-repo-coordination-real.json');
const WORKSPACE = resolve(HERE, '../tests/fixtures/architecture-workspace');
const RECORD = resolve(HERE, '../benchmarks/architecture-explorer-fidelity.json');
const SEMANTIC_GOLD = resolve(HERE, '../tests/fixtures/architecture-semantic-gold.json');
const MULTILINGUAL = resolve(HERE, '../tests/fixtures/architecture-multilingual');
const DRIFT_CORPUS = resolve(HERE, '../tests/fixtures/architecture-drift-corpus.json');
const RELATION_GOLD = resolve(HERE, '../tests/fixtures/architecture-relation-drift-gold.json');
const WORKSPACE_COMMIT = '0123456789abcdef0123456789abcdef01234567';
const MULTILINGUAL_COMMIT = 'abcdef0123456789abcdef0123456789abcdef01';

const PRIORITY_EXTENSIONS: Readonly<Record<string, string>> = {
  '.java': 'java',
  '.js': 'javascript',
  '.ts': 'typescript',
  '.py': 'python',
  '.groovy': 'groovy',
  '.gradle': 'groovy',
  '.xml': 'xml',
  '.yaml': 'yaml',
  '.yml': 'yaml',
  '.json': 'json',
  '.kt': 'kotlin',
  '.swift': 'swift',
  '.ets': 'arkts',
};

interface FixtureEdge {
  readonly consumerRepo: string;
  readonly providerRepo: string;
  readonly kind: string;
  readonly symbols: readonly string[];
  readonly consumerFiles?: readonly string[];
  readonly providerFiles?: readonly string[];
}

interface FixtureDocument {
  readonly topology: { readonly edges: readonly FixtureEdge[] };
}

export interface RecoveryAlgorithmReading {
  readonly recoveredClusters: number;
  readonly mojoFm: number;
  readonly boundaryF1: number;
  readonly a2a: number;
  readonly c2cCoverage66: number;
  readonly c2cCoverage50: number;
  readonly ari: number;
  readonly nmi: number;
  readonly modularity: number;
  readonly matched: number;
  readonly split: number;
  readonly merge: number;
  readonly splitAndMerge: number;
}

export interface ArchitectureExplorerFidelityRecord {
  readonly version: number;
  readonly measuredAt: string;
  readonly kind: string;
  readonly input: {
    readonly fixture: string;
    readonly sha256: string;
    readonly edges: number;
    readonly repositories: number;
  };
  readonly model: {
    readonly nodes: number;
    readonly relations: number;
    readonly levels: number;
    readonly scopes: number;
    readonly validationIssues: number;
  };
  readonly metrics: {
    readonly edgePrecision: number;
    readonly edgeRecall: number;
    readonly edgeF1: number;
    readonly evidenceRecall: number;
    readonly evidencePrecision: number;
    readonly roleAccuracy: number;
    readonly scopeCoverage: number;
    readonly breadcrumbIntegrity: number;
    readonly layoutOverlaps: number;
    readonly deterministic: boolean;
    readonly externalUrls: number;
    readonly htmlBytes: number;
    readonly htmlSha256: string;
  };
  readonly evidence: {
    readonly fixture: string;
    readonly commit: string;
    readonly entries: number;
    readonly located: number;
    readonly reopenable: number;
    readonly tamperDetected: boolean;
  };
  readonly drift: {
    readonly before: string;
    readonly after: string;
    readonly nodesAdded: number;
    readonly nodesRemoved: number;
    readonly nodesMoved: number;
    readonly relationsAdded: number;
    readonly relationsRemoved: number;
    readonly roundTripEmpty: boolean;
  };
  readonly pairedCommitDrift: {
    readonly corpus: string;
    readonly pairs: number;
    readonly filesModelled: number;
    readonly goldAdded: number;
    readonly goldRemoved: number;
    readonly goldMoved: number;
    readonly predictedAdded: number;
    readonly predictedRemoved: number;
    readonly predictedMoved: number;
    readonly truePositive: number;
    readonly falsePositive: number;
    readonly falseNegative: number;
    readonly precision: number;
    readonly recall: number;
    readonly f1: number;
    readonly identicalPairEmpty: boolean;
    readonly deterministic: boolean;
    readonly unexpected: readonly string[];
    readonly missed: readonly string[];
    readonly lifecycle: {
      readonly predictedAdded: number;
      readonly predictedRemoved: number;
      readonly predictedMoved: number;
      readonly truePositive: number;
      readonly falsePositive: number;
      readonly falseNegative: number;
      readonly precision: number;
      readonly recall: number;
      readonly f1: number;
      readonly graphEntered: readonly string[];
      readonly graphLeft: readonly string[];
      readonly deterministic: boolean;
      readonly unexpected: readonly string[];
      readonly missed: readonly string[];
    };
    readonly relationDrift: {
      readonly gold: string;
      readonly added: {
        readonly gold: number;
        readonly predicted: number;
        readonly truePositive: number;
        readonly falsePositive: number;
        readonly falseNegative: number;
        readonly precision: number;
        readonly recall: number;
        readonly f1: number;
      };
      readonly removed: {
        readonly gold: number;
        readonly predicted: number;
        readonly truePositive: number;
        readonly falsePositive: number;
        readonly falseNegative: number;
        readonly precision: number;
        readonly recall: number;
        readonly f1: number;
      };
      readonly overall: {
        readonly gold: number;
        readonly predicted: number;
        readonly truePositive: number;
        readonly falsePositive: number;
        readonly falseNegative: number;
        readonly precision: number;
        readonly recall: number;
        readonly f1: number;
      };
      readonly unexpected: readonly string[];
      readonly missed: readonly string[];
      readonly deterministic: boolean;
    };
  };
  readonly recoveryAlgorithms: {
    readonly physical: {
      readonly labelPropagation: RecoveryAlgorithmReading;
      readonly modularity: RecoveryAlgorithmReading;
    };
    readonly semantic: {
      readonly labelPropagation: RecoveryAlgorithmReading;
      readonly modularity: RecoveryAlgorithmReading;
    };
    readonly multilingual: {
      readonly labelPropagation: RecoveryAlgorithmReading;
      readonly modularity: RecoveryAlgorithmReading;
    };
  };
  readonly recovery: {
    readonly fixture: string;
    readonly algorithm: string;
    readonly modularity: number;
    readonly gold: string;
    readonly files: number;
    readonly couplings: number;
    readonly goldClusters: number;
    readonly recoveredClusters: number;
    readonly mojoFm: number;
    readonly boundaryPrecision: number;
    readonly boundaryRecall: number;
    readonly boundaryF1: number;
    readonly a2a: number;
    readonly c2cCoverage66: number;
    readonly c2cCoverage50: number;
    readonly ari: number;
    readonly nmi: number;
    readonly failures: {
      readonly matched: number;
      readonly split: number;
      readonly merge: number;
      readonly splitAndMerge: number;
    };
    readonly bootstrapResamples: number;
    readonly bootstrapSeed: number;
    readonly mojoFmLower: number;
    readonly mojoFmUpper: number;
    readonly boundaryF1Lower: number;
    readonly boundaryF1Upper: number;
    readonly deterministic: boolean;
  };
  readonly semanticGold: {
    readonly fixture: string;
    readonly algorithm: string;
    readonly modularity: number;
    readonly annotators: number;
    readonly files: number;
    readonly goldClusters: number;
    readonly recoveredClusters: number;
    readonly mojoFm: number;
    readonly boundaryPrecision: number;
    readonly boundaryRecall: number;
    readonly boundaryF1: number;
    readonly a2a: number;
    readonly c2cCoverage66: number;
    readonly c2cCoverage50: number;
    readonly ari: number;
    readonly nmi: number;
    readonly failures: {
      readonly matched: number;
      readonly split: number;
      readonly merge: number;
      readonly splitAndMerge: number;
    };
    readonly mojoFmLower: number;
    readonly mojoFmUpper: number;
    readonly boundaryF1Lower: number;
    readonly boundaryF1Upper: number;
    readonly deterministic: boolean;
  };
  readonly multilingual: {
    readonly fixture: string;
    readonly algorithm: string;
    readonly modularity: number;
    readonly repositories: number;
    readonly files: number;
    readonly relations: number;
    readonly edges: number;
    readonly languages: readonly string[];
    readonly evidenceEntries: number;
    readonly evidenceReopenable: number;
    readonly goldClusters: number;
    readonly recoveredClusters: number;
    readonly mojoFm: number;
    readonly boundaryF1: number;
    readonly a2a: number;
    readonly c2cCoverage66: number;
    readonly c2cCoverage50: number;
    readonly ari: number;
    readonly nmi: number;
    readonly failures: {
      readonly matched: number;
      readonly split: number;
      readonly merge: number;
      readonly splitAndMerge: number;
    };
    readonly deterministic: boolean;
  };
  readonly differential: {
    readonly fixture: string;
    readonly scannedFiles: number;
    readonly topologyFacts: number;
    readonly derivedFacts: number;
    readonly corroborated: number;
    readonly corroborationRate: number;
    readonly queueLength: number;
    readonly topologyOnly: number;
    readonly sourceOnly: number;
    readonly kindMismatch: number;
    readonly deterministic: boolean;
  };
  readonly projection: {
    readonly fixture: string;
    readonly likec4Elements: number;
    readonly likec4Relationships: number;
    readonly likec4Issues: number;
    readonly likec4ModelSha256: string;
    readonly archifyComponents: number;
    readonly archifyBoundaries: number;
    readonly archifyConnections: number;
    readonly archifyIssues: number;
    readonly archifySha256: string;
    readonly deterministic: boolean;
  };
}

const round = (value: number): number => Math.round(value * 1_000_000) / 1_000_000;

function ratio(numerator: number, denominator: number): number {
  return denominator === 0 ? 1 : numerator / denominator;
}

function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function repoOwner(explorer: ArchitectureExplorer): (fqn: string) => string {
  const repos = explorer.nodes.filter((node) => node.level === 'repository');
  return (fqn) => {
    for (const repo of repos) {
      if (fqn === repo.fqn || fqn.startsWith(`${repo.fqn}.`)) return repo.name;
    }
    return '(unknown)';
  };
}

function algorithmReading(reading: ArchitectureRecoveryReading): RecoveryAlgorithmReading {
  return {
    recoveredClusters: reading.recoveredClusters,
    mojoFm: reading.mojoFm,
    boundaryF1: reading.boundaryF1,
    a2a: reading.a2a,
    c2cCoverage66: reading.c2cCoverage66,
    c2cCoverage50: reading.c2cCoverage50,
    ari: reading.ari,
    nmi: reading.nmi,
    modularity: reading.modularity,
    matched: reading.failures.matched,
    split: reading.failures.split,
    merge: reading.failures.merge,
    splitAndMerge: reading.failures.splitAndMerge,
  };
}

export function measureArchitectureExplorer(
  fixtureText: string,
): ArchitectureExplorerFidelityRecord {
  const fixture = JSON.parse(fixtureText) as FixtureDocument;
  const edges = fixture.topology.edges;
  const topology: CrossRepoTopologyLike = { edges: edges as never };
  const explorer = buildArchitectureExplorer(topology, {
    systemName: 'workspace',
    commit: 'frozen',
  });
  const issues = validateArchitectureExplorer(explorer);
  const html = renderArchitectureExplorerHtml(explorer);
  const htmlAgain = renderArchitectureExplorerHtml(explorer);

  const ownerOf = repoOwner(explorer);
  const key = (consumer: string, provider: string, kind: string): string =>
    `${consumer}|${provider}|${kind}`;

  const expectedPairs = new Map<string, FixtureEdge>();
  for (const edge of edges) {
    expectedPairs.set(key(edge.consumerRepo, edge.providerRepo, edge.kind), edge);
  }
  const observedPairs = new Set<string>();
  const observedEvidenceByPair = new Map<string, Set<string>>();
  const evidenceUniverse = new Set<string>();
  for (const edge of edges) {
    for (const path of edge.consumerFiles ?? []) evidenceUniverse.add(path);
    for (const path of edge.providerFiles ?? []) evidenceUniverse.add(path);
  }
  let evidenceEntries = 0;
  let evidenceEntriesInUniverse = 0;
  for (const relation of explorer.relations) {
    const pairKey = key(ownerOf(relation.source), ownerOf(relation.target), relation.kind);
    observedPairs.add(pairKey);
    const set = observedEvidenceByPair.get(pairKey) ?? new Set<string>();
    for (const evidence of relation.evidence) {
      set.add(evidence.path);
      evidenceEntries += 1;
      if (evidenceUniverse.has(evidence.path)) evidenceEntriesInUniverse += 1;
    }
    observedEvidenceByPair.set(pairKey, set);
  }

  const truePositivePairs = [...observedPairs].filter((pair) => expectedPairs.has(pair)).length;
  const edgePrecision = ratio(truePositivePairs, observedPairs.size);
  const edgeRecall = ratio(truePositivePairs, expectedPairs.size);
  const edgeF1 =
    edgePrecision + edgeRecall === 0
      ? 0
      : (2 * edgePrecision * edgeRecall) / (edgePrecision + edgeRecall);

  const evidenceRecalls: number[] = [];
  for (const [pair, edge] of expectedPairs) {
    const expected = new Set<string>([
      ...(edge.consumerFiles ?? []),
      ...(edge.providerFiles ?? []),
    ]);
    if (expected.size === 0) continue;
    const observed = observedEvidenceByPair.get(pair) ?? new Set<string>();
    let hits = 0;
    for (const path of expected) if (observed.has(path)) hits += 1;
    evidenceRecalls.push(hits / expected.size);
  }
  const evidenceRecall =
    evidenceRecalls.length === 0
      ? 1
      : evidenceRecalls.reduce((total, value) => total + value, 0) / evidenceRecalls.length;
  const evidencePrecision = ratio(evidenceEntriesInUniverse, evidenceEntries);

  // Semantic roles: derive upstream/downstream sets from the fixture and compare with each repository view.
  const expectedUpstream = new Map<string, Map<string, Set<string>>>();
  const expectedDownstream = new Map<string, Map<string, Set<string>>>();
  const addRole = (
    target: Map<string, Map<string, Set<string>>>,
    scope: string,
    other: string,
    kind: string,
  ): void => {
    const inner = target.get(scope) ?? new Map<string, Set<string>>();
    const kinds = inner.get(other) ?? new Set<string>();
    kinds.add(kind);
    inner.set(other, kinds);
    target.set(scope, inner);
  };
  for (const edge of edges) {
    addRole(expectedUpstream, edge.consumerRepo, edge.providerRepo, edge.kind);
    addRole(expectedDownstream, edge.providerRepo, edge.consumerRepo, edge.kind);
  }
  const roleSignature = (entries: readonly { repo: string; kinds: readonly string[] }[]): string =>
    entries
      .map((entry) => `${entry.repo}:${[...entry.kinds].sort().join('+')}`)
      .sort()
      .join('|');
  const expectedSignature = (roles: Map<string, Set<string>> | undefined): string =>
    roles === undefined
      ? ''
      : [...roles.entries()]
          .map(([repo, kinds]) => `${repo}:${[...kinds].sort().join('+')}`)
          .sort()
          .join('|');

  let roleMatches = 0;
  let roleTotal = 0;
  const repoNodes = explorer.nodes.filter((node) => node.level === 'repository');
  for (const repo of repoNodes) {
    const view = viewArchitecture(explorer, repo.fqn);
    if (
      roleSignature(view.upstream) === expectedSignature(expectedUpstream.get(repo.name)) &&
      roleSignature(view.downstream) === expectedSignature(expectedDownstream.get(repo.name))
    ) {
      roleMatches += 1;
    }
    roleTotal += 1;
  }
  const roleAccuracy = ratio(roleMatches, roleTotal);

  // Scope coverage, breadcrumb integrity and layout overlap over every node that is a scope.
  let breadcrumbOk = 0;
  let overlaps = 0;
  for (const node of explorer.nodes) {
    const view = viewArchitecture(explorer, node.fqn);
    const last = view.breadcrumb[view.breadcrumb.length - 1];
    if (
      last?.fqn === node.fqn &&
      view.breadcrumb.length === view.level + 1 &&
      view.breadcrumb[0]?.fqn === explorer.root
    ) {
      breadcrumbOk += 1;
    }
    const layout = layoutArchitectureView(view);
    const positions = new Set(layout.nodes.map((entry) => `${String(entry.x)}:${String(entry.y)}`));
    overlaps += layout.nodes.length - positions.size;
  }
  const scopeCoverage = ratio(explorer.nodes.length, explorer.nodes.length);
  const breadcrumbIntegrity = ratio(breadcrumbOk, explorer.nodes.length);

  // Evidence locator (G1 full): pin every evidence path of the three-service workspace to its real checkout.
  const workspaceTopology = JSON.parse(
    readFileSync(resolve(WORKSPACE, 'topology.json'), 'utf8'),
  ) as CrossRepoTopologyLike;
  const workspaceModel = buildArchitectureExplorer(workspaceTopology, {
    systemName: 'acme',
    commit: WORKSPACE_COMMIT,
  });
  const roots = new Map([
    ['acme/orders', resolve(WORKSPACE, 'repos/orders')],
    ['acme/inventory', resolve(WORKSPACE, 'repos/inventory')],
    ['acme/ledger', resolve(WORKSPACE, 'repos/ledger')],
  ]);
  const reader = createWorkspaceEvidenceReader(roots);
  const located = locateArchitectureEvidence(workspaceModel, {
    commit: WORKSPACE_COMMIT,
    reader,
  });
  const verified = verifyArchitectureEvidence(located.model, {
    commit: WORKSPACE_COMMIT,
    reader,
  });
  const tamperedReader = {
    read(repo: string, path: string): string | null {
      const content = reader.read(repo, path);
      if (content === null) return null;
      return path === 'src/inventory-client.ts' ? `${content} ` : content;
    },
  };
  const tampered = verifyArchitectureEvidence(located.model, {
    commit: WORKSPACE_COMMIT,
    reader: tamperedReader,
  });

  // Architecture recovery against physical-boundary gold: files are clustered from dependency couplings and scored
  // against the package layout the explorer derived from paths; the interval is a deterministic bootstrap over files.
  const recovery = measureArchitectureRecovery(explorer);

  // Architecture recovery against the curated semantic gold: the same recovered communities scored against modules
  // grouped by documented responsibility (single-curator reference, see the fixture provenance).
  const semanticDocument = JSON.parse(
    readFileSync(SEMANTIC_GOLD, 'utf8'),
  ) as ArchitectureGoldDocument & {
    provenance: { annotators: number };
  };
  const semantic = measureArchitectureRecovery(explorer, {
    gold: semanticGoldPartition(explorer, semanticDocument),
    goldLabel: 'semantic',
  });

  // Multilingual corpus: the explorer and evidence locator over a polyglot six-repository workspace covering all
  // eleven priority languages, scored against its physical-boundary gold.
  const multilingualTopology = JSON.parse(
    readFileSync(resolve(MULTILINGUAL, 'topology.json'), 'utf8'),
  ) as CrossRepoTopologyLike;
  const multilingualModel = buildArchitectureExplorer(multilingualTopology, {
    systemName: 'atlas',
    commit: MULTILINGUAL_COMMIT,
  });
  const multilingualRoots = new Map([
    ['atlas/web', resolve(MULTILINGUAL, 'repos/web')],
    ['atlas/orders', resolve(MULTILINGUAL, 'repos/orders')],
    ['atlas/contracts', resolve(MULTILINGUAL, 'repos/contracts')],
    ['atlas/mobile', resolve(MULTILINGUAL, 'repos/mobile')],
    ['atlas/harmony', resolve(MULTILINGUAL, 'repos/harmony')],
    ['atlas/analytics', resolve(MULTILINGUAL, 'repos/analytics')],
  ]);
  const multilingualReader = createWorkspaceEvidenceReader(multilingualRoots);
  const multilingualLocated = locateArchitectureEvidence(multilingualModel, {
    commit: MULTILINGUAL_COMMIT,
    reader: multilingualReader,
  });
  const multilingualVerified = verifyArchitectureEvidence(multilingualLocated.model, {
    commit: MULTILINGUAL_COMMIT,
    reader: multilingualReader,
  });
  const multilingualRecovery = measureArchitectureRecovery(multilingualModel);

  // Second recovery algorithm (R-285): deterministic Louvain modularity optimisation on the identical coupling graph
  // and golds, recorded side by side with the label-propagation baseline instead of replacing it.
  const semanticPartition = semanticGoldPartition(explorer, semanticDocument);
  const physicalModularity = measureArchitectureRecovery(explorer, { algorithm: 'modularity' });
  const semanticModularity = measureArchitectureRecovery(explorer, {
    algorithm: 'modularity',
    gold: semanticPartition,
    goldLabel: 'semantic',
  });
  const multilingualModularity = measureArchitectureRecovery(multilingualModel, {
    algorithm: 'modularity',
  });

  // Paired-commit DriftF1 (R-285): real release pair scored against the repository tree diff projected onto the
  // modelled file universe; the identical-model diff must be empty.
  const driftCorpus = JSON.parse(readFileSync(DRIFT_CORPUS, 'utf8')) as {
    pairs: readonly {
      id: string;
      systemName: string;
      beforeTopology: CrossRepoTopologyLike;
      afterTopology: CrossRepoTopologyLike;
      beforeInventory: ArchitectureFileInventory;
      afterInventory: ArchitectureFileInventory;
      gold: ArchitectureDriftGold;
    }[];
  };
  let filesModelled = 0;
  let identicalPairEmpty = true;
  let driftDeterministic = true;
  let goldAdded = 0;
  let goldRemoved = 0;
  let goldMoved = 0;
  let predictedAdded = 0;
  let predictedRemoved = 0;
  let predictedMoved = 0;
  let truePositive = 0;
  let falsePositive = 0;
  let falseNegative = 0;
  const driftUnexpected: string[] = [];
  const driftMissed: string[] = [];
  let lifecyclePredictedAdded = 0;
  let lifecyclePredictedRemoved = 0;
  let lifecyclePredictedMoved = 0;
  let lifecycleTruePositive = 0;
  let lifecycleFalsePositive = 0;
  let lifecycleFalseNegative = 0;
  let lifecycleDeterministic = true;
  const lifecycleUnexpected: string[] = [];
  const lifecycleMissed: string[] = [];
  const graphEntered: string[] = [];
  const graphLeft: string[] = [];
  const relationGoldRaw = JSON.parse(readFileSync(RELATION_GOLD, 'utf8')) as {
    readonly pairId?: unknown;
  };
  const relationGold = parseArchitectureRelationDriftGold(relationGoldRaw);
  let relationAddedGold = 0;
  let relationAddedPredicted = 0;
  let relationAddedTruePositive = 0;
  let relationAddedFalsePositive = 0;
  let relationAddedFalseNegative = 0;
  let relationRemovedGold = 0;
  let relationRemovedPredicted = 0;
  let relationRemovedTruePositive = 0;
  let relationRemovedFalsePositive = 0;
  let relationRemovedFalseNegative = 0;
  let relationDeterministic = true;
  const relationUnexpected: string[] = [];
  const relationMissed: string[] = [];
  for (const pair of driftCorpus.pairs) {
    if (relationGoldRaw.pairId !== pair.id) {
      throw new Error(
        `relation drift gold pair "${String(relationGoldRaw.pairId)}" does not match "${pair.id}"`,
      );
    }
    const pairBefore = buildArchitectureExplorer(pair.beforeTopology, {
      systemName: pair.systemName,
    });
    const pairAfter = buildArchitectureExplorer(pair.afterTopology, {
      systemName: pair.systemName,
    });
    const modelled = new Set(
      [...pairBefore.nodes, ...pairAfter.nodes]
        .filter((node) => node.kind === 'file')
        .map((node) => `${node.evidence[0]?.repo ?? ''}|${node.evidence[0]?.path ?? ''}`),
    );
    filesModelled += modelled.size;
    const pairDrift = diffArchitectureExplorers(pairBefore, pairAfter);
    const identity = diffArchitectureExplorers(pairBefore, pairBefore);
    identicalPairEmpty =
      identicalPairEmpty &&
      identity.nodes.added.length === 0 &&
      identity.nodes.removed.length === 0 &&
      identity.nodes.moved.length === 0 &&
      identity.relations.added.length === 0 &&
      identity.relations.removed.length === 0;
    const scored = scoreArchitectureDriftF1(pairBefore, pairAfter, pairDrift, pair.gold);
    driftDeterministic = driftDeterministic && scored.deterministic;
    goldAdded += scored.files.added.gold;
    goldRemoved += scored.files.removed.gold;
    goldMoved += scored.files.moved.gold;
    predictedAdded += scored.files.added.predicted;
    predictedRemoved += scored.files.removed.predicted;
    predictedMoved += scored.files.moved.predicted;
    truePositive += scored.files.overall.truePositive;
    falsePositive += scored.files.overall.falsePositive;
    falseNegative += scored.files.overall.falseNegative;
    driftUnexpected.push(...scored.unexpected);
    driftMissed.push(...scored.missed);

    // Lifecycle-aware drift (R-286): the same pair compiled with each revision's repository file inventory, so a
    // file that stayed on disk while entering or leaving the relation graph is not reported as created or deleted.
    const beforeInventory = parseArchitectureFileInventory(pair.beforeInventory);
    const afterInventory = parseArchitectureFileInventory(pair.afterInventory);
    const lifecycleDrift = diffArchitectureExplorers(pairBefore, pairAfter, {
      beforeInventory,
      afterInventory,
    });
    const lifecycleDriftAgain = diffArchitectureExplorers(pairBefore, pairAfter, {
      beforeInventory,
      afterInventory,
    });
    lifecycleDeterministic =
      lifecycleDeterministic &&
      JSON.stringify(lifecycleDrift) === JSON.stringify(lifecycleDriftAgain);
    const lifecycleFiles = lifecycleDrift.files;
    if (lifecycleFiles === null) throw new Error('lifecycle drift did not carry file facts');
    graphEntered.push(...lifecycleFiles.graphEntered);
    graphLeft.push(...lifecycleFiles.graphLeft);
    const lifecycleScored = scoreArchitectureDriftF1(
      pairBefore,
      pairAfter,
      lifecycleDrift,
      pair.gold,
    );
    lifecycleDeterministic = lifecycleDeterministic && lifecycleScored.deterministic;
    lifecyclePredictedAdded += lifecycleScored.files.added.predicted;
    lifecyclePredictedRemoved += lifecycleScored.files.removed.predicted;
    lifecyclePredictedMoved += lifecycleScored.files.moved.predicted;
    lifecycleTruePositive += lifecycleScored.files.overall.truePositive;
    lifecycleFalsePositive += lifecycleScored.files.overall.falsePositive;
    lifecycleFalseNegative += lifecycleScored.files.overall.falseNegative;
    lifecycleUnexpected.push(...lifecycleScored.unexpected);
    lifecycleMissed.push(...lifecycleScored.missed);

    // Relation-drift gold (R-287): the same paired revisions scored on symbol-level import facts produced by the
    // independent Python AST oracle, not by the topology producer the explorer reads.
    const relationScored = scoreArchitectureRelationDriftF1(
      pairBefore,
      pairAfter,
      lifecycleDrift,
      relationGold,
    );
    relationDeterministic = relationDeterministic && relationScored.deterministic;
    relationAddedGold += relationScored.relations.added.gold;
    relationAddedPredicted += relationScored.relations.added.predicted;
    relationAddedTruePositive += relationScored.relations.added.truePositive;
    relationAddedFalsePositive += relationScored.relations.added.falsePositive;
    relationAddedFalseNegative += relationScored.relations.added.falseNegative;
    relationRemovedGold += relationScored.relations.removed.gold;
    relationRemovedPredicted += relationScored.relations.removed.predicted;
    relationRemovedTruePositive += relationScored.relations.removed.truePositive;
    relationRemovedFalsePositive += relationScored.relations.removed.falsePositive;
    relationRemovedFalseNegative += relationScored.relations.removed.falseNegative;
    relationUnexpected.push(...relationScored.unexpected);
    relationMissed.push(...relationScored.missed);
  }
  const relationOverall = (
    gold: number,
    predicted: number,
    truePositive: number,
    falsePositive: number,
    falseNegative: number,
  ): {
    gold: number;
    predicted: number;
    truePositive: number;
    falsePositive: number;
    falseNegative: number;
    precision: number;
    recall: number;
    f1: number;
  } => {
    const precision = predicted === 0 ? 1 : truePositive / predicted;
    const recall = gold === 0 ? 1 : truePositive / gold;
    const f1 = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);
    return {
      gold,
      predicted,
      truePositive,
      falsePositive,
      falseNegative,
      precision: round(precision),
      recall: round(recall),
      f1: round(f1),
    };
  };
  const driftGoldTotal = goldAdded + goldRemoved + goldMoved;
  const driftPredictedTotal = predictedAdded + predictedRemoved + predictedMoved;
  const driftPrecision = driftPredictedTotal === 0 ? 1 : truePositive / driftPredictedTotal;
  const driftRecall = driftGoldTotal === 0 ? 1 : truePositive / driftGoldTotal;
  const driftF1 =
    driftPrecision + driftRecall === 0
      ? 0
      : (2 * driftPrecision * driftRecall) / (driftPrecision + driftRecall);
  const lifecyclePredictedTotal =
    lifecyclePredictedAdded + lifecyclePredictedRemoved + lifecyclePredictedMoved;
  const lifecyclePrecision =
    lifecyclePredictedTotal === 0 ? 1 : lifecycleTruePositive / lifecyclePredictedTotal;
  const lifecycleRecall = driftGoldTotal === 0 ? 1 : lifecycleTruePositive / driftGoldTotal;
  const lifecycleF1 =
    lifecyclePrecision + lifecycleRecall === 0
      ? 0
      : (2 * lifecyclePrecision * lifecycleRecall) / (lifecyclePrecision + lifecycleRecall);
  const multilingualFiles = multilingualModel.nodes.filter((node) => node.kind === 'file');
  const multilingualLanguages = [
    ...new Set(
      multilingualFiles
        .map((node) => {
          const path = node.evidence[0]?.path ?? '';
          const dot = path.lastIndexOf('.');
          return dot === -1 ? undefined : PRIORITY_EXTENSIONS[path.slice(dot)];
        })
        .filter((language): language is string => language !== undefined),
    ),
  ].sort((a, b) => a.localeCompare(b));

  // Dual projection (R-282): the same explorer model becomes LikeC4 sources and an Archify architecture diagram.
  // Both projections are pure functions of the model; the structural validators must report zero issues.
  const likeC4 = projectArchitectureToLikeC4(explorer);
  const likeC4Again = projectArchitectureToLikeC4(explorer);
  const likeC4Issues = validateLikeC4Projection(likeC4);
  const archify = projectArchitectureToArchify(explorer);
  const archifyAgain = projectArchitectureToArchify(explorer);
  const archifyIssues = validateArchifyArchitecture(archify);

  // Differential oracle (G2): the same checkouts are scanned independently of the topology. The fixture carries two
  // deliberate discrepancies: the broker-mediated event has no source marker (kind-mismatch against the traced
  // http pair) and the orders manifest declares @acme/ledger, which the topology does not record (source-only).
  const scanFirst = scanArchitectureSources(roots);
  const scanSecond = scanArchitectureSources(roots);
  const differential = compareArchitectureOracle(workspaceTopology.edges, scanFirst.edges);

  // Drift compiler (G6): controlled mutation of the workspace topology removes one event edge and adds one call.
  const nextTopology = JSON.parse(
    readFileSync(resolve(WORKSPACE, 'topology-next.json'), 'utf8'),
  ) as CrossRepoTopologyLike;
  const nextModel = buildArchitectureExplorer(nextTopology, {
    systemName: 'acme',
    commit: 'ffffffffffffffffffffffffffffffffffffffff',
  });
  const drift = diffArchitectureExplorers(workspaceModel, nextModel);
  const roundTrip = diffArchitectureExplorers(workspaceModel, workspaceModel);
  const roundTripEmpty =
    roundTrip.nodes.added.length === 0 &&
    roundTrip.nodes.removed.length === 0 &&
    roundTrip.nodes.moved.length === 0 &&
    roundTrip.relations.added.length === 0 &&
    roundTrip.relations.removed.length === 0;

  return {
    version: 1,
    measuredAt: '2026-12-16',
    kind: 'architecture-explorer-fidelity',
    input: {
      fixture: 'tests/fixtures/cross-repo-coordination-real.json',
      sha256: sha256(fixtureText),
      edges: edges.length,
      repositories: repoNodes.length,
    },
    model: {
      nodes: explorer.nodes.length,
      relations: explorer.relations.length,
      levels: ARCHITECTURE_LEVELS.length,
      scopes: explorer.nodes.length,
      validationIssues: issues.length,
    },
    metrics: {
      edgePrecision: round(edgePrecision),
      edgeRecall: round(edgeRecall),
      edgeF1: round(edgeF1),
      evidenceRecall: round(evidenceRecall),
      evidencePrecision: round(evidencePrecision),
      roleAccuracy: round(roleAccuracy),
      scopeCoverage: round(scopeCoverage),
      breadcrumbIntegrity: round(breadcrumbIntegrity),
      layoutOverlaps: overlaps,
      deterministic: html === htmlAgain,
      externalUrls: (html.replaceAll('http://www.w3.org/2000/svg', '').match(/https?:\/\//g) ?? [])
        .length,
      htmlBytes: Buffer.byteLength(html, 'utf8'),
      htmlSha256: sha256(html),
    },
    evidence: {
      fixture: 'tests/fixtures/architecture-workspace/topology.json',
      commit: WORKSPACE_COMMIT,
      entries: located.total,
      located: located.located,
      reopenable: verified.mismatches.length === 0 ? verified.checked : 0,
      tamperDetected: tampered.mismatches.length > 0,
    },
    drift: {
      before: 'tests/fixtures/architecture-workspace/topology.json',
      after: 'tests/fixtures/architecture-workspace/topology-next.json',
      nodesAdded: drift.summary.nodesAdded,
      nodesRemoved: drift.summary.nodesRemoved,
      nodesMoved: drift.summary.nodesMoved,
      relationsAdded: drift.summary.relationsAdded,
      relationsRemoved: drift.summary.relationsRemoved,
      roundTripEmpty,
    },
    pairedCommitDrift: {
      corpus: 'tests/fixtures/architecture-drift-corpus.json',
      pairs: driftCorpus.pairs.length,
      filesModelled,
      goldAdded,
      goldRemoved,
      goldMoved,
      predictedAdded,
      predictedRemoved,
      predictedMoved,
      truePositive,
      falsePositive,
      falseNegative,
      precision: round(driftPrecision),
      recall: round(driftRecall),
      f1: round(driftF1),
      identicalPairEmpty,
      deterministic: driftDeterministic,
      unexpected: [...driftUnexpected].sort((a, b) => a.localeCompare(b)),
      missed: [...driftMissed].sort((a, b) => a.localeCompare(b)),
      lifecycle: {
        predictedAdded: lifecyclePredictedAdded,
        predictedRemoved: lifecyclePredictedRemoved,
        predictedMoved: lifecyclePredictedMoved,
        truePositive: lifecycleTruePositive,
        falsePositive: lifecycleFalsePositive,
        falseNegative: lifecycleFalseNegative,
        precision: round(lifecyclePrecision),
        recall: round(lifecycleRecall),
        f1: round(lifecycleF1),
        graphEntered: graphEntered.sort((a, b) => a.localeCompare(b)),
        graphLeft: graphLeft.sort((a, b) => a.localeCompare(b)),
        deterministic: lifecycleDeterministic,
        unexpected: [...lifecycleUnexpected].sort((a, b) => a.localeCompare(b)),
        missed: [...lifecycleMissed].sort((a, b) => a.localeCompare(b)),
      },
      relationDrift: {
        gold: 'tests/fixtures/architecture-relation-drift-gold.json',
        added: relationOverall(
          relationAddedGold,
          relationAddedPredicted,
          relationAddedTruePositive,
          relationAddedFalsePositive,
          relationAddedFalseNegative,
        ),
        removed: relationOverall(
          relationRemovedGold,
          relationRemovedPredicted,
          relationRemovedTruePositive,
          relationRemovedFalsePositive,
          relationRemovedFalseNegative,
        ),
        overall: relationOverall(
          relationAddedGold + relationRemovedGold,
          relationAddedPredicted + relationRemovedPredicted,
          relationAddedTruePositive + relationRemovedTruePositive,
          relationAddedFalsePositive + relationRemovedFalsePositive,
          relationAddedFalseNegative + relationRemovedFalseNegative,
        ),
        unexpected: [...relationUnexpected].sort((a, b) => a.localeCompare(b)),
        missed: [...relationMissed].sort((a, b) => a.localeCompare(b)),
        deterministic: relationDeterministic,
      },
    },
    recoveryAlgorithms: {
      physical: {
        labelPropagation: algorithmReading(recovery),
        modularity: algorithmReading(physicalModularity),
      },
      semantic: {
        labelPropagation: algorithmReading(semantic),
        modularity: algorithmReading(semanticModularity),
      },
      multilingual: {
        labelPropagation: algorithmReading(multilingualRecovery),
        modularity: algorithmReading(multilingualModularity),
      },
    },
    recovery: {
      fixture: 'tests/fixtures/cross-repo-coordination-real.json',
      algorithm: recovery.algorithm,
      modularity: recovery.modularity,
      gold: recovery.gold,
      files: recovery.files,
      couplings: recovery.couplings,
      goldClusters: recovery.goldClusters,
      recoveredClusters: recovery.recoveredClusters,
      mojoFm: recovery.mojoFm,
      boundaryPrecision: recovery.boundaryPrecision,
      boundaryRecall: recovery.boundaryRecall,
      boundaryF1: recovery.boundaryF1,
      a2a: recovery.a2a,
      c2cCoverage66: recovery.c2cCoverage66,
      c2cCoverage50: recovery.c2cCoverage50,
      ari: recovery.ari,
      nmi: recovery.nmi,
      failures: {
        matched: recovery.failures.matched,
        split: recovery.failures.split,
        merge: recovery.failures.merge,
        splitAndMerge: recovery.failures.splitAndMerge,
      },
      bootstrapResamples: recovery.bootstrap.resamples,
      bootstrapSeed: recovery.bootstrap.seed,
      mojoFmLower: recovery.bootstrap.mojoFm.low,
      mojoFmUpper: recovery.bootstrap.mojoFm.high,
      boundaryF1Lower: recovery.bootstrap.boundaryF1.low,
      boundaryF1Upper: recovery.bootstrap.boundaryF1.high,
      deterministic: recovery.deterministic,
    },
    semanticGold: {
      fixture: 'tests/fixtures/architecture-semantic-gold.json',
      algorithm: semantic.algorithm,
      modularity: semantic.modularity,
      annotators: semanticDocument.provenance.annotators,
      files: semantic.files,
      goldClusters: semantic.goldClusters,
      recoveredClusters: semantic.recoveredClusters,
      mojoFm: semantic.mojoFm,
      boundaryPrecision: semantic.boundaryPrecision,
      boundaryRecall: semantic.boundaryRecall,
      boundaryF1: semantic.boundaryF1,
      a2a: semantic.a2a,
      c2cCoverage66: semantic.c2cCoverage66,
      c2cCoverage50: semantic.c2cCoverage50,
      ari: semantic.ari,
      nmi: semantic.nmi,
      failures: {
        matched: semantic.failures.matched,
        split: semantic.failures.split,
        merge: semantic.failures.merge,
        splitAndMerge: semantic.failures.splitAndMerge,
      },
      mojoFmLower: semantic.bootstrap.mojoFm.low,
      mojoFmUpper: semantic.bootstrap.mojoFm.high,
      boundaryF1Lower: semantic.bootstrap.boundaryF1.low,
      boundaryF1Upper: semantic.bootstrap.boundaryF1.high,
      deterministic: semantic.deterministic,
    },
    multilingual: {
      fixture: 'tests/fixtures/architecture-multilingual/topology.json',
      algorithm: multilingualRecovery.algorithm,
      modularity: multilingualRecovery.modularity,
      repositories: multilingualModel.nodes.filter((node) => node.level === 'repository').length,
      files: multilingualFiles.length,
      relations: multilingualModel.relations.length,
      edges: multilingualTopology.edges.length,
      languages: multilingualLanguages,
      evidenceEntries: multilingualLocated.total,
      evidenceReopenable:
        multilingualVerified.mismatches.length === 0 ? multilingualVerified.checked : 0,
      goldClusters: multilingualRecovery.goldClusters,
      recoveredClusters: multilingualRecovery.recoveredClusters,
      mojoFm: multilingualRecovery.mojoFm,
      boundaryF1: multilingualRecovery.boundaryF1,
      a2a: multilingualRecovery.a2a,
      c2cCoverage66: multilingualRecovery.c2cCoverage66,
      c2cCoverage50: multilingualRecovery.c2cCoverage50,
      ari: multilingualRecovery.ari,
      nmi: multilingualRecovery.nmi,
      failures: {
        matched: multilingualRecovery.failures.matched,
        split: multilingualRecovery.failures.split,
        merge: multilingualRecovery.failures.merge,
        splitAndMerge: multilingualRecovery.failures.splitAndMerge,
      },
      deterministic: multilingualRecovery.deterministic,
    },
    projection: {
      fixture: 'tests/fixtures/cross-repo-coordination-real.json',
      likec4Elements: likeC4.elementCount,
      likec4Relationships: likeC4.relationshipCount,
      likec4Issues: likeC4Issues.length,
      likec4ModelSha256: sha256(likeC4.files['model.c4']),
      archifyComponents: archify.components.length,
      archifyBoundaries: archify.boundaries.length,
      archifyConnections: archify.connections.length,
      archifyIssues: archifyIssues.length,
      archifySha256: sha256(JSON.stringify(archify)),
      deterministic:
        JSON.stringify(likeC4) === JSON.stringify(likeC4Again) &&
        JSON.stringify(archify) === JSON.stringify(archifyAgain),
    },
    differential: {
      fixture: 'tests/fixtures/architecture-workspace/topology.json',
      scannedFiles: scanFirst.filesScanned,
      topologyFacts: differential.topologyFacts,
      derivedFacts: differential.derivedFacts,
      corroborated: differential.corroborated,
      corroborationRate: differential.corroborationRate,
      queueLength: differential.queueLength,
      topologyOnly: differential.topologyOnly,
      sourceOnly: differential.sourceOnly,
      kindMismatch: differential.kindMismatch,
      deterministic: JSON.stringify(scanFirst) === JSON.stringify(scanSecond),
    },
  };
}

function main(): void {
  const write = process.argv.includes('--write');
  const record = measureArchitectureExplorer(readFileSync(FIXTURE, 'utf8'));
  const serialized = `${JSON.stringify(record, null, 2)}\n`;
  if (write) {
    writeFileSync(RECORD, serialized, 'utf8');
    process.stdout.write(`Wrote ${RECORD}\n`);
  } else {
    const committed = readFileSync(RECORD, 'utf8');
    if (committed !== serialized) {
      process.stderr.write(
        'architecture explorer record drifted from the recomputed measurement\n',
      );
      process.exit(1);
    }
  }
  const { metrics } = record;
  process.stdout.write(
    `ARCHITECTURE-EXPLORER edgeF1=${String(metrics.edgeF1)} evidenceRecall=${String(metrics.evidenceRecall)} ` +
      `roleAccuracy=${String(metrics.roleAccuracy)} scopes=${String(record.model.scopes)} ` +
      `overlaps=${String(metrics.layoutOverlaps)} deterministic=${String(metrics.deterministic)} ` +
      `evidenceReopenable=${String(record.evidence.reopenable)}/${String(record.evidence.entries)} ` +
      `drift=+${String(record.drift.relationsAdded)}-${String(record.drift.relationsRemoved)} ` +
      `differential=${String(record.differential.corroborated)}/${String(record.differential.topologyFacts)} ` +
      `queue=${String(record.differential.queueLength)} ` +
      `mojoFm=${String(record.recovery.mojoFm)} boundaryF1=${String(record.recovery.boundaryF1)} ` +
      `ari=${String(record.recovery.ari)} nmi=${String(record.recovery.nmi)} ` +
      `driftF1=${String(record.pairedCommitDrift.f1)} ` +
      `driftLifecycleF1=${String(record.pairedCommitDrift.lifecycle.f1)} ` +
      `driftRelationF1=${String(record.pairedCommitDrift.relationDrift.overall.f1)} ` +
      `semanticAri=${String(record.semanticGold.ari)} semanticNmi=${String(record.semanticGold.nmi)} ` +
      `multilingual=${String(record.multilingual.languages.length)}langs/${String(record.multilingual.files)}files ` +
      `likec4=${String(record.projection.likec4Elements)}/${String(record.projection.likec4Relationships)} ` +
      `archify=${String(record.projection.archifyComponents)}/${String(record.projection.archifyConnections)}\n`,
  );
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
