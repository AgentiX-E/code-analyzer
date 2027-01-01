// The user story: I own three checkouts and I want the architecture map without writing a topology document by hand.
// `architecture explore --workspace owner/name=checkout ...` indexes the checkouts into the topology, pins every
// evidence entry to the commit in the same invocation, and writes the same self-contained page; `architecture verify`
// then re-opens that pinned model and refuses a changed byte. Every step runs the delivered CLI over real files.
//
// The fixture workspace has one cross-repository import out of the box (inventory -> ledger). This story adds one
// more in a scratch copy (orders -> ledger) so all three repositories appear in the map.

import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import {
  validateArchitectureExplorer,
  type ArchitectureExplorer,
} from '@code-analyzer/intelligence';

const ROOT = join(__dirname, '..', '..');
const TSX = join(ROOT, 'node_modules', '.bin', 'tsx');
const WORKSPACE = join(ROOT, 'tests', 'fixtures', 'architecture-workspace');
const COMMIT = '0123456789abcdef0123456789abcdef01234567';

const scratch = mkdtempSync(join(tmpdir(), 'architecture-workspace-e2e-'));
cpSync(join(WORKSPACE, 'repos'), join(scratch, 'repos'), { recursive: true });

// One extra cross-repository import so the derived topology spans all three checkouts.
const orderService = join(scratch, 'repos', 'orders', 'src', 'order-service.ts');
writeFileSync(
  orderService,
  readFileSync(orderService, 'utf8')
    .replace(
      "import { publishOrderPlaced } from './publisher';",
      "import { publishOrderPlaced } from './publisher';\nimport { applyLedgerEntry } from '@acme/ledger/src/ledger-api';",
    )
    .replace(
      '  const reservation = reserveStock(sku, quantity);',
      '  const reservation = reserveStock(sku, quantity);\n  applyLedgerEntry(sku, quantity);',
    ),
  'utf8',
);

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

function workspaceArgs(): string[] {
  return ['orders', 'inventory', 'ledger'].flatMap((name) => [
    '--workspace',
    `acme/${name}=${join(scratch, 'repos', name)}`,
  ]);
}

function sourceArgs(): string[] {
  return ['orders', 'inventory', 'ledger'].flatMap((name) => [
    '--source',
    `acme/${name}=${join(scratch, 'repos', name)}`,
  ]);
}

function embeddedPayload(html: string): {
  explorer: { root: string; title: string; commit: string | null; validationIssues: number };
  views: Record<string, { view: { nodes: { name: string; external: boolean }[] } }>;
} {
  const match = /^const DATA = (.*);$/m.exec(html);
  if (match?.[1] === undefined) throw new Error('html has no embedded DATA');
  return JSON.parse(match[1]) as never;
}

