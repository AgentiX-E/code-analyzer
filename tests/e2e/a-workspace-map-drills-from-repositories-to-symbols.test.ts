// The user story: I own a multi-repository workspace and want one file that opens from disk and lets me start at
// the semantic map — which repositories depend on which, and in which direction — then drill down at my own pace
// from repository to package to file to symbol, with the evidence for every hop visible.
//
// This is end-to-end through the shipped `architecture explore` command: it compiles the committed real fixture
// (49 real import edges between pallets/flask and pallets/werkzeug), writes one self-contained HTML file, and the
// only data the page renders from is the embedded model. A second run is byte-identical. A second topology exercises
// the HTTP/event vocabulary across four microservices, and every malformed invocation is refused with a non-zero
// exit rather than a partial page.

import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import { measureArchitectureExplorer } from '../../scripts/architecture-explorer-fidelity.js';
import {
  ARCHITECTURE_LEVELS,
  decodeArchitecturePayload,
  validateArchitectureExplorer,
  type ArchitectureExplorer,
  type ArchitectureExplorerPayload,
} from '@code-analyzer/intelligence';

const ROOT = join(__dirname, '..', '..');
const TSX = join(ROOT, 'node_modules', '.bin', 'tsx');
const FIXTURE = join(ROOT, 'tests', 'fixtures', 'cross-repo-coordination-real.json');

const scratch = mkdtempSync(join(tmpdir(), 'architecture-explore-e2e-'));

afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

