// The user story: I have a traced cross-repository topology and the checkouts at hand; before publishing the
// architecture map I want to know which edges the code itself corroborates and which discrepancies need review.
// This walks the delivered CLI: `architecture reconcile` scans the checkouts independently of the topology, prints
// a classified conflict queue with file:line markers, writes JSON and a self-contained reconciliation page, exits 2
// while the queue is non-empty and exits 0 once the discrepancies are resolved.

import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..', '..');
const TSX = join(ROOT, 'node_modules', '.bin', 'tsx');
const WORKSPACE = join(ROOT, 'tests', 'fixtures', 'architecture-workspace');

const scratch = mkdtempSync(join(tmpdir(), 'architecture-reconcile-e2e-'));
cpSync(join(WORKSPACE, 'repos'), join(scratch, 'repos'), { recursive: true });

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

function sourceArgs(): string[] {
  return [
    '--source',
    `acme/orders=${join(scratch, 'repos', 'orders')}`,
    '--source',
    `acme/inventory=${join(scratch, 'repos', 'inventory')}`,
    '--source',
    `acme/ledger=${join(scratch, 'repos', 'ledger')}`,
  ];
}

describe('architecture reconciliation over real checkouts', () => {
  it('lists corroborated facts and a classified conflict queue, writing JSON and an SPA', () => {
    const jsonFile = join(scratch, 'differential.json');
    const htmlFile = join(scratch, 'reconciliation.html');
    const outcome = runCli([
      'architecture',
      'reconcile',
      '--topology',
      join(WORKSPACE, 'topology.json'),
      ...sourceArgs(),
      '--json',
      jsonFile,
      '--html',
      htmlFile,
    ]);
    expect(outcome.status).toBe(2);
    expect(outcome.stdout).toContain(
      'Architecture differential: 4 topology fact(s), 4 derived from sources, corroborated 3 (75.0%), queue 2',
    );
    expect(outcome.stdout).toContain(
      'source-only acme/orders -> acme/ledger [import] acme/orders:package.json:4',
    );
    expect(outcome.stdout).toContain('kind-mismatch acme/orders -> acme/inventory [event]');
    expect(outcome.stderr).toContain('differential queue holds 2 entrie(s)');

    const differential = JSON.parse(readFileSync(jsonFile, 'utf8')) as {
      corroborated: number;
      agreements: Array<{ kind: string; markers: Array<{ parser: string }> }>;
      queue: Array<{ classification: string }>;
    };
    expect(differential.corroborated).toBe(3);
    expect(differential.agreements.map((entry) => entry.kind)).toEqual(['call', 'schema', 'http']);
    expect(differential.agreements[0]?.markers[0]?.parser).toBe('module-import');
    expect(differential.queue.map((entry) => entry.classification)).toEqual([
      'kind-mismatch',
      'source-only',
    ]);

    const html = readFileSync(htmlFile, 'utf8');
    expect(html).toContain('Architecture reconciliation');
    expect(html).toContain('Conflict queue');
    expect(html).toContain('Corroborated facts');
    expect(html).not.toMatch(/https?:\/\//);
  });

  it('grows the queue when a checkout introduces a new cross-repository reference', () => {
    const ordersClient = join(scratch, 'repos', 'orders', 'src', 'ledger-client.ts');
    writeFileSync(
      ordersClient,
      "import { applyLedgerEntry } from '@acme/ledger';\nexport function forward(): string {\n  return applyLedgerEntry('a', 1);\n}\n",
      'utf8',
    );
    const outcome = runCli([
      'architecture',
      'reconcile',
      '--topology',
      join(WORKSPACE, 'topology.json'),
      ...sourceArgs(),
    ]);
    expect(outcome.status).toBe(2);
    expect(outcome.stdout).toContain('derived from sources');
    expect(outcome.stdout).toContain('source-only acme/orders -> acme/ledger [call]');
    rmSync(ordersClient, { force: true });
  });

  it('exits 0 once the manifest discrepancy is removed and the topology carries only corroborated facts', () => {
    const manifest = join(scratch, 'repos', 'orders', 'package.json');
    writeFileSync(manifest, '{ "name": "@acme/orders" }\n', 'utf8');
    const fixture = JSON.parse(readFileSync(join(WORKSPACE, 'topology.json'), 'utf8')) as {
      edges: Array<Record<string, unknown>>;
    };
    const topologyFile = join(scratch, 'topology-reconciled.json');
    writeFileSync(
      topologyFile,
      JSON.stringify({ edges: fixture.edges.filter((edge) => edge['kind'] !== 'event') }),
      'utf8',
    );
    const outcome = runCli([
      'architecture',
      'reconcile',
      '--topology',
      topologyFile,
      ...sourceArgs(),
    ]);
    expect(outcome.status, outcome.stderr).toBe(0);
    expect(outcome.stdout).toContain('corroborated 3 (100.0%), queue 0');
    expect(outcome.stderr).not.toContain('[code-analyzer]');
  });

  it('refuses a source declaration without a checkout mapping', () => {
    const outcome = runCli([
      'architecture',
      'reconcile',
      '--topology',
      join(WORKSPACE, 'topology.json'),
      '--source',
      'acme/orders',
    ]);
    expect(outcome.status).toBe(2);
    expect(outcome.stderr).toContain('--source must be <repo>=<directory>');
  });
});