describe('a workspace compiles straight into the pinned architecture map', () => {
  const htmlFile = join(scratch, 'out', 'workspace-map.html');
  const jsonFile = join(scratch, 'out', 'workspace-map.json');
  let explorer: ArchitectureExplorer;

  it('indexes the checkouts, pins every evidence entry and prints the measured summary', () => {
    const outcome = runCli([
      'architecture',
      'explore',
      ...workspaceArgs(),
      '--commit',
      COMMIT,
      '--title',
      'Workspace architecture',
      '--system-name',
      'acme',
      '--json',
      jsonFile,
      '-o',
      htmlFile,
    ]);
    expect(outcome.status, outcome.stderr).toBe(0);
    expect(outcome.stderr).toContain(`Wrote ${htmlFile}`);
    expect(outcome.stderr).not.toContain('[code-analyzer]');
    expect(outcome.stdout).toContain(
      '3 top-level repositories across 5 levels; validation 0 issue(s)',
    );
    const match = /evidence (\d+)\/(\d+) located at ([0-9a-f]{40})/.exec(outcome.stdout);
    expect(match, outcome.stdout).not.toBeNull();
    expect(match?.[1]).toBe(match?.[2]);
    expect(Number(match?.[1])).toBeGreaterThan(0);
    expect(match?.[3]).toBe(COMMIT);

    explorer = JSON.parse(readFileSync(jsonFile, 'utf8')) as ArchitectureExplorer;
    expect(validateArchitectureExplorer(explorer)).toEqual([]);
    expect(explorer.title).toBe('Workspace architecture');
    expect(explorer.root).toBe('system.acme');
    expect(explorer.commit).toBe(COMMIT);
    const repositories = explorer.nodes
      .filter((node) => node.kind === 'repository')
      .map((node) => node.name)
      .sort();
    expect(repositories).toEqual(['acme/inventory', 'acme/ledger', 'acme/orders']);
    expect(explorer.relations.length).toBeGreaterThanOrEqual(2);
    for (const relation of explorer.relations) {
      expect(relation.kind).toBe('import');
      expect(relation.target).toContain('acme.ledger');
      for (const entry of relation.evidence) {
        expect(entry.commit).toBe(COMMIT);
        expect(entry.contentSha256).toMatch(/^[0-9a-f]{64}$/);
        expect(entry.repo).toMatch(/^acme\/(orders|inventory|ledger)$/);
      }
    }
    expect(
      explorer.relations.some(
        (relation) =>
          relation.source.includes('acme.orders') && relation.target.includes('acme.ledger'),
      ),
    ).toBe(true);
    expect(
      explorer.relations.some(
        (relation) =>
          relation.source.includes('acme.inventory') && relation.target.includes('acme.ledger'),
      ),
    ).toBe(true);
  });

  it('writes one self-contained, byte-identical SPA opening on the semantic roles', () => {
    const secondHtml = join(scratch, 'out', 'workspace-map-again.html');
    const second = runCli([
      'architecture',
      'explore',
      ...workspaceArgs(),
      '--commit',
      COMMIT,
      '--title',
      'Workspace architecture',
      '--system-name',
      'acme',
      '-o',
      secondHtml,
    ]);
    expect(second.status, second.stderr).toBe(0);
    const firstHtml = readFileSync(htmlFile, 'utf8');
    expect(readFileSync(secondHtml, 'utf8')).toBe(firstHtml);
    expect(firstHtml).toMatch(/^<!DOCTYPE html>/);
    expect(firstHtml.replaceAll('http://www.w3.org/2000/svg', '')).not.toMatch(/https?:\/\//);
    expect(firstHtml).not.toMatch(/<script[^>]+src=/i);
    expect(firstHtml).not.toMatch(/<link[^>]+href=/i);
    expect(firstHtml).toContain('const DATA = ');
    expect(firstHtml).toContain('Upstream (providers we depend on)');

    const payload = embeddedPayload(firstHtml);
    expect(payload.explorer.root).toBe('system.acme');
    expect(payload.explorer.commit).toBe(COMMIT);
    expect(payload.explorer.validationIssues).toBe(0);
    const root = payload.views['system.acme']?.view;
    if (root === undefined) throw new Error('root view missing');
    expect(root.nodes.map((node) => node.name).sort()).toEqual([
      'acme/inventory',
      'acme/ledger',
      'acme/orders',
    ]);
    expect(root.nodes.every((node) => !node.external)).toBe(true);
  });

  it('re-opens the pinned map with verify and refuses one changed byte until restored', () => {
    const ok = runCli([
      'architecture',
      'verify',
      '--explorer',
      jsonFile,
      '--commit',
      COMMIT,
      ...sourceArgs(),
    ]);
    expect(ok.status, ok.stderr).toBe(0);
    expect(ok.stdout).toMatch(
      new RegExp(`^Architecture evidence: \\d+ entries reopenable at ${COMMIT}\\n$`),
    );
    const pinned = Number(ok.stdout.split(' ')[2]);
    expect(pinned).toBeGreaterThan(0);

    const target = join(scratch, 'repos', 'ledger', 'src', 'ledger-api.ts');
    const original = readFileSync(target, 'utf8');
    writeFileSync(target, `${original} `, 'utf8');
    const tampered = runCli([
      'architecture',
      'verify',
      '--explorer',
      jsonFile,
      '--commit',
      COMMIT,
      ...sourceArgs(),
    ]);
    expect(tampered.status).toBe(2);
    expect(tampered.stderr).toContain('evidence verification failed');
    expect(tampered.stderr).toContain('content-sha256-mismatch');
    writeFileSync(target, original, 'utf8');
    const restored = runCli([
      'architecture',
      'verify',
      '--explorer',
      jsonFile,
      '--commit',
      COMMIT,
      ...sourceArgs(),
    ]);
    expect(restored.status, restored.stderr).toBe(0);
  });

  it('leaves the map unpinned when no commit is passed and refuses every malformed invocation', () => {
    const unpinnedHtml = join(scratch, 'out', 'unpinned.html');
    const unpinnedJson = join(scratch, 'out', 'unpinned.json');
    const unpinned = runCli([
      'architecture',
      'explore',
      ...workspaceArgs(),
      '--system-name',
      'acme',
      '--json',
      unpinnedJson,
      '-o',
      unpinnedHtml,
    ]);
    expect(unpinned.status, unpinned.stderr).toBe(0);
    expect(unpinned.stdout).not.toContain('evidence');
    const model = JSON.parse(readFileSync(unpinnedJson, 'utf8')) as ArchitectureExplorer;
    expect(model.commit).toBeNull();

    const badCommitHtml = join(scratch, 'out', 'bad-commit.html');
    const badCommit = runCli([
      'architecture',
      'explore',
      ...workspaceArgs(),
      '--commit',
      'abc123',
      '-o',
      badCommitHtml,
    ]);
    expect(badCommit.status).toBe(2);
    expect(badCommit.stderr).toContain(
      '--commit <40-hex sha> is required to pin evidence from --workspace',
    );
    expect(existsSync(badCommitHtml)).toBe(false);

    const both = runCli([
      'architecture',
      'explore',
      '--topology',
      join(WORKSPACE, 'topology.json'),
      ...workspaceArgs(),
      '-o',
      join(scratch, 'out', 'both.html'),
    ]);
    expect(both.status).toBe(2);
    expect(both.stderr).toContain('pass either --topology or --workspace, not both');

    const ghost = runCli([
      'architecture',
      'explore',
      '--workspace',
      `acme/ghost=${join(scratch, 'repos', 'ghost')}`,
      '-o',
      join(scratch, 'out', 'ghost.html'),
    ]);
    expect(ghost.status).toBe(2);
    expect(ghost.stderr).toContain('workspace checkout is not a directory: acme/ghost=');

    const neither = runCli(['architecture', 'explore', '-o', join(scratch, 'out', 'neither.html')]);
    expect(neither.status).toBe(2);
    expect(neither.stderr).toContain(
      'one of --topology <file> or --workspace <repo>=<directory> is required',
    );
  });
});
