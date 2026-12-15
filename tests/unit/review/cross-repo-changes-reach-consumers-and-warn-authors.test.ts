// Cross-repository change-set coordination: a provider pull request and a consumer pull request in
// another repository are analysed against a real dependency topology.
//
// The real-corpus case reads two merged pull requests from pallets/flask (#5499, Josecespedesant)
// and pallets/werkzeug (#3341, davidism), plus the 49 file-level import edges extracted from the
// released 3.0.3 checkouts (BSD-3-Clause, SHAs in the fixture provenance). The synthetic cases
// cover propagation depth/decay, all four conflict kinds, priorities, skips and malformed topology.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  analyzeCrossRepoChangeSet,
  buildCrossRepoTopologyFromGraph,
} from '@code-analyzer/intelligence';

import type {
  CrossRepoDependencyEdge,
  CrossRepoTopology,
  GraphEdge,
  GraphNode,
  PullRequestChange,
} from '@code-analyzer/shared';

interface Fixture {
  readonly provenance: {
    readonly license: string;
    readonly topology: { readonly edgeCount: number };
  };
  readonly pullRequests: readonly PullRequestChange[];
  readonly topology: CrossRepoTopology;
}

const fixture = JSON.parse(
  readFileSync(
    resolve(process.cwd(), 'tests', 'fixtures', 'cross-repo-coordination-real.json'),
    'utf8',
  ),
) as Fixture;

function change(
  repo: string,
  number: number,
  author: string,
  files: { path: string; patch: string }[],
): PullRequestChange {
  return {
    repo,
    number,
    title: `Change ${number}`,
    author,
    baseRef: 'main',
    headRef: `pr-${number}`,
    files,
  };
}

function file(path: string, lines: readonly string[]): { path: string; patch: string } {
  return { path, patch: lines.join('\n') };
}

function edge(overrides: Partial<CrossRepoDependencyEdge>): CrossRepoDependencyEdge {
  return {
    consumerRepo: 'acme/consumer',
    providerRepo: 'acme/provider',
    kind: 'import',
    symbols: ['api'],
    ...overrides,
  };
}

function node(id: number, projectId: string, name: string, filePath: string | null): GraphNode {
  return {
    id,
    projectId,
    name,
    filePath,
    label: 'File',
  } as unknown as GraphNode;
}

function graphEdge(
  sourceId: number,
  targetId: number,
  type: string,
  properties: Record<string, unknown> = {},
): GraphEdge {
  return {
    id: sourceId * 10 + targetId,
    projectId: 'edge-project',
    sourceId,
    targetId,
    type,
    properties,
  } as unknown as GraphEdge;
}