interface RunOutcome {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

function runCli(args: readonly string[]): RunOutcome {
  const result = spawnSync(TSX, ['packages/cli/src/index.ts', ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, TSX_TSCONFIG_PATH: 'tsconfig.tests.json' },
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

interface ExplorerPayload {
  readonly explorer: {
    readonly title: string;
    readonly version: string;
    readonly root: string;
    readonly commit: string | null;
    readonly specification: {
      readonly levels: readonly string[];
      readonly nodeKinds: readonly string[];
      readonly relationKinds: readonly string[];
    };
    readonly nodeCount: number;
    readonly relationCount: number;
    readonly validationIssues: number;
    readonly issues: readonly unknown[];
  };
  readonly views: Record<
    string,
    {
      view: {
        scope: string;
        scopeName: string;
        level: number;
        levelLabel: string;
        nextLevelLabel: string | null;
        breadcrumb: readonly { fqn: string; name: string; level: number }[];
        nodes: readonly {
          fqn: string;
          name: string;
          kind: string;
          level: string;
          external: boolean;
          expandable: boolean;
          childCount: number;
        }[];
        edges: readonly {
          id: string;
          source: string;
          target: string;
          kind: string;
          label: string;
          count: number;
          external: boolean;
          evidence: readonly { path: string }[];
        }[];
        incident: readonly {
          direction: 'upstream' | 'downstream';
          other: string;
          otherName: string;
          kind: string;
          label: string;
          evidence: readonly { path: string }[];
        }[];
        upstream: readonly { repo: string; kinds: readonly string[]; count: number }[];
        downstream: readonly { repo: string; kinds: readonly string[]; count: number }[];
        stats: { nodes: number; edges: number; descendants: number; evidence: number };
      };
      layout: {
        width: number;
        height: number;
        columns: number;
        nodes: readonly {
          fqn: string;
          x: number;
          y: number;
          width: number;
          height: number;
          column: number;
        }[];
      };
    }
  >;
}

function embeddedPayload(html: string): ExplorerPayload {
  const match = /^const DATA = (.*);$/m.exec(html);
  if (match?.[1] === undefined) throw new Error('html has no embedded DATA');
  // The embedded table pools evidence by index and omits the layout box constants; decode restores both.
  return decodeArchitecturePayload(
    JSON.parse(match[1]) as ArchitectureExplorerPayload,
  ) as unknown as ExplorerPayload;
}

describe('a workspace map that drills from repositories down to symbols', () => {
  const firstHtml = join(scratch, 'run-a', 'explorer.html');
  const secondHtml = join(scratch, 'run-b', 'explorer.html');
  const modelPath = join(scratch, 'run-a', 'explorer.json');
  const args = [
    'architecture',
    'explore',
    '--topology',
    FIXTURE,
    '--title',
    'Workspace architecture',
    '--system-name',
    'microservices',
    '--commit',
    'abc1234',
    '--json',
    modelPath,
  ];

  it('runs from the real CLI over the real two-repository fixture and prints the measured summary', () => {
    const first = runCli([...args, '-o', firstHtml]);
    expect(first.status, first.stderr).toBe(0);
    expect(first.stderr).toContain(`Wrote ${firstHtml}`);
    expect(first.stdout).toContain('top-level repositories across 5 levels; validation 0 issue(s)');

    const model = JSON.parse(readFileSync(modelPath, 'utf8')) as ArchitectureExplorer;
    expect(validateArchitectureExplorer(model)).toEqual([]);
    expect(first.stdout).toContain(
      `Architecture explorer: ${String(model.nodes.length)} nodes, ${String(model.relations.length)} facts`,
    );
    // 49 real import edges across the fixture, two top-level repositories.
    expect(model.relations.length).toBeGreaterThanOrEqual(49);
    expect(first.stdout).toContain('2 top-level repositories');
    expect(model.title).toBe('Workspace architecture');
    expect(model.commit).toBe('abc1234');
  });

  it('is byte-identical across two runs and opens with no network', () => {
    const second = runCli([...args, '-o', secondHtml]);
    expect(second.status, second.stderr).toBe(0);
    const a = readFileSync(firstHtml, 'utf8');
    const b = readFileSync(secondHtml, 'utf8');
    expect(a).toBe(b);
    expect(a).toMatch(/^<!DOCTYPE html>/);
    // Only the SVG namespace identifier carries a URL; the page itself requests nothing.
    expect(a.replaceAll('http://www.w3.org/2000/svg', '')).not.toMatch(/https?:\/\//);
    expect(a).not.toMatch(/<script[^>]+src=/i);
    expect(a).not.toMatch(/<link[^>]+href=/i);
    expect(a).toContain('<svg');
    expect(a).toContain('id="up"');
    expect(a).toContain('data-panorama');
    expect(a).toContain('data-viewer');
  });

  it('opens on the semantic system map: repository nodes plus upstream and downstream roles', () => {
    const payload = embeddedPayload(readFileSync(firstHtml, 'utf8'));
    expect(payload.explorer.version).toBe('1.0');
    expect(payload.explorer.root).toBe('system.microservices');
    expect(payload.explorer.validationIssues).toBe(0);
    expect(payload.explorer.issues).toEqual([]);
    expect(payload.explorer.specification.levels).toEqual([...ARCHITECTURE_LEVELS]);

    const root = payload.views[payload.explorer.root]?.view;
    if (root === undefined) throw new Error('root view missing');
    expect(root.scopeName).toBe('microservices');
    expect(root.level).toBe(0);
    expect(root.levelLabel).toBe('System');
    expect(root.nextLevelLabel).toBe('Repositories / services');
    expect(root.nodes.map((node) => node.name).sort()).toEqual([
      'pallets/flask',
      'pallets/werkzeug',
    ]);
    expect(root.nodes.every((node) => node.kind === 'repository' && node.expandable)).toBe(true);
    expect(root.edges).toHaveLength(1);
    expect(root.edges[0]?.source).toContain('repo.pallets.flask');
    expect(root.edges[0]?.target).toContain('repo.pallets.werkzeug');
    expect(root.edges[0]?.count).toBeGreaterThanOrEqual(49);
    expect(root.edges[0]?.evidence.length).toBeGreaterThan(0);
    // Semantic roles are presented before any drill-down: flask depends on werkzeug, not the reverse.
    expect(root.upstream).toEqual([
      expect.objectContaining({ repo: 'pallets/werkzeug', kinds: ['import'] }),
    ]);
    expect(root.downstream).toEqual([
      expect.objectContaining({ repo: 'pallets/flask', kinds: ['import'] }),
    ]);
    const html = readFileSync(firstHtml, 'utf8');
    expect(html).toContain('Upstream (providers we depend on)');
    expect(html).toContain('Downstream (consumers that depend on us)');
  });

  it('makes every node in the model a drill-down scope with a breadcrumb back to the system', () => {
    const payload = embeddedPayload(readFileSync(firstHtml, 'utf8'));
    const model = JSON.parse(readFileSync(modelPath, 'utf8')) as ArchitectureExplorer;
    expect(Object.keys(payload.views).sort()).toEqual(model.nodes.map((node) => node.fqn).sort());

    const levelsByNode = new Map<string, number>();
    for (const [scope, entry] of Object.entries(payload.views)) {
      expect(entry.view.scope).toBe(scope);
      const trail = entry.view.breadcrumb;
      expect(trail[0]?.fqn).toBe('system.microservices');
      expect(trail[trail.length - 1]?.fqn).toBe(scope);
      expect(trail.length).toBe(entry.view.level + 1);
      for (const crumb of trail) expect(payload.views[crumb.fqn]).toBeDefined();
      levelsByNode.set(entry.view.scopeName, entry.view.level);
    }

    const levelCounts = new Map<number, number>();
    for (const entry of Object.values(payload.views)) {
      levelCounts.set(entry.view.level, (levelCounts.get(entry.view.level) ?? 0) + 1);
    }
    // Every one of the five levels is represented: system, repositories, packages, files, symbols.
    for (const level of [0, 1, 2, 3, 4]) expect(levelCounts.get(level) ?? 0).toBeGreaterThan(0);
  });

  it('drills repository -> package -> file -> symbol with evidence and external boundary nodes', () => {
    const payload = embeddedPayload(readFileSync(firstHtml, 'utf8'));
    const flaskScope = 'system.microservices.repo.pallets.flask';
    const repo = payload.views[flaskScope]?.view;
    if (repo === undefined) throw new Error('flask repository view missing');
    expect(repo.level).toBe(1);
    expect(repo.levelLabel).toBe('Repositories / services');
    expect(repo.nextLevelLabel).toBe('Modules / packages');
    expect(repo.upstream).toEqual([
      expect.objectContaining({ repo: 'pallets/werkzeug', kinds: ['import'] }),
    ]);
    expect(repo.downstream).toEqual([]);

    const external = repo.nodes.filter((node) => node.external);
    expect(external.length).toBeGreaterThan(0);
    expect(external.every((node) => !node.expandable && node.fqn.startsWith('external.'))).toBe(
      true,
    );
    expect(repo.edges.some((edge) => edge.external)).toBe(true);
    for (const edge of repo.edges) {
      expect(edge.evidence.length).toBeGreaterThan(0);
      expect(edge.evidence.every((entry) => entry.path.length > 0)).toBe(true);
    }

    // Follow one package -> file -> symbol path inside flask until a leaf's incident list.
    let current =
      payload.views['system.microservices.repo.pallets.flask.pkg.examples.tutorial.flaskr'];
    if (current === undefined) throw new Error('flaskr package view missing');
    expect(current.view.level).toBe(2);
    expect(current.view.levelLabel).toBe('Modules / packages');
    const fileScope = current.view.nodes.find((node) => node.kind === 'file')?.fqn;
    if (fileScope === undefined) throw new Error('flaskr package has no file child');
    current = payload.views[fileScope];
    if (current === undefined) throw new Error('file view missing');
    expect(current.view.level).toBe(3);
    expect(current.view.levelLabel).toBe('Files');
    expect(current.view.nextLevelLabel).toBe('Symbols');
    const symbolScope = current.view.nodes.find((node) => node.kind === 'symbol')?.fqn;
    if (symbolScope === undefined) throw new Error('file has no symbol child');
    current = payload.views[symbolScope];
    if (current === undefined) throw new Error('symbol view missing');
    expect(current.view.level).toBe(4);
    expect(current.view.levelLabel).toBe('Symbols');
    expect(current.view.nextLevelLabel).toBeNull();
    expect(current.view.breadcrumb.map((crumb) => crumb.level)).toEqual([0, 1, 2, 3, 4]);
    expect(current.view.incident.length).toBeGreaterThan(0);
    for (const fact of current.view.incident) {
      expect(['upstream', 'downstream']).toContain(fact.direction);
      expect(fact.other).toContain('system.');
      expect(fact.evidence.length).toBeGreaterThan(0);
      expect(fact.evidence.every((entry) => entry.path.length > 0)).toBe(true);
    }
  });

  it('lays every view out on distinct positions with upstream providers to the left', () => {
    const payload = embeddedPayload(readFileSync(firstHtml, 'utf8'));
    for (const entry of Object.values(payload.views)) {
      const positions = entry.layout.nodes;
      expect(positions).toHaveLength(entry.view.nodes.length);
      const seen = new Set(positions.map((node) => `${String(node.x)}:${String(node.y)}`));
      expect(seen.size).toBe(positions.length);
      for (const node of positions) {
        expect(node.x).toBeGreaterThanOrEqual(0);
        expect(node.y).toBeGreaterThanOrEqual(0);
        expect(node.x + node.width).toBeLessThanOrEqual(entry.layout.width);
        expect(node.y + node.height).toBeLessThanOrEqual(entry.layout.height);
      }
      const byFqn = new Map(positions.map((node) => [node.fqn, node]));
      for (const edge of entry.view.edges) {
        const source = byFqn.get(edge.source);
        const target = byFqn.get(edge.target);
        if (source === undefined || target === undefined) continue;
        if (source.column !== target.column) expect(source.column).toBeGreaterThan(target.column);
      }
    }
  });

  it('renders real clickable affordances for drill-down, breadcrumbs, edges and the parent button', () => {
    const html = readFileSync(firstHtml, 'utf8');
    expect(html).toContain('data-drill="\' + esc(node.fqn) + \'"');
    expect(html).toContain('data-scope="\' + esc(crumb.fqn) + \'"');
    expect(html).toContain('data-edge="\' + esc(edge.id) + \'"');
    expect(html).toContain('data-edge-row="\' + esc(edge.id) + \'"');
    expect(html).toContain('data-fqn-row="\' + esc(node.fqn) + \'"');
    expect(html).toContain("getElementById('up').addEventListener('click'");
    expect(html).toContain("for (const el of svg.querySelectorAll('[data-drill]'))");
    expect(html).toContain("event.key === 'Enter' || event.key === ' '");
    expect(html).toContain(
      'system → repositories → modules → files → symbols, each view backed by file evidence',
    );
    expect(html).toContain('G0 valid');
    expect(html).toContain('aria-label="Breadcrumb"');
  });

  it('presents HTTP and event relationships semantically across four microservices', () => {
    const topologyPath = join(scratch, 'microservices-topology.json');
    writeFileSync(
      topologyPath,
      JSON.stringify({
        topology: {
          edges: [
            {
              consumerRepo: 'shop/web',
              providerRepo: 'shop/orders',
              kind: 'http',
              symbols: ['POST /orders'],
              consumerFiles: ['web/src/checkout.ts'],
              providerFiles: ['orders/src/http.ts'],
            },
            {
              consumerRepo: 'shop/orders',
              providerRepo: 'shop/inventory',
              kind: 'http',
              symbols: ['GET /stock'],
              consumerFiles: ['orders/src/inventory-client.ts'],
              providerFiles: ['inventory/src/routes.ts'],
            },
            {
              consumerRepo: 'shop/orders',
              providerRepo: 'shop/billing',
              kind: 'event',
              symbols: ['OrderPlaced'],
              consumerFiles: ['orders/src/publisher.ts'],
              providerFiles: ['billing/src/subscriber.ts'],
            },
          ],
        },
      }),
    );
    const htmlPath = join(scratch, 'microservices.html');
    const outcome = runCli([
      'architecture',
      'explore',
      '--topology',
      topologyPath,
      '-o',
      htmlPath,
      '--system-name',
      'shop',
    ]);
    expect(outcome.status, outcome.stderr).toBe(0);
    const payload = embeddedPayload(readFileSync(htmlPath, 'utf8'));
    const root = payload.views['system.shop']?.view;
    if (root === undefined) throw new Error('shop root view missing');
    expect(root.nodes.map((node) => node.name).sort()).toEqual([
      'shop/billing',
      'shop/inventory',
      'shop/orders',
      'shop/web',
    ]);
    const labels = new Set(root.edges.map((edge) => edge.label));
    expect(labels).toEqual(new Set(['HTTP request', 'subscribes to events']));
    expect(root.upstream.map((entry) => entry.repo).sort()).toEqual([
      'shop/billing',
      'shop/inventory',
      'shop/orders',
    ]);
    expect(root.downstream.map((entry) => entry.repo).sort()).toEqual(['shop/orders', 'shop/web']);

    const orders = payload.views['system.shop.repo.shop.orders']?.view;
    if (orders === undefined) throw new Error('orders repository view missing');
    expect(orders.upstream).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ repo: 'shop/inventory', kinds: ['http'] }),
        expect.objectContaining({ repo: 'shop/billing', kinds: ['event'] }),
      ]),
    );
    expect(orders.downstream).toEqual([
      expect.objectContaining({ repo: 'shop/web', kinds: ['http'] }),
    ]);
    // The package view carries both the evidence file paths of every cross-repo relation.
    const pkgScope = Object.keys(payload.views).find((scope) =>
      scope.startsWith('system.shop.repo.shop.orders.pkg.'),
    );
    if (pkgScope === undefined) throw new Error('orders package scope missing');
    const pkg = payload.views[pkgScope]?.view;
    if (pkg === undefined) throw new Error('orders package view missing');
    const evidence = new Set(pkg.edges.flatMap((edge) => edge.evidence.map((entry) => entry.path)));
    expect(evidence.has('orders/src/inventory-client.ts')).toBe(true);
    expect(evidence.has('orders/src/publisher.ts')).toBe(true);
  });

