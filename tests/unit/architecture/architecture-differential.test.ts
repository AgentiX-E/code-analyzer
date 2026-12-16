// @code-analyzer — architecture differential oracle (R-279)
//
// The oracle is the second, independent fact source for the architecture map: it scans checkouts without reading any
// topology document. These tests drive every marker parser (package manifest, module import, side-effect import,
// require, HTTP endpoint, JSON Schema `$ref`) over real files on disk, then prove the comparator classifies every
// disagreement and the renderer emits a deterministic page with no network reference.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  ARCHITECTURE_DERIVATION_PARSERS,
  compareArchitectureOracle,
  formatArchitectureDifferentialQueue,
  renderArchitectureDifferentialHtml,
  scanArchitectureSources,
  summarizeArchitectureDifferential,
  type ArchitectureDifferential,
  type DerivedArchitectureEdge,
} from '@code-analyzer/intelligence';

const ROOT = join(__dirname, '..', '..', '..');
const WORKSPACE = join(ROOT, 'tests', 'fixtures', 'architecture-workspace', 'repos');

const scratchDirs: string[] = [];

afterEach(() => {
  for (const dir of scratchDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function scratch(): string {
  const dir = mkdtempSync(join(tmpdir(), 'arch-differential-'));
  scratchDirs.push(dir);
  return dir;
}

function write(base: string, relative: string, content: string): void {
  const target = join(base, relative);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content, 'utf8');
}

function fixtureRoots(): Map<string, string> {
  return new Map([
    ['acme/orders', join(WORKSPACE, 'orders')],
    ['acme/inventory', join(WORKSPACE, 'inventory')],
    ['acme/ledger', join(WORKSPACE, 'ledger')],
  ]);
}

function topologyEdges(
  entries: readonly [string, string, 'import' | 'call' | 'http' | 'event' | 'schema'][],
) {
  return entries.map(([consumerRepo, providerRepo, kind]) => ({
    consumerRepo,
    providerRepo,
    kind,
    symbols: [] as string[],
  }));
}

function derived(
  consumerRepo: string,
  providerRepo: string,
  kind: DerivedArchitectureEdge['kind'],
  probe = 'x',
): DerivedArchitectureEdge {
  return {
    consumerRepo,
    providerRepo,
    kind,
    markers: [{ parser: 'module-import', repo: consumerRepo, path: 'src/a.ts', line: 1, probe }],
  };
}

describe('checkout scanner derives cross-repository edges independently of the topology', () => {
  it('scans the three-service fixture with all four marker parsers and stable ordering', () => {
    const first = scanArchitectureSources(fixtureRoots());
    const second = scanArchitectureSources(fixtureRoots());
    expect(second).toEqual(first);
    expect(first.repositories).toBe(3);
    expect(first.filesScanned).toBeGreaterThanOrEqual(10);
    expect(ARCHITECTURE_DERIVATION_PARSERS).toEqual([
      'package-json',
      'module-import',
      'http-endpoint',
      'schema-ref',
    ]);

    expect(
      first.edges.map((edge) => `${edge.consumerRepo}->${edge.providerRepo}:${edge.kind}`),
    ).toEqual([
      'acme/inventory->acme/ledger:call',
      'acme/inventory->acme/ledger:schema',
      'acme/orders->acme/inventory:http',
      'acme/orders->acme/ledger:import',
    ]);
    const call = first.edges.find((edge) => edge.kind === 'call');
    expect(call?.markers[0]).toMatchObject({
      parser: 'module-import',
      repo: 'acme/inventory',
      path: 'src/ledger-client.ts',
      line: 3,
      probe: '@acme/ledger/src/ledger-api',
    });
    const schema = first.edges.find((edge) => edge.kind === 'schema');
    expect(schema?.markers[0]).toMatchObject({
      parser: 'schema-ref',
      path: 'src/ledger-entry.schema.json',
      probe: '../../ledger/src/ledger-schema.json',
    });
    const http = first.edges.find((edge) => edge.kind === 'http');
    expect(http?.markers[0]).toMatchObject({
      parser: 'http-endpoint',
      repo: 'acme/orders',
      path: 'src/inventory-client.ts',
      line: 2,
      probe: 'inventory',
    });
    const manifest = first.edges.find((edge) => edge.kind === 'import');
    expect(manifest?.markers[0]).toMatchObject({
      parser: 'package-json',
      repo: 'acme/orders',
      path: 'package.json',
      probe: '@acme/ledger',
    });
  });

  it('distinguishes called imports from plain, default, namespace, type, aliased and side-effect imports', () => {
    const dir = scratch();
    write(dir, 'a/package.json', '{ "name": "@acme/a" }\n');
    write(dir, 'b/package.json', '{ "name": "@acme/b" }\n');
    write(
      dir,
      'a/lib.ts',
      [
        "import { run, type Shape, helper as helperAlias, } from '@acme/b';",
        "import * as ns from '@acme/b/subpath';",
        "import 123 from '@acme/b';",
        "import def from '@acme/b';",
        "import './local-side-effect';",
        "import { $dollar, broken as x as y } from '@acme/b';",
        "import '@acme/b/side';",
        'run();',
        '$dollar();',
        "const req = require('@acme/b');",
        "const self = require('@acme/a');",
        "const external = require('left-pad');",
      ].join('\n'),
    );
    const scan = scanArchitectureSources(
      new Map([
        ['org/a', join(dir, 'a')],
        ['org/b', join(dir, 'b')],
      ]),
    );
    const kinds = new Set(scan.edges.map((edge) => edge.kind));
    expect(kinds.has('call')).toBe(true);
    expect(kinds.has('import')).toBe(true);
    const call = scan.edges.find((edge) => edge.kind === 'call');
    expect(call?.markers.some((marker) => marker.line === 1)).toBe(true);
    const importMarkers = scan.edges
      .filter((edge) => edge.kind === 'import')
      .flatMap((edge) => edge.markers);
    expect(importMarkers.length).toBeGreaterThanOrEqual(4);
    expect(importMarkers.every((marker) => marker.parser === 'module-import')).toBe(true);
    // The side-effect subpath import and the plain require emit `import` markers.
    expect(importMarkers.some((marker) => marker.probe === '@acme/b/side')).toBe(true);
    expect(importMarkers.some((marker) => marker.line === 10)).toBe(true);
  });

  it('walks nested directories, skips vendored directories and ignores other extensions', () => {
    const dir = scratch();
    write(dir, 'a/package.json', '{ "name": "@acme/a" }\n');
    write(dir, 'b/package.json', '{ "name": "@acme/b" }\n');
    write(dir, 'a/README.md', "import x from '@acme/b'\n");
    write(dir, 'a/node_modules/vendor/index.js', "require('@acme/b')\n");
    write(dir, 'a/src/nested/deep.ts', "import { run } from '@acme/b';\nrun();\n");
    write(dir, 'a/src/data.txt', 'http://b:8080\n');
    const scan = scanArchitectureSources(
      new Map([
        ['org/a', join(dir, 'a')],
        ['org/b', join(dir, 'b')],
      ]),
    );
    expect(scan.filesScanned).toBe(3);
    expect(scan.edges).toHaveLength(1);
    expect(scan.edges[0]?.markers[0]).toMatchObject({
      path: 'src/nested/deep.ts',
      line: 1,
    });
  });

  it('handles repositories without a package manifest or with an unnamed manifest', () => {
    const dir = scratch();
    write(dir, 'orders/src/call.ts', "const url = 'https://inventory.internal:8443/x';\n");
    write(dir, 'inventory/package.json', '{ "name": 5 }\n');
    const scan = scanArchitectureSources(
      new Map([
        ['inventory', join(dir, 'inventory')],
        ['orders', join(dir, 'orders')],
      ]),
    );
    expect(scan.repositories).toBe(2);
    expect(
      scan.edges.map((edge) => `${edge.consumerRepo}->${edge.providerRepo}:${edge.kind}`),
    ).toEqual(['orders->inventory:http']);
  });

  it('ignores endpoints that name an unknown or local service', () => {
    const dir = scratch();
    write(dir, 'a/package.json', '{ "name": "@acme/a" }\n');
    write(
      dir,
      'a/src/fetch.ts',
      "const one = 'http://a:8080/self';\nconst two = 'http://unknown:9000';\n",
    );
    const scan = scanArchitectureSources(new Map([['org/a', join(dir, 'a')]]));
    expect(scan.edges).toEqual([]);
  });

  it('merges several markers for one edge across files and keeps them sorted and deduplicated', () => {
    const dir = scratch();
    write(
      dir,
      'a/package.json',
      '{\n  "name": "@acme/a",\n  "dependencies": {\n    "@acme/b": "1.0.0",\n    "@acme/a": "1.0.0",\n    "left-pad": "1.0.0"\n  }\n}\n',
    );
    write(dir, 'a/src/one.ts', "import '@acme/b/x';\n");
    write(dir, 'a/src/two.ts', "require('@acme/b/y');\n");
    write(dir, 'b/package.json', '{ "name": "@acme/b" }\n');
    const scan = scanArchitectureSources(
      new Map([
        ['org/a', join(dir, 'a')],
        ['org/b', join(dir, 'b')],
      ]),
    );
    expect(scan.edges).toHaveLength(1);
    const markers = scan.edges[0]?.markers ?? [];
    expect(
      markers.map(
        (marker) => `${marker.parser}:${marker.path}:${String(marker.line)}:${marker.probe}`,
      ),
    ).toEqual([
      'module-import:src/one.ts:1:@acme/b/x',
      'module-import:src/two.ts:1:@acme/b/y',
      'package-json:package.json:4:@acme/b',
    ]);
  });

  it('resolves cross-repository JSON Schema refs and rejects local, escaping, missing or non-path refs', () => {
    const dir = scratch();
    write(dir, 'b/package.json', '{ "name": "@acme/b" }\n');
    write(dir, 'b/schemas/shared.json', '{ "type": "object" }\n');
    write(
      dir,
      'a/schemas/consumer.json',
      JSON.stringify({
        $id: 'Consumer',
        items: [{ $ref: '../../b/schemas/shared.json' }, { $ref: '../../b/schemas/missing.json' }],
        local: { $ref: './local.json' },
        remote: { $ref: 'https://example.test/schema.json' },
        escape: { $ref: '../../../../outside.json' },
        numeric: { $ref: 5 },
        primitives: ['text', 3, null],
      }),
    );
    write(dir, 'a/schemas/local.json', '{ "type": "string" }\n');
    write(dir, 'a/schemas/plain.json', '{ "type": "object" }\n');
    const scan = scanArchitectureSources(
      new Map([
        ['org/a', join(dir, 'a')],
        ['org/b', join(dir, 'b')],
      ]),
    );
    expect(scan.edges).toHaveLength(1);
    expect(scan.edges[0]).toMatchObject({
      consumerRepo: 'org/a',
      providerRepo: 'org/b',
      kind: 'schema',
    });
    expect(scan.edges[0]?.markers[0]?.probe).toBe('../../b/schemas/shared.json');
  });

  it('fails closed on a malformed manifest, a non-object manifest and a malformed ref document', () => {
    const dir = scratch();
    write(dir, 'a/package.json', '{ broken');
    write(dir, 'b/package.json', '[]');
    write(dir, 'c/src/ref.json', '{ "$ref": ' + '}');
    expect(() => scanArchitectureSources(new Map([['org/a', join(dir, 'a')]]))).toThrow(
      /invalid JSON/,
    );
    expect(() => scanArchitectureSources(new Map([['org/b', join(dir, 'b')]]))).toThrow(
      /expected a JSON object/,
    );
    expect(() => scanArchitectureSources(new Map([['org/c', join(dir, 'c')]]))).toThrow(
      /invalid JSON/,
    );
  });

  it('refuses a dependency block that is not an object and an unreadable checkout', () => {
    const dir = scratch();
    write(dir, 'a/package.json', '{ "name": "@acme/a", "dependencies": [] }');
    expect(() => scanArchitectureSources(new Map([['org/a', join(dir, 'a')]]))).toThrow(
      /"dependencies" must be an object/,
    );
    expect(() => scanArchitectureSources(new Map([['org/missing', join(dir, 'nope')]]))).toThrow(
      /not readable/,
    );
  });
});

describe('differential comparator classifies every disagreement deterministically', () => {
  it('separates corroborated facts, topology-only facts and source-only facts', () => {
    const result = compareArchitectureOracle(
      topologyEdges([
        ['acme/orders', 'acme/inventory', 'http'],
        ['acme/orders', 'acme/inventory', 'event'],
      ]),
      [
        derived('acme/orders', 'acme/inventory', 'http'),
        derived('acme/orders', 'acme/ledger', 'import'),
      ],
    );
    expect(result.topologyFacts).toBe(2);
    expect(result.derivedFacts).toBe(2);
    expect(result.corroborated).toBe(1);
    expect(result.corroborationRate).toBe(0.5);
    expect(result.queue.map((entry) => `${entry.classification}:${entry.kind}`)).toEqual([
      'kind-mismatch:event',
      'source-only:import',
    ]);
    expect(result.topologyOnly).toBe(0);
    expect(result.sourceOnly).toBe(1);
    expect(result.kindMismatch).toBe(1);
    expect(result.queue[0]?.markers).toEqual([]);
    expect(result.queue[1]?.markers[0]?.probe).toBe('x');
    expect(formatArchitectureDifferentialQueue(result)).toEqual([
      'kind-mismatch acme/orders -> acme/inventory [event] no source marker',
      'source-only acme/orders -> acme/ledger [import] acme/orders:src/a.ts:1 (module-import x)',
    ]);
    expect(summarizeArchitectureDifferential(result)).toBe(
      'Architecture differential: 2 topology fact(s), 2 derived from sources, corroborated 1 (50.0%), queue 2 (topology-only 0, source-only 1, kind-mismatch 1)',
    );

    const uncorroborated = compareArchitectureOracle(
      topologyEdges([['acme/orders', 'acme/inventory', 'event']]),
      [],
    );
    expect(uncorroborated.queue).toEqual([
      {
        classification: 'topology-only',
        consumerRepo: 'acme/orders',
        providerRepo: 'acme/inventory',
        kind: 'event',
        markers: [],
      },
    ]);
    expect(formatArchitectureDifferentialQueue(uncorroborated)).toEqual([
      'topology-only acme/orders -> acme/inventory [event] no source marker',
    ]);
  });

  it('flags a differing relation kind for the same repository pair on both sides', () => {
    const result = compareArchitectureOracle(
      topologyEdges([['acme/orders', 'acme/inventory', 'event']]),
      [derived('acme/orders', 'acme/inventory', 'http')],
    );
    expect(result.kindMismatch).toBe(2);
    expect(
      result.queue.map((entry) => `${entry.classification}:${entry.consumerRepo}:${entry.kind}`),
    ).toEqual(['kind-mismatch:acme/orders:event', 'kind-mismatch:acme/orders:http']);
    expect(result.corroborated).toBe(0);
  });

  it('deduplicates repeated facts, handles an empty topology and sorts the queue', () => {
    const empty = compareArchitectureOracle(
      [],
      [derived('b/x', 'b/y', 'http'), derived('a/x', 'a/y', 'import')],
    );
    expect(empty.topologyFacts).toBe(0);
    expect(empty.corroborationRate).toBe(0);
    expect(empty.queue.map((entry) => entry.consumerRepo)).toEqual(['a/x', 'b/x']);

    const duplicated = compareArchitectureOracle(
      topologyEdges([
        ['acme/b', 'acme/c', 'call'],
        ['acme/b', 'acme/c', 'call'],
      ]),
      [derived('acme/b', 'acme/c', 'call', 'first'), derived('acme/b', 'acme/c', 'call', 'second')],
    );
    expect(duplicated.topologyFacts).toBe(1);
    expect(duplicated.derivedFacts).toBe(1);
    expect(duplicated.corroborated).toBe(1);
    expect(duplicated.queue).toEqual([]);
  });

  it('scans and compares the real fixture workspace, revealing the two deliberate discrepancies', () => {
    const topology = topologyEdges([
      ['acme/orders', 'acme/inventory', 'http'],
      ['acme/orders', 'acme/inventory', 'event'],
      ['acme/inventory', 'acme/ledger', 'schema'],
      ['acme/inventory', 'acme/ledger', 'call'],
    ]);
    const result = compareArchitectureOracle(
      topology,
      scanArchitectureSources(fixtureRoots()).edges,
    );
    expect(result.corroborated).toBe(3);
    expect(result.queueLength).toBe(2);
    expect(result.queue.map((entry) => `${entry.classification}:${entry.kind}`)).toEqual([
      'kind-mismatch:event',
      'source-only:import',
    ]);
  });
});

describe('reconciliation page is self-contained and escapes every embedded value', () => {
  const differential: ArchitectureDifferential = {
    topologyFacts: 1,
    derivedFacts: 1,
    corroborated: 1,
    corroborationRate: 1,
    topologyOnly: 0,
    sourceOnly: 0,
    kindMismatch: 1,
    queueLength: 1,
    agreements: [
      {
        consumerRepo: 'acme/orders',
        providerRepo: 'acme/inventory',
        kind: 'http',
        markers: [
          {
            parser: 'http-endpoint',
            repo: 'acme/orders',
            path: 'src/<script>.ts',
            line: 2,
            probe: 'inventory:8080\'"&',
          },
        ],
      },
    ],
    queue: [
      {
        classification: 'kind-mismatch',
        consumerRepo: 'acme/a&b',
        providerRepo: 'acme/c',
        kind: 'event',
        markers: [],
      },
      {
        classification: 'source-only',
        consumerRepo: 'acme/d',
        providerRepo: 'acme/e',
        kind: 'import',
        markers: [
          {
            parser: 'package-json',
            repo: 'acme/d',
            path: 'package.json',
            line: 4,
            probe: '@acme/e',
          },
        ],
      },
    ],
  };

  it('renders summary cards, queue rows and agreement markers without external requests', () => {
    const html = renderArchitectureDifferentialHtml(differential);
    expect(html).toContain('<!doctype html>');
    expect(html).toContain('Architecture reconciliation');
    expect(html).toContain('100.0%');
    expect(html).toContain('kind-mismatch');
    expect(html).toContain('source-only');
    expect(html).not.toMatch(/https?:\/\//);
    expect(html).toContain('src/&lt;script&gt;.ts');
    expect(html).not.toContain('<script>.ts');
    expect(html).toContain('acme/a&amp;b');
    expect(renderArchitectureDifferentialHtml(differential)).toBe(html);
  });

  it('renders explicit empty states for an empty differential and honours a custom title', () => {
    const empty: ArchitectureDifferential = {
      topologyFacts: 0,
      derivedFacts: 0,
      corroborated: 0,
      corroborationRate: 0,
      topologyOnly: 0,
      sourceOnly: 0,
      kindMismatch: 0,
      queueLength: 0,
      agreements: [],
      queue: [],
    };
    const html = renderArchitectureDifferentialHtml(empty, { title: 'Workspace <check>' });
    expect(html).toContain('Workspace &lt;check&gt;');
    expect(html).toContain('No discrepancies');
    expect(html).toContain('No corroborated facts');
    expect(html).not.toMatch(/https?:\/\//);
  });
});