describe('buildCrossRepoTopologyFromGraph', () => {
  it('flips cross-repository import and call edges into consumer -> provider with files and symbols', () => {
    const nodes: GraphNode[] = [
      node(1, 'acme/lib', 'lib.ts', 'src/lib.ts'),
      node(2, 'acme/app', 'app.ts', 'src/app.ts'),
      node(3, 'acme/lib', 'other.ts', null),
      node(4, 'acme/app', 'extra.ts', 'src/extra.ts'),
      node(6, 'acme/app', 'nofile.ts', null),
    ];
    const edges: GraphEdge[] = [
      // Two import edges between the same file pair merge their symbol sets; '*' and blanks are filtered.
      graphEdge(1, 2, 'IMPORTS', { importedSymbols: ['b', 'a', 'a', '*', ''] }),
      graphEdge(1, 2, 'IMPORTS', { importedSymbols: [42, '*', ''] }),
      graphEdge(1, 4, 'IMPORTS', { importedSymbols: ['Response'] }),
      // Bare CALLS edge without importedSymbols falls back to the provider node name.
      graphEdge(3, 2, 'CALLS'),
      graphEdge(1, 6, 'IMPORTS', { importedSymbols: ['x'] }),
      graphEdge(3, 1, 'IMPORTS', { importedSymbols: ['same-repo'] }),
      graphEdge(99, 2, 'IMPORTS', { importedSymbols: ['missing-provider'] }),
      graphEdge(1, 99, 'IMPORTS', { importedSymbols: ['missing-consumer'] }),
      graphEdge(1, 2, 'DEFINES', { importedSymbols: ['ignored'] }),
    ];
    const topology = buildCrossRepoTopologyFromGraph({
      getAllNodes: () => nodes,
      getAllEdges: () => edges,
    });

    expect(topology.edges).toHaveLength(4);
    const first = topology.edges.find(
      (entry) => entry.consumerFiles?.[0] === 'src/app.ts' && entry.kind === 'import',
    )!;
    expect(first.consumerRepo).toBe('acme/app');
    expect(first.providerRepo).toBe('acme/lib');
    expect(first.symbols).toEqual(['a', 'b', 'lib.ts']);
    expect(first.providerFiles).toEqual(['src/lib.ts']);
    expect(first.consumerFiles).toEqual(['src/app.ts']);

    const call = topology.edges.find((entry) => entry.kind === 'call')!;
    expect(call.symbols).toEqual(['other.ts']);
    expect(call.providerFiles).toEqual([]);
    expect(call.consumerFiles).toEqual(['src/app.ts']);

    const noConsumerFile = topology.edges.find((entry) => entry.consumerFiles?.length === 0)!;
    expect(noConsumerFile.symbols).toEqual(['x']);
  });
});

describe('analyzeCrossRepoChangeSet on the real flask/werkzeug corpus', () => {
  it('maps the blast radius and warns both real authors about the contract race', () => {
    expect(fixture.provenance.topology.edgeCount).toBe(49);
    const report = analyzeCrossRepoChangeSet(fixture.pullRequests, fixture.topology);

    expect(report.blastRadii.map((entry) => `${entry.pr.repo}#${entry.pr.number}`)).toEqual([
      'pallets/flask#5499',
      'pallets/werkzeug#3341',
    ]);
    const flask = report.blastRadii[0]!;
    expect(flask.totalAffected).toBe(0);
    expect(flask.severity).toBe('none');
    expect(flask.directImpact).toEqual([]);

    const werkzeug = report.blastRadii[1]!;
    expect(werkzeug.changedSymbols).toEqual([
      'Request',
      'Response',
      'TestResponse',
      'cached_property',
      'text',
    ]);
    expect(werkzeug.propagatedSymbols).toEqual([
      'Request',
      'Response',
      'TestResponse',
      'cached_property',
    ]);
    expect(werkzeug.totalAffected).toBe(1);
    expect(werkzeug.severity).toBe('high');
    expect(werkzeug.directImpact).toEqual([
      {
        repo: 'pallets/flask',
        depth: 1,
        viaSymbols: ['Request', 'Response', 'TestResponse', 'cached_property'],
        score: 0.75,
        chain: ['pallets/werkzeug', 'pallets/flask'],
      },
    ]);
    expect(werkzeug.criticalPaths).toEqual([['pallets/werkzeug', 'pallets/flask']]);

    expect(report.conflicts).toHaveLength(1);
    const conflict = report.conflicts[0]!;
    expect(conflict.kind).toBe('contract_break_race');
    expect(conflict.severity).toBe('high');
    expect(conflict.confidence).toBe(0.85);
    expect(conflict.evidence).toEqual([
      'pallets/werkzeug#3341 edits Response consumed by pallets/flask over import (src/werkzeug/wrappers/__init__.py -> src/flask/app.py)',
      'pallets/flask#5499 touches src/flask/app.py',
    ]);
    expect(conflict.symbols).toEqual(['Response']);
    expect(conflict.repos).toEqual(['pallets/flask', 'pallets/werkzeug']);

    expect(report.notifications).toHaveLength(2);
    expect(report.notifications.map((entry) => entry.recipient).sort()).toEqual([
      'Josecespedesant',
      'davidism',
    ]);
    for (const notification of report.notifications) {
      expect(notification.message).toContain('pallets/flask#5499');
      expect(notification.message).toContain('pallets/werkzeug#3341');
      expect(notification.message).toContain(notification.kind);
      expect(notification.suggestedAction).toContain('coordinated rollout');
    }
  });

  it('accepts the reverse input order and keeps the canonical pair', () => {
    const reversed = [fixture.pullRequests[1]!, fixture.pullRequests[0]!];
    const report = analyzeCrossRepoChangeSet(reversed, fixture.topology);
    expect(report.conflicts[0]!.prA.repo).toBe('pallets/flask');
    expect(report.conflicts[0]!.prB.repo).toBe('pallets/werkzeug');
    expect(report.blastRadii.map((entry) => entry.pr.repo)).toEqual([
      'pallets/flask',
      'pallets/werkzeug',
    ]);
  });
});