  it('refuses a missing required option and a malformed topology without writing a page', () => {
    const missing = runCli(['architecture', 'explore', '-o', join(scratch, 'never.html')]);
    expect(missing.status).not.toBe(0);
    expect(missing.stderr).toContain(
      'one of --topology <file> or --workspace <repo>=<directory> is required',
    );

    const badPath = join(scratch, 'bad-topology.json');
    writeFileSync(
      badPath,
      JSON.stringify({
        edges: [{ consumerRepo: 'a/b', providerRepo: 'c/d', kind: 'carrier-pigeon', symbols: [] }],
      }),
    );
    const refused = runCli([
      'architecture',
      'explore',
      '--topology',
      badPath,
      '-o',
      join(scratch, 'never.html'),
    ]);
    expect(refused.status).toBe(2);
    expect(refused.stdout).toBe('');
    expect(refused.stderr).toContain('[code-analyzer]');
    expect(refused.stderr).toContain('"kind" must be one of import, call, http, event, schema');
  });

  it('reproduces the committed fidelity record and refuses drift through the checker CLI', () => {
    const committed = JSON.parse(
      readFileSync(join(ROOT, 'benchmarks', 'architecture-explorer-fidelity.json'), 'utf8'),
    ) as unknown;
    expect(measureArchitectureExplorer(readFileSync(FIXTURE, 'utf8'))).toEqual(committed);
    const checked = spawnSync(TSX, ['scripts/architecture-explorer-fidelity.ts', '--check'], {
      cwd: ROOT,
      encoding: 'utf8',
      env: { ...process.env, TSX_TSCONFIG_PATH: 'tsconfig.tests.json' },
    });
    expect(checked.status, checked.stderr).toBe(0);
    expect(checked.stdout).toContain(
      'ARCHITECTURE-EXPLORER edgeF1=1 evidenceRecall=1 roleAccuracy=1 scopes=169 overlaps=0 deterministic=true evidenceReopenable=22/22 drift=+1-1 differential=3/4 queue=2 mojoFm=0.342105 boundaryF1=0.831169',
    );
    const record = committed as {
      recovery: {
        files: number;
        mojoFm: number;
        boundaryF1: number;
        mojoFmLower: number;
        mojoFmUpper: number;
        boundaryF1Lower: number;
        boundaryF1Upper: number;
        deterministic: boolean;
      };
    };
    expect(record.recovery).toMatchObject({
      files: 39,
      mojoFm: 0.342105,
      boundaryF1: 0.831169,
      deterministic: true,
    });
    expect(record.recovery.mojoFmLower).toBeLessThanOrEqual(record.recovery.mojoFm);
    expect(record.recovery.mojoFmUpper).toBeGreaterThanOrEqual(record.recovery.mojoFm);
    expect(record.recovery.boundaryF1Lower).toBeLessThanOrEqual(record.recovery.boundaryF1);
    expect(record.recovery.boundaryF1Upper).toBeGreaterThanOrEqual(record.recovery.boundaryF1);
  });
});
