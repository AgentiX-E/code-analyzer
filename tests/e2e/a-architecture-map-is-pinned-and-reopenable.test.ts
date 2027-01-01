// The user story: I ran an architecture map against a checkout at a pinned commit, and a week later I need to know
// whether the map still describes the code. This walks the delivered CLI: `architecture explore --source --commit`
// pins every evidence entry (repo, commit, line, content SHA-256), `architecture verify` re-opens those files and
// refuses a single changed byte, and `architecture diff` explains what a second revision changed. Every step runs the
// real CLI over real TypeScript/JSON files copied into a scratch directory.

import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..', '..');
const TSX = join(ROOT, 'node_modules', '.bin', 'tsx');
const WORKSPACE = join(ROOT, 'tests', 'fixtures', 'architecture-workspace');
const COMMIT = '0123456789abcdef0123456789abcdef01234567';

const scratch = mkdtempSync(join(tmpdir(), 'architecture-evidence-e2e-'));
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

interface ExplorerDocument {
  readonly commit: string | null;
  readonly relations: readonly {
    readonly evidence: readonly {
      readonly repo: string;
      readonly path: string;
      readonly line?: number | null;
      readonly commit?: string;
      readonly contentSha256?: string;
    }[];
  }[];
}

describe('the architecture map is pinned to a commit and can be re-opened later', () => {
  const htmlFile = join(scratch, 'map.html');
  const jsonFile = join(scratch, 'map.json');

  it('pins every evidence entry against the real checkout and renders hash badges into the SPA', () => {
    const outcome = runCli([
      'architecture',
      'explore',
      '--topology',
      join(WORKSPACE, 'topology.json'),
      '-o',
      htmlFile,
      '--json',
      jsonFile,
      '--system-name',
      'acme',
      '--commit',
      COMMIT,
      ...sourceArgs(),
    ]);
    expect(outcome.status, outcome.stderr).toBe(0);
    expect(outcome.stdout).toContain(`evidence 22/22 located at ${COMMIT}`);
    const explorer = JSON.parse(readFileSync(jsonFile, 'utf8')) as ExplorerDocument;
    expect(explorer.commit).toBe(COMMIT);
    const evidence = explorer.relations.flatMap((relation) => relation.evidence);
    expect(evidence.length).toBeGreaterThan(0);
    for (const entry of evidence) {
      expect(entry.commit).toBe(COMMIT);
      expect(entry.contentSha256).toMatch(/^[0-9a-f]{64}$/);
      expect(entry.repo).toMatch(/^acme\/(orders|inventory|ledger)$/);
      expect(typeof entry.line === 'number' || entry.line === null).toBe(true);
    }
    const html = readFileSync(htmlFile, 'utf8');
    expect(html).toContain('contentSha256');
    expect(html).toMatch(/[0-9a-f]{64}/);
    expect(html.replaceAll('http://www.w3.org/2000/svg', '')).not.toMatch(/https?:\/\//);
  });

  it('re-opens every entry with verify and refuses a one-byte change', () => {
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
    expect(ok.stdout).toBe(`Architecture evidence: 22 entries reopenable at ${COMMIT}\n`);

    const target = join(scratch, 'repos', 'orders', 'src', 'inventory-client.ts');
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

  it('refuses --source without a 40-hex commit and writes no page', () => {
    const refusedHtml = join(scratch, 'refused.html');
    const outcome = runCli([
      'architecture',
      'explore',
      '--topology',
      join(WORKSPACE, 'topology.json'),
      '-o',
      refusedHtml,
      '--source',
      `acme/orders=${join(scratch, 'repos', 'orders')}`,
    ]);
    expect(outcome.status).toBe(2);
    expect(outcome.stderr).toContain('--commit <40-hex sha> is required with --source');
    expect(() => readFileSync(refusedHtml, 'utf8')).toThrow();
  });

  it('explains the controlled next revision with diff and an empty result for the same revision', () => {
    const nextJson = join(scratch, 'map-next.json');
    const explored = runCli([
      'architecture',
      'explore',
      '--topology',
      join(WORKSPACE, 'topology-next.json'),
      '-o',
      join(scratch, 'map-next.html'),
      '--json',
      nextJson,
      '--system-name',
      'acme',
    ]);
    expect(explored.status, explored.stderr).toBe(0);
    const driftFile = join(scratch, 'drift.json');
    const diff = runCli([
      'architecture',
      'diff',
      '--before',
      jsonFile,
      '--after',
      nextJson,
      '--json',
      driftFile,
    ]);
    expect(diff.status, diff.stderr).toBe(0);
    expect(diff.stdout).toContain('relations +1 -1');
    const drift = JSON.parse(readFileSync(driftFile, 'utf8')) as {
      relations: { added: { kind: string }[]; removed: { kind: string }[] };
    };
    expect(drift.relations.added.map((relation) => relation.kind)).toEqual(['http']);
    expect(drift.relations.removed.map((relation) => relation.kind)).toEqual(['event']);
    const same = runCli(['architecture', 'diff', '--before', jsonFile, '--after', jsonFile]);
    expect(same.status, same.stderr).toBe(0);
    expect(same.stdout).toContain('relations +0 -0');
  });
});