describe('blast radius propagation', () => {
  const chainTopology: CrossRepoTopology = {
    edges: [
      edge({
        consumerRepo: 'acme/mid',
        providerRepo: 'acme/lib',
        symbols: ['loadConfig', 'createThing', 'changeMe'],
        consumerFiles: ['src/mid.ts'],
        providerFiles: ['src/lib.ts'],
      }),
      edge({
        consumerRepo: 'acme/app',
        providerRepo: 'acme/mid',
        symbols: ['createClient'],
        consumerFiles: ['src/app.ts'],
      }),
      // A cycle back to the source and a second provider into the same consumer.
      edge({ consumerRepo: 'acme/lib', providerRepo: 'acme/mid', symbols: ['back'] }),
      edge({ consumerRepo: 'acme/app', providerRepo: 'acme/lib', symbols: ['direct'] }),
    ],
  };

  it('propagates a removed declaration as critical with the expected decay and depth limit', () => {
    const report = analyzeCrossRepoChangeSet(
      [
        change('acme/lib', 1, 'alice', [
          file('src/lib.ts', [
            '@@ -1,1 +1,1 @@',
            '-export function loadConfig() {}',
            '+export const x = 1;',
          ]),
        ]),
      ],
      chainTopology,
    );
    const radius = report.blastRadii[0]!;
    expect(radius.changedSymbols).toEqual(['loadConfig']);
    expect(radius.directImpact).toHaveLength(1);
    expect(radius.directImpact[0]).toMatchObject({
      repo: 'acme/mid',
      depth: 1,
      score: 1,
      viaSymbols: ['loadConfig'],
    });
    expect(radius.transitiveImpact).toHaveLength(1);
    expect(radius.transitiveImpact[0]).toMatchObject({
      repo: 'acme/app',
      depth: 2,
      score: 0.7,
      chain: ['acme/lib', 'acme/mid', 'acme/app'],
    });
    expect(radius.severity).toBe('critical');
    expect(radius.totalAffected).toBe(2);
    expect(radius.propagatedSymbols).toEqual(['createClient', 'loadConfig']);

    const shallow = analyzeCrossRepoChangeSet(
      [
        change('acme/lib', 1, 'alice', [
          file('src/lib.ts', [
            '@@ -1,1 +1,1 @@',
            '-export function loadConfig() {}',
            '+export const x = 1;',
          ]),
        ]),
      ],
      chainTopology,
      { maxDepth: 1, decay: 0.5 },
    );
    expect(shallow.blastRadii[0]!.totalAffected).toBe(1);
    expect(shallow.blastRadii[0]!.transitiveImpact).toEqual([]);
  });

  it('scores added and modified declarations, token mentions and multi-touch aggregation', () => {
    const added = analyzeCrossRepoChangeSet(
      [
        change('acme/lib', 1, 'alice', [
          file('src/lib.ts', ['@@ -1,1 +1,1 @@', '+export function createThing() {}']),
        ]),
      ],
      chainTopology,
    ).blastRadii[0]!;
    expect(added.directImpact[0]!.score).toBe(0.85);
    expect(added.severity).toBe('high');

    const modified = analyzeCrossRepoChangeSet(
      [
        change('acme/lib', 1, 'alice', [
          file('src/lib.ts', [
            '@@ -1,2 +1,2 @@',
            '-export function changeMe() {}',
            '+export function changeMe(a) {}',
          ]),
        ]),
      ],
      chainTopology,
    ).blastRadii[0]!;
    expect(modified.directImpact[0]!.score).toBe(0.95);
    expect(modified.severity).toBe('critical');

    const tokenOnly = analyzeCrossRepoChangeSet(
      [
        change('acme/lib', 1, 'alice', [
          file('src/lib.ts', ['@@ -1,1 +1,1 @@', '+const result = loadConfig();']),
        ]),
      ],
      chainTopology,
    ).blastRadii[0]!;
    expect(tokenOnly.directImpact[0]!.score).toBe(0.75);
    expect(tokenOnly.severity).toBe('high');
  });

  it('aggregates multiple contract touches for one consumer, keeping the strongest', () => {
    const topology: CrossRepoTopology = {
      edges: [
        edge({ consumerRepo: 'acme/mid', symbols: ['alpha'] }),
        edge({ consumerRepo: 'acme/mid', symbols: ['beta'] }),
        edge({ consumerRepo: 'acme/mid', symbols: ['gamma'] }),
      ],
    };
    const report = analyzeCrossRepoChangeSet(
      [
        change('acme/provider', 1, 'alice', [
          file('src/lib.ts', [
            '@@ -1,3 +1,3 @@',
            '-const alpha = 1;',
            '+const alpha = loadAlpha();',
            '+const value = beta();',
            '+const gamma = loadGamma();',
            '-function beta() {}',
          ]),
        ]),
      ],
      topology,
    );
    const radius = report.blastRadii[0]!;
    // `alpha` and `gamma` are token touches (0.75), `beta` is a removed declaration (1.0).
    expect(radius.directImpact[0]!.score).toBe(1);
    expect(radius.directImpact[0]!.viaSymbols).toEqual(['beta']);
    expect(radius.totalAffected).toBe(1);
  });

  it('merges equal-strength touches and keeps the strongest of competing transitive paths', () => {
    const equalTouches: CrossRepoTopology = {
      edges: [
        edge({ consumerRepo: 'acme/mid', symbols: ['alpha'] }),
        edge({ consumerRepo: 'acme/mid', symbols: ['beta'] }),
      ],
    };
    const merged = analyzeCrossRepoChangeSet(
      [
        change('acme/provider', 1, 'alice', [
          file('src/lib.ts', ['@@ -1,1 +1,2 @@', '+const a = alpha();', '+const b = beta();']),
        ]),
      ],
      equalTouches,
    ).blastRadii[0]!;
    expect(merged.directImpact[0]!.score).toBe(0.75);
    expect(merged.directImpact[0]!.viaSymbols).toEqual(['alpha', 'beta']);

    const diamond: CrossRepoTopology = {
      edges: [
        edge({ consumerRepo: 'acme/mid1', providerRepo: 'acme/lib', symbols: ['slow'] }),
        edge({ consumerRepo: 'acme/mid2', providerRepo: 'acme/lib', symbols: ['fast'] }),
        edge({ consumerRepo: 'acme/app', providerRepo: 'acme/mid1', symbols: ['x'] }),
        edge({ consumerRepo: 'acme/app', providerRepo: 'acme/mid2', symbols: ['y'] }),
      ],
    };
    const report = analyzeCrossRepoChangeSet(
      [
        change('acme/lib', 1, 'alice', [
          file('src/lib.ts', ['@@ -1,1 +1,2 @@', '+const a = slow();', '+function fast() {}']),
        ]),
      ],
      diamond,
    ).blastRadii[0]!;
    // slow is a token touch (0.75); fast is an added declaration (0.85) and wins the second path.
    expect(report.directImpact.map((hop) => [hop.repo, hop.score])).toEqual([
      ['acme/mid1', 0.75],
      ['acme/mid2', 0.85],
    ]);
    const app = report.transitiveImpact.find((hop) => hop.repo === 'acme/app')!;
    expect(app.score).toBe(0.595);
    expect(app.chain).toEqual(['acme/lib', 'acme/mid2', 'acme/app']);

    // The same diamond with the stronger path first keeps the first candidate when the later one is weaker.
    const reversed = analyzeCrossRepoChangeSet(
      [
        change('acme/lib', 1, 'alice', [
          file('src/lib.ts', ['@@ -1,1 +1,2 @@', '+function slow() {}', '+const value = fast();']),
        ]),
      ],
      diamond,
    ).blastRadii[0]!;
    expect(reversed.directImpact.map((hop) => [hop.repo, hop.score])).toEqual([
      ['acme/mid1', 0.85],
      ['acme/mid2', 0.75],
    ]);
    const reversedApp = reversed.transitiveImpact.find((hop) => hop.repo === 'acme/app')!;
    expect(reversedApp.score).toBe(0.595);
    expect(reversedApp.chain).toEqual(['acme/lib', 'acme/mid1', 'acme/app']);
  });

  it('stops propagation at repos without downstream edges and ignores self-loop edges', () => {
    const topology: CrossRepoTopology = {
      edges: [
        edge({ consumerRepo: 'acme/provider', providerRepo: 'acme/provider', symbols: ['api'] }),
      ],
    };
    const report = analyzeCrossRepoChangeSet(
      [
        change('acme/provider', 1, 'alice', [
          file('src/lib.ts', ['@@ -1,1 +1,1 @@', '+const api = 1;']),
        ]),
      ],
      topology,
    );
    expect(report.blastRadii[0]!.changedSymbols).toEqual(['api']);
    expect(report.blastRadii[0]!.totalAffected).toBe(0);
    expect(report.blastRadii[0]!.severity).toBe('none');

    const leaf: CrossRepoTopology = {
      edges: [edge({ consumerRepo: 'acme/mid', providerRepo: 'acme/lib', symbols: ['api'] })],
    };
    const leafReport = analyzeCrossRepoChangeSet(
      [
        change('acme/lib', 1, 'alice', [
          file('src/lib.ts', ['@@ -1,1 +1,1 @@', '+const api = 1;']),
        ]),
      ],
      leaf,
      { maxDepth: 3 },
    );
    expect(leafReport.blastRadii[0]!.transitiveImpact).toEqual([]);
  });
});

