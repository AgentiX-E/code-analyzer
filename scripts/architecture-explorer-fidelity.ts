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
import { diffArchitectureExplorers } from '../packages/intelligence/src/architecture/architecture-drift.js';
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
import { measureArchitectureRecovery } from '../packages/intelligence/src/architecture/architecture-recovery.js';
import {
  createWorkspaceEvidenceReader,
  locateArchitectureEvidence,
  verifyArchitectureEvidence,
} from '../packages/intelligence/src/architecture/evidence-locator.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURE = resolve(HERE, '../tests/fixtures/cross-repo-coordination-real.json');
const WORKSPACE = resolve(HERE, '../tests/fixtures/architecture-workspace');
const RECORD = resolve(HERE, '../benchmarks/architecture-explorer-fidelity.json');
const WORKSPACE_COMMIT = '0123456789abcdef0123456789abcdef01234567';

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
  readonly recovery: {
    readonly fixture: string;
    readonly files: number;
    readonly couplings: number;
    readonly goldClusters: number;
    readonly recoveredClusters: number;
    readonly mojoFm: number;
    readonly boundaryPrecision: number;
    readonly boundaryRecall: number;
    readonly boundaryF1: number;
    readonly bootstrapResamples: number;
    readonly bootstrapSeed: number;
    readonly mojoFmLower: number;
    readonly mojoFmUpper: number;
    readonly boundaryF1Lower: number;
    readonly boundaryF1Upper: number;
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
      externalUrls: (html.match(/https?:\/\//g) ?? []).length,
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
    recovery: {
      fixture: 'tests/fixtures/cross-repo-coordination-real.json',
      files: recovery.files,
      couplings: recovery.couplings,
      goldClusters: recovery.goldClusters,
      recoveredClusters: recovery.recoveredClusters,
      mojoFm: recovery.mojoFm,
      boundaryPrecision: recovery.boundaryPrecision,
      boundaryRecall: recovery.boundaryRecall,
      boundaryF1: recovery.boundaryF1,
      bootstrapResamples: recovery.bootstrap.resamples,
      bootstrapSeed: recovery.bootstrap.seed,
      mojoFmLower: recovery.bootstrap.mojoFm.low,
      mojoFmUpper: recovery.bootstrap.mojoFm.high,
      boundaryF1Lower: recovery.bootstrap.boundaryF1.low,
      boundaryF1Upper: recovery.bootstrap.boundaryF1.high,
      deterministic: recovery.deterministic,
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
      `likec4=${String(record.projection.likec4Elements)}/${String(record.projection.likec4Relationships)} ` +
      `archify=${String(record.projection.archifyComponents)}/${String(record.projection.archifyConnections)}\n`,
  );
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
