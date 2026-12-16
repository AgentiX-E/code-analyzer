// @code-analyzer — CLI contract for architecture reconciliation (R-279)
//
// `architecture reconcile` compares a traced topology with the edges derived independently from checkouts. These
// tests drive the command entry point on real files: the fixture workspace yields a non-empty conflict queue and
// exit code 2, a reconciled workspace exits 0, and missing arguments or unreadable sources fail closed.

import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  executeArchitectureReconcileCommand,
  runArchitectureReconcile,
} from '../../../packages/cli/src/commands/architecture-explore.js';

const ROOT = join(__dirname, '..', '..', '..');
const WORKSPACE = join(ROOT, 'tests', 'fixtures', 'architecture-workspace');
const TOPOLOGY = join(WORKSPACE, 'topology.json');

const scratchDirs: string[] = [];

afterEach(() => {
  for (const dir of scratchDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function scratch(): string {
  const dir = mkdtempSync(join(tmpdir(), 'arch-reconcile-cli-'));
  scratchDirs.push(dir);
  cpSync(join(WORKSPACE, 'repos'), join(dir, 'repos'), { recursive: true });
  return dir;
}

function sourceArgs(base: string): string[] {
  return [
    '--source',
    `acme/orders=${join(base, 'repos', 'orders')}`,
    '--source',
    `acme/inventory=${join(base, 'repos', 'inventory')}`,
    '--source',
    `acme/ledger=${join(base, 'repos', 'ledger')}`,
  ];
}

describe('architecture reconcile command', () => {
  it('reports the two deliberate discrepancies with exit code 2 and writes JSON and HTML', () => {
    const base = scratch();
    const jsonFile = join(base, 'out', 'differential.json');
    const htmlFile = join(base, 'out', 'reconcile.html');
    const outcome = executeArchitectureReconcileCommand({
      topology: TOPOLOGY,
      source: sourceArgs(base).filter((_, index) => index % 2 === 1),
      json: jsonFile,
      html: htmlFile,
      title: 'R-279 reconciliation',
    });
    expect(outcome.exitCode).toBe(2);
    expect(outcome.stdout).toContain(
      'Architecture differential: 4 topology fact(s), 4 derived from sources, corroborated 3 (75.0%), queue 2 (topology-only 0, source-only 1, kind-mismatch 1)',
    );
    expect(outcome.stdout).toContain(
      '  kind-mismatch acme/orders -> acme/inventory [event] no source marker',
    );
    expect(outcome.stdout).toContain(
      '  source-only acme/orders -> acme/ledger [import] acme/orders:package.json:4 (package-json @acme/ledger)',
    );
    expect(outcome.stderr).toContain(`Wrote ${jsonFile}`);
    expect(outcome.stderr).toContain(`Wrote ${htmlFile}`);
    expect(outcome.stderr).toContain('differential queue holds 2 entrie(s)');

    const written = JSON.parse(readFileSync(jsonFile, 'utf8')) as { queueLength: number };
    expect(written.queueLength).toBe(2);
    const html = readFileSync(htmlFile, 'utf8');
    expect(html).toContain('R-279 reconciliation');
    expect(html).toContain('kind-mismatch');
    expect(html).not.toMatch(/https?:\/\//);
  });

  it('exits 0 with an empty queue once the manifest discrepancy is removed and the topology matches', () => {
    const base = scratch();
    writeFileSync(
      join(base, 'repos', 'orders', 'package.json'),
      '{ "name": "@acme/orders" }\n',
      'utf8',
    );
    const topologyFile = join(base, 'topology-reconciled.json');
    const full = JSON.parse(readFileSync(TOPOLOGY, 'utf8')) as {
      edges: Array<Record<string, unknown>>;
    };
    writeFileSync(
      topologyFile,
      JSON.stringify({
        edges: full.edges.filter((edge) => edge['kind'] !== 'event'),
      }),
      'utf8',
    );
    const outcome = executeArchitectureReconcileCommand({
      topology: topologyFile,
      source: sourceArgs(base).filter((_, index) => index % 2 === 1),
    });
    expect(outcome.exitCode).toBe(0);
    expect(outcome.stdout).toContain(
      'corroborated 3 (100.0%), queue 0 (topology-only 0, source-only 0, kind-mismatch 0)',
    );
    expect(outcome.stderr).toBe('');
  });

  it('fails closed when the topology or source arguments are missing or invalid', () => {
    const base = scratch();
    expect(executeArchitectureReconcileCommand({}).stderr).toContain(
      '[code-analyzer] --topology <file> is required',
    );
    const missingSource = executeArchitectureReconcileCommand({ topology: TOPOLOGY });
    expect(missingSource.exitCode).toBe(2);
    expect(missingSource.stderr).toContain('at least one --source <repo>=<directory> is required');
    const invalid = executeArchitectureReconcileCommand({
      topology: join(base, 'missing.json'),
      source: [`acme/orders=${join(base, 'repos', 'orders')}`],
    });
    expect(invalid.exitCode).toBe(2);
    expect(invalid.stderr).toContain('[code-analyzer]');
  });

  it('renders the reconciliation page with the default title when --title is omitted', () => {
    const base = scratch();
    const htmlFile = join(base, 'default-title.html');
    const outcome = executeArchitectureReconcileCommand({
      topology: TOPOLOGY,
      source: [
        `acme/orders=${join(base, 'repos', 'orders')}`,
        `acme/inventory=${join(base, 'repos', 'inventory')}`,
        `acme/ledger=${join(base, 'repos', 'ledger')}`,
      ],
      html: htmlFile,
    });
    expect(outcome.exitCode).toBe(2);
    expect(outcome.stderr).toContain(`Wrote ${htmlFile}`);
    const html = readFileSync(htmlFile, 'utf8');
    expect(html).toMatch(/^<!doctype html>/i);
    expect(html).toContain('<title>Architecture reconciliation</title>');
  });

  it('stringifies a non-Error thrown while reading reconcile options', () => {
    const raw: Record<string, unknown> = {};
    Object.defineProperty(raw, 'topology', {
      enumerable: true,
      get(): string {
        // eslint-disable-next-line @typescript-eslint/only-throw-error
        throw 'raw failure';
      },
    });
    expect(executeArchitectureReconcileCommand(raw)).toEqual({
      stdout: '',
      stderr: '[code-analyzer] raw failure\n',
      exitCode: 2,
    });
  });

  it('writes JSON without HTML when only --json is requested', () => {
    const base = scratch();
    const jsonFile = join(base, 'only.json');
    const differential = runArchitectureReconcile({
      topologyFile: TOPOLOGY,
      sources: [
        `acme/orders=${join(base, 'repos', 'orders')}`,
        `acme/inventory=${join(base, 'repos', 'inventory')}`,
        `acme/ledger=${join(base, 'repos', 'ledger')}`,
      ],
      jsonFile,
    });
    expect(differential.queueLength).toBe(2);
    expect(
      (JSON.parse(readFileSync(jsonFile, 'utf8')) as { corroborated: number }).corroborated,
    ).toBe(3);
    const outcome = executeArchitectureReconcileCommand({
      topology: TOPOLOGY,
      source: [
        `acme/orders=${join(base, 'repos', 'orders')}`,
        `acme/inventory=${join(base, 'repos', 'inventory')}`,
        `acme/ledger=${join(base, 'repos', 'ledger')}`,
      ],
      json: jsonFile,
    });
    expect(outcome.stderr).toContain(`Wrote ${jsonFile}`);
    expect(outcome.stderr).not.toContain('.html');
  });
});