describe('cross-repository conflicts and notifications', () => {
  it('reports a critical contract break race when the provider removes a consumed declaration', () => {
    const topology: CrossRepoTopology = {
      edges: [
        edge({
          consumerRepo: 'acme/app',
          providerRepo: 'acme/lib',
          kind: 'call',
          symbols: ['loadConfig'],
          consumerFiles: ['src/app.ts'],
          providerFiles: ['src/lib.ts'],
        }),
      ],
    };
    const report = analyzeCrossRepoChangeSet(
      [
        change('acme/lib', 1, 'alice', [
          file('src/lib.ts', ['@@ -1,1 +1,1 @@', '-function loadConfig() {}', '+const x = 1;']),
        ]),
        change('acme/app', 2, 'bob', [
          file('src/app.ts', ['@@ -1,1 +1,1 @@', '+const v = loadConfig();']),
        ]),
      ],
      topology,
    );
    const conflict = report.conflicts[0]!;
    expect(conflict.kind).toBe('contract_break_race');
    expect(conflict.severity).toBe('critical');
    expect(conflict.confidence).toBe(0.95);
    expect(conflict.evidence).toEqual([
      'acme/lib#1 edits loadConfig consumed by acme/app over call (src/lib.ts -> src/app.ts)',
      'acme/app#2 touches src/app.ts',
    ]);
    expect(conflict.summary).toContain('acme/lib#1 (@alice)');
    expect(conflict.summary).toContain('acme/app#2 (@bob)');
    expect(report.notifications.map((entry) => entry.recipient).sort()).toEqual(['alice', 'bob']);
  });

  it('falls back to provider/consumer file labels and symbol matching when files are absent', () => {
    const topology: CrossRepoTopology = {
      edges: [edge({ consumerRepo: 'acme/app', providerRepo: 'acme/lib', symbols: ['tokens'] })],
    };
    const report = analyzeCrossRepoChangeSet(
      [
        change('acme/lib', 1, 'alice', [
          file('src/lib.ts', ['@@ -1,1 +1,1 @@', '+const tokens = 1;']),
        ]),
        change('acme/app', 2, 'bob', [
          file('src/app.ts', ['@@ -1,1 +1,1 @@', '+const value = tokens;']),
        ]),
      ],
      topology,
    );
    const conflict = report.conflicts[0]!;
    expect(conflict.kind).toBe('contract_break_race');
    expect(conflict.evidence).toEqual([
      'acme/lib#1 edits tokens consumed by acme/app over import (provider file -> consumer file)',
      'acme/app#2 touches consumer symbol(s) tokens',
    ]);
  });

  it('does not flag a contract race for an unrelated consumer change but still reports the blast overlap', () => {
    const topology: CrossRepoTopology = {
      edges: [
        edge({
          consumerRepo: 'acme/app',
          providerRepo: 'acme/lib',
          symbols: ['api'],
          consumerFiles: ['src/app.ts'],
        }),
      ],
    };
    const report = analyzeCrossRepoChangeSet(
      [
        change('acme/lib', 1, 'alice', [
          file('src/lib.ts', ['@@ -1,1 +1,1 @@', '+const api = 1;']),
        ]),
        change('acme/app', 2, 'bob', [
          file('src/other.ts', ['@@ -1,1 +1,1 @@', '+const unrelated = 1;']),
        ]),
      ],
      topology,
    );
    expect(report.conflicts).toHaveLength(1);
    expect(report.conflicts[0]!.kind).toBe('blast_radius_overlap');
    expect(report.conflicts[0]!.evidence).toEqual(['acme/lib#1 reaches acme/app']);
    // The provider's blast radius still names the consumer repository.
    const providerRadius = report.blastRadii.find((entry) => entry.pr.repo === 'acme/lib')!;
    expect(providerRadius.directImpact[0]!.repo).toBe('acme/app');
  });

  it('prefers a mutual dependency cycle over the race and competing-change signals', () => {
    const topology: CrossRepoTopology = {
      edges: [
        edge({
          consumerRepo: 'acme/a',
          providerRepo: 'acme/b',
          kind: 'http',
          symbols: ['beta'],
          consumerFiles: ['src/a.ts'],
        }),
        edge({
          consumerRepo: 'acme/b',
          providerRepo: 'acme/a',
          kind: 'http',
          symbols: ['alpha'],
          consumerFiles: ['src/b.ts'],
        }),
      ],
    };
    const report = analyzeCrossRepoChangeSet(
      [
        change('acme/a', 1, 'alice', [
          file('src/a.ts', ['@@ -1,1 +1,1 @@', '-function alpha() {}', '+function alpha(a) {}']),
        ]),
        change('acme/b', 2, 'bob', [
          file('src/b.ts', ['@@ -1,1 +1,1 @@', '+const alpha = 1;', '+const beta = 2;']),
        ]),
      ],
      topology,
    );
    const conflict = report.conflicts[0]!;
    expect(conflict.kind).toBe('mutual_dependency_cycle');
    expect(conflict.severity).toBe('critical');
    expect(conflict.confidence).toBe(0.9);
    expect(conflict.evidence).toContain('acme/a#1 edits alpha consumed by acme/b over http');
    expect(conflict.evidence).toContain('acme/b#2 edits beta consumed by acme/a over http');
    expect(conflict.symbols).toEqual(['alpha', 'beta']);
    expect(conflict.suggestedAction).toContain('coordinated order');
  });

  it('reports a high mutual cycle when neither side removes a declaration', () => {
    const topology: CrossRepoTopology = {
      edges: [
        edge({ consumerRepo: 'acme/a', providerRepo: 'acme/b', symbols: ['beta'] }),
        edge({ consumerRepo: 'acme/b', providerRepo: 'acme/a', symbols: ['alpha'] }),
      ],
    };
    const report = analyzeCrossRepoChangeSet(
      [
        change('acme/a', 1, 'alice', [file('src/a.ts', ['@@ -1,1 +1,1 @@', '+const alpha = 1;'])]),
        change('acme/b', 2, 'bob', [file('src/b.ts', ['@@ -1,1 +1,1 @@', '+const beta = 2;'])]),
      ],
      topology,
    );
    expect(report.conflicts[0]!.kind).toBe('mutual_dependency_cycle');
    expect(report.conflicts[0]!.severity).toBe('high');
  });

  it('prefers a contract race over a shared declaration name', () => {
    const topology: CrossRepoTopology = {
      edges: [
        edge({
          consumerRepo: 'acme/app',
          providerRepo: 'acme/lib',
          symbols: ['shared'],
          consumerFiles: ['src/app.ts'],
        }),
      ],
    };
    const report = analyzeCrossRepoChangeSet(
      [
        change('acme/lib', 1, 'alice', [
          file('src/lib.ts', ['@@ -1,1 +1,1 @@', '+function shared() {}']),
        ]),
        change('acme/app', 2, 'bob', [
          file('src/app.ts', ['@@ -1,1 +1,1 @@', '+function shared() {}']),
        ]),
      ],
      topology,
    );
    expect(report.conflicts[0]!.kind).toBe('contract_break_race');
  });

  it('prefers a competing declaration over a shared downstream blast radius', () => {
    const topology: CrossRepoTopology = {
      edges: [
        edge({ consumerRepo: 'acme/consumer', providerRepo: 'acme/a', symbols: ['alpha'] }),
        edge({ consumerRepo: 'acme/consumer', providerRepo: 'acme/b', symbols: ['beta'] }),
      ],
    };
    const report = analyzeCrossRepoChangeSet(
      [
        change('acme/a', 1, 'alice', [
          file('src/a.ts', ['@@ -1,1 +1,1 @@', '+function alpha() {}', '+function shared() {}']),
        ]),
        change('acme/b', 2, 'bob', [
          file('src/b.ts', ['@@ -1,1 +1,1 @@', '+function beta() {}', '+function shared() {}']),
        ]),
      ],
      topology,
    );
    const conflict = report.conflicts[0]!;
    expect(conflict.kind).toBe('competing_contract_change');
    expect(conflict.evidence).toEqual(['both pull requests change declarations: shared']);
    expect(conflict.severity).toBe('high');
    expect(conflict.confidence).toBe(0.85);
  });

  it('reports a blast radius overlap and reaches between the two pull requests', () => {
    const shared: CrossRepoTopology = {
      edges: [
        edge({ consumerRepo: 'acme/consumer', providerRepo: 'acme/a', symbols: ['alpha'] }),
        edge({ consumerRepo: 'acme/consumer', providerRepo: 'acme/b', symbols: ['beta'] }),
      ],
    };
    const sharedReport = analyzeCrossRepoChangeSet(
      [
        change('acme/a', 1, 'alice', [
          file('src/a.ts', ['@@ -1,1 +1,1 @@', '+function alpha() {}']),
        ]),
        change('acme/b', 2, 'bob', [file('src/b.ts', ['@@ -1,1 +1,1 @@', '+function beta() {}'])]),
      ],
      shared,
    );
    expect(sharedReport.conflicts[0]!.kind).toBe('blast_radius_overlap');
    expect(sharedReport.conflicts[0]!.severity).toBe('medium');
    expect(sharedReport.conflicts[0]!.confidence).toBe(0.8);
    expect(sharedReport.conflicts[0]!.repos).toEqual(['acme/consumer']);
    expect(sharedReport.conflicts[0]!.evidence).toEqual([
      'both pull requests reach shared downstream repositories: acme/consumer',
    ]);

    const reach: CrossRepoTopology = {
      edges: [edge({ consumerRepo: 'acme/b', providerRepo: 'acme/a', symbols: ['alpha'] })],
    };
    const forward = analyzeCrossRepoChangeSet(
      [
        change('acme/a', 1, 'alice', [
          file('src/a.ts', ['@@ -1,1 +1,1 @@', '+function alpha() {}']),
        ]),
        change('acme/b', 2, 'bob', [
          file('src/b.ts', ['@@ -1,1 +1,1 @@', '+const unrelated = 1;']),
        ]),
      ],
      reach,
    );
    expect(forward.conflicts[0]!.kind).toBe('blast_radius_overlap');
    expect(forward.conflicts[0]!.evidence).toEqual(['acme/a#1 reaches acme/b']);

    const backward = analyzeCrossRepoChangeSet(
      [
        change('acme/a', 1, 'alice', [
          file('src/a.ts', ['@@ -1,1 +1,1 @@', '+const unrelated = 1;']),
        ]),
        change('acme/b', 2, 'bob', [file('src/b.ts', ['@@ -1,1 +1,1 @@', '+function beta() {}'])]),
      ],
      {
        edges: [edge({ consumerRepo: 'acme/a', providerRepo: 'acme/b', symbols: ['beta'] })],
      },
    );
    expect(backward.conflicts[0]!.evidence).toEqual(['acme/b#2 reaches acme/a']);
  });

  it('skips same-repository pairs, sorts deterministically and counts only cross-repo pairs', () => {
    const topology: CrossRepoTopology = {
      edges: [edge({ consumerRepo: 'acme/app', providerRepo: 'acme/lib', symbols: ['shared'] })],
    };
    const report = analyzeCrossRepoChangeSet(
      [
        change('acme/lib', 5, 'alice', [
          file('src/a.ts', ['@@ -1,1 +1,1 @@', '+function shared() {}']),
        ]),
        change('acme/lib', 6, 'alice', [
          file('src/a.ts', ['@@ -1,1 +1,1 @@', '+const other = 1;']),
        ]),
        change('acme/lib', 6, 'alice', [
          file('src/a.ts', ['@@ -1,1 +1,1 @@', '+const other = 1;']),
        ]),
        change('acme/app', 7, 'bob', [
          file('src/b.ts', ['@@ -1,1 +1,1 @@', '+function shared() {}']),
        ]),
        change('acme/app', 8, 'bob', [
          file('src/b.ts', ['@@ -1,1 +1,1 @@', '+const unrelated = 1;']),
        ]),
      ],
      topology,
    );
    expect(
      report.skippedPairs.map((entry) => [
        `${entry.prA.repo}#${entry.prA.number}`,
        `${entry.prB.repo}#${entry.prB.number}`,
        entry.reason,
      ]),
    ).toEqual([
      ['acme/app#7', 'acme/app#8', 'same repository'],
      ['acme/lib#5', 'acme/lib#6', 'same repository'],
      ['acme/lib#5', 'acme/lib#6', 'same repository'],
      ['acme/lib#6', 'acme/lib#6', 'same pull request'],
    ]);
    expect(report.checkedPairs).toBe(6);
    expect(report.blastRadii.map((entry) => `${entry.pr.repo}#${entry.pr.number}`)).toEqual([
      'acme/app#7',
      'acme/app#8',
      'acme/lib#5',
      'acme/lib#6',
      'acme/lib#6',
    ]);
    // app#7 touches the `shared` contract in a file change and lib#5 adds it, so the race wins.
    expect(report.conflicts[0]!.kind).toBe('contract_break_race');
    expect(report.conflicts.map((entry) => entry.kind)).toContain('contract_break_race');
  });

  it('returns an empty report when there are no changes', () => {
    const report = analyzeCrossRepoChangeSet([], { edges: [] });
    expect(report).toEqual({
      blastRadii: [],
      conflicts: [],
      notifications: [],
      checkedPairs: 0,
      skippedPairs: [],
    });
  });
});
