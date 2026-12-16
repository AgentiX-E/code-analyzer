// @code-analyzer — CLI contract for evidence pinning, re-open verification and architecture drift (R-278)
//
// Exercises `architecture explore --source --commit`, `architecture diff` and `architecture verify` through their
// command entry points on real files copied into a scratch directory, so a tampered byte or a missing checkout is
// refused with exit code 2 instead of producing a map that cannot be reproduced.

import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  executeArchitectureDiffCommand,
  executeArchitectureExploreCommand,
  executeArchitectureVerifyCommand,
  formatArchitectureExploreSummary,
  parseSourceRoots,
  runArchitectureDiff,
  runArchitectureExplore,
} from '../../../packages/cli/src/commands/architecture-explore.js';
import { buildArchitectureExplorer } from '@code-analyzer/intelligence';

const ROOT = join(__dirname, '..', '..', '..');
const WORKSPACE = join(ROOT, 'tests', 'fixtures', 'architecture-workspace');
const COMMIT = '0123456789abcdef0123456789abcdef01234567';

const scratchDirs: string[] = [];

afterEach(() => {
  for (const dir of scratchDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function scratch(): string {
  const dir = mkdtempSync(join(tmpdir(), 'arch-cli-'));
  scratchDirs.push(dir);
  cpSync(join(WORKSPACE, 'repos'), join(dir, 'repos'), { recursive: true });
  return dir;
}

function sourceOptions(base: string): string[] {
  return [
    `acme/orders=${join(base, 'repos', 'orders')}`,
    `acme/inventory=${join(base, 'repos', 'inventory')}`,
    `acme/ledger=${join(base, 'repos', 'ledger')}`,
  ];
}

describe('parseSourceRoots', () => {
  it('parses repeated --source mappings and trims whitespace', () => {
    const roots = parseSourceRoots([' acme/orders = /tmp/orders ', 'acme/ledger=/tmp/ledger']);
    expect([...roots.entries()]).toEqual([
      ['acme/orders', '/tmp/orders'],
      ['acme/ledger', '/tmp/ledger'],
    ]);
  });

  it('rejects a missing separator, an empty side and a repeated repository', () => {
    expect(() => parseSourceRoots(['acme/orders'])).toThrow(/<repo>=<directory>/);
    expect(() => parseSourceRoots(['=/tmp/orders'])).toThrow(/<repo>=<directory>/);
    expect(() => parseSourceRoots(['acme/orders='])).toThrow(/<repo>=<directory>/);
    expect(() => parseSourceRoots(['acme/orders=/a', 'acme/orders=/b'])).toThrow(
      /repeats repository acme\/orders/,
    );
  });
});

describe('architecture explore with pinned checkouts', () => {
  it('locates every evidence entry and writes a located explorer JSON and HTML', () => {
    const base = scratch();
    const outputFile = join(base, 'out', 'explorer.html');
    const jsonFile = join(base, 'out', 'explorer.json');
    const result = runArchitectureExplore({
      topologyFile: join(WORKSPACE, 'topology.json'),
      outputFile,
      jsonFile,
      systemName: 'acme',
      commit: COMMIT,
      sources: sourceOptions(base),
    });
    expect(result.evidence).toEqual({
      total: result.evidence?.total,
      located: result.evidence?.total,
    });
    expect(result.evidence?.total).toBeGreaterThan(0);
    const line = formatArchitectureExploreSummary(result);
    expect(line).toContain(
      `evidence ${String(result.evidence?.total)}/${String(result.evidence?.total)} located at ${COMMIT}`,
    );
    const explorer = JSON.parse(readFileSync(jsonFile, 'utf8')) as {
      relations: {
        evidence: {
          repo: string;
          path: string;
          line: number | null;
          commit: string;
          contentSha256: string;
        }[];
      }[];
    };
    const entry = explorer.relations[0]?.evidence[0];
    expect(entry?.commit).toBe(COMMIT);
    expect(entry?.contentSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(typeof entry?.line === 'number' || entry?.line === null).toBe(true);
    expect(readFileSync(outputFile, 'utf8')).toContain('@');
  });

  it('requires a 40-hex --commit together with --source', () => {
    const base = scratch();
    const options = {
      topologyFile: join(WORKSPACE, 'topology.json'),
      outputFile: join(base, 'x.html'),
      sources: sourceOptions(base),
    };
    expect(() => runArchitectureExplore(options)).toThrow(/--commit <40-hex sha> is required/);
    expect(() =>
      runArchitectureExplore({ ...options, commit: 'abc123', sources: sourceOptions(base) }),
    ).toThrow(/--commit <40-hex sha> is required/);
  });

  it('fails closed naming the first missing evidence gaps and counts the rest', () => {
    const base = scratch();
    const topologyFile = join(base, 'missing-topology.json');
    writeFileSync(
      topologyFile,
      JSON.stringify({
        edges: [
          {
            consumerRepo: 'acme/orders',
            providerRepo: 'acme/inventory',
            kind: 'http',
            symbols: ['reserveStock'],
            consumerFiles: ['src/a.ts', 'src/b.ts', 'src/c.ts', 'src/d.ts', 'src/e.ts'],
            providerFiles: ['src/inventory-api.ts'],
          },
        ],
      }),
      'utf8',
    );
    expect(() =>
      runArchitectureExplore({
        topologyFile,
        outputFile: join(base, 'missing.html'),
        commit: COMMIT,
        sources: sourceOptions(base),
      }),
    ).toThrow(
      /evidence not found in the pinned checkouts: acme\/orders:src\/a\.ts, acme\/orders:src\/b\.ts, acme\/orders:src\/c\.ts \(\+2 more\)/,
    );
  });

  it('names a single missing evidence gap without a remainder count', () => {
    const base = scratch();
    const topologyFile = join(base, 'single-missing.json');
    writeFileSync(
      topologyFile,
      JSON.stringify({
        edges: [
          {
            consumerRepo: 'acme/orders',
            providerRepo: 'acme/inventory',
            kind: 'http',
            symbols: ['reserveStock'],
            consumerFiles: ['src/missing.ts'],
            providerFiles: ['src/inventory-api.ts'],
          },
        ],
      }),
      'utf8',
    );
    expect(() =>
      runArchitectureExplore({
        topologyFile,
        outputFile: join(base, 'missing.html'),
        commit: COMMIT,
        sources: sourceOptions(base),
      }),
    ).toThrow(/^evidence not found in the pinned checkouts: acme\/orders:src\/missing\.ts$/);
  });

  it('stringifies a non-Error thrown while reading diff and verify options', () => {
    const throwing = (key: string): Record<string, unknown> => {
      const raw: Record<string, unknown> = {};
      Object.defineProperty(raw, key, {
        enumerable: true,
        get(): string {
          // eslint-disable-next-line @typescript-eslint/only-throw-error
          throw 'raw failure';
        },
      });
      return raw;
    };
    expect(executeArchitectureDiffCommand(throwing('before'))).toEqual({
      stdout: '',
      stderr: '[code-analyzer] raw failure\n',
      exitCode: 2,
      drift: null,
    });
    expect(executeArchitectureVerifyCommand(throwing('explorer'))).toEqual({
      stdout: '',
      stderr: '[code-analyzer] raw failure\n',
      exitCode: 2,
    });
  });

  it('passes --source lists through the command entry point and refuses a bad list value', async () => {
    const base = scratch();
    const output = join(base, 'cmd.html');
    const outcome = await executeArchitectureExploreCommand({
      topology: join(WORKSPACE, 'topology.json'),
      output,
      commit: COMMIT,
      source: sourceOptions(base),
      systemName: 'acme',
    });
    expect(outcome.exitCode).toBe(0);
    expect(outcome.stdout).toContain('located');
    const refused = await executeArchitectureExploreCommand({
      topology: join(WORKSPACE, 'topology.json'),
      output,
      commit: COMMIT,
      source: 'acme/orders=/tmp',
    });
    expect(refused.exitCode).toBe(2);
    expect(refused.stderr).toContain('--source must be a list of strings');
    const empty = await executeArchitectureExploreCommand({
      topology: join(WORKSPACE, 'topology.json'),
      output,
      source: [],
    });
    expect(empty.exitCode).toBe(0);
  });
});

describe('architecture diff', () => {
  function writeModels(base: string): { before: string; after: string } {
    const before = buildArchitectureExplorer(
      JSON.parse(readFileSync(join(WORKSPACE, 'topology.json'), 'utf8')) as never,
      { systemName: 'acme', commit: COMMIT },
    );
    const after = buildArchitectureExplorer(
      JSON.parse(readFileSync(join(WORKSPACE, 'topology-next.json'), 'utf8')) as never,
      { systemName: 'acme', commit: 'ffffffffffffffffffffffffffffffffffffffff' },
    );
    const beforeFile = join(base, 'before.json');
    const afterFile = join(base, 'after.json');
    writeFileSync(beforeFile, JSON.stringify(before), 'utf8');
    writeFileSync(afterFile, JSON.stringify(after), 'utf8');
    return { before: beforeFile, after: afterFile };
  }

  it('writes a drift JSON and prints the one-line summary', () => {
    const base = scratch();
    const files = writeModels(base);
    const jsonFile = join(base, 'nested', 'drift.json');
    const outcome = executeArchitectureDiffCommand({ ...files, json: jsonFile });
    expect(outcome.exitCode).toBe(0);
    expect(outcome.stdout).toMatch(/^Architecture drift: nodes \+\d+ -\d+ ~0, relations \+1 -1/);
    expect(outcome.stderr).toBe(`Wrote ${jsonFile}\n`);
    const drift = JSON.parse(readFileSync(jsonFile, 'utf8')) as {
      relations: { added: { kind: string }[]; removed: { kind: string }[] };
    };
    expect(drift.relations.added.map((relation) => relation.kind)).toEqual(['http']);
    expect(drift.relations.removed.map((relation) => relation.kind)).toEqual(['event']);
  });

  it('omits the stderr line when no JSON is requested', () => {
    const base = scratch();
    const files = writeModels(base);
    const outcome = executeArchitectureDiffCommand(files);
    expect(outcome.exitCode).toBe(0);
    expect(outcome.stderr).toBe('');
  });

  it('refuses missing options, malformed JSON and an invalid explorer', () => {
    const base = scratch();
    const files = writeModels(base);
    expect(executeArchitectureDiffCommand({ after: files.after }).stderr).toContain(
      '--before <file> is required',
    );
    expect(executeArchitectureDiffCommand({ before: files.before }).stderr).toContain(
      '--after <file> is required',
    );
    const malformed = join(base, 'malformed.json');
    writeFileSync(malformed, '{not json', 'utf8');
    expect(runArchitectureDiff).toThrow();
    expect(executeArchitectureDiffCommand({ before: malformed, after: files.after }).exitCode).toBe(
      2,
    );
    const invalid = JSON.parse(readFileSync(files.before, 'utf8')) as {
      relations: { evidence: unknown[] }[];
    };
    invalid.relations[0]!.evidence = [];
    const invalidFile = join(base, 'invalid.json');
    writeFileSync(invalidFile, JSON.stringify(invalid), 'utf8');
    const outcome = executeArchitectureDiffCommand({ before: invalidFile, after: files.after });
    expect(outcome.exitCode).toBe(2);
    expect(outcome.stderr).toContain('missing-evidence');
  });
});

describe('architecture verify', () => {
  function locatedFixture(base: string): { explorer: string; source: string[] } {
    const explorer = join(base, 'located.json');
    const result = runArchitectureExplore({
      topologyFile: join(WORKSPACE, 'topology.json'),
      outputFile: join(base, 'located.html'),
      jsonFile: explorer,
      systemName: 'acme',
      commit: COMMIT,
      sources: sourceOptions(base),
    });
    expect(result.evidence?.located).toBe(result.evidence?.total);
    return { explorer, source: sourceOptions(base) };
  }

  it('re-opens every located entry and reports the count', () => {
    const base = scratch();
    const fixture = locatedFixture(base);
    const outcome = executeArchitectureVerifyCommand({
      explorer: fixture.explorer,
      commit: COMMIT,
      source: fixture.source,
    });
    expect(outcome.exitCode).toBe(0);
    expect(outcome.stdout).toMatch(
      /^Architecture evidence: \d+ entries reopenable at [0-9a-f]{40}\n$/,
    );
    expect(outcome.stderr).toBe('');
  });

  it('fails closed when a file changed after the explorer was written', () => {
    const base = scratch();
    const fixture = locatedFixture(base);
    const target = join(base, 'repos', 'ledger', 'src', 'ledger-schema.json');
    writeFileSync(target, `${readFileSync(target, 'utf8')} `, 'utf8');
    const outcome = executeArchitectureVerifyCommand({
      explorer: fixture.explorer,
      commit: COMMIT,
      source: fixture.source,
    });
    expect(outcome.exitCode).toBe(2);
    expect(outcome.stderr).toContain('evidence verification failed');
    expect(outcome.stderr).toContain('content-sha256-mismatch');
  });

  it('refuses missing options, a bad commit and an explorer without locators', () => {
    const base = scratch();
    const fixture = locatedFixture(base);
    expect(executeArchitectureVerifyCommand({}).stderr).toContain('--explorer <file> is required');
    expect(
      executeArchitectureVerifyCommand({
        explorer: fixture.explorer,
        commit: 'short',
        source: fixture.source,
      }).stderr,
    ).toContain('--commit <40-hex sha> is required');
    expect(
      executeArchitectureVerifyCommand({ explorer: fixture.explorer, commit: COMMIT }).stderr,
    ).toContain('at least one --source');
    const unlocated = buildArchitectureExplorer(
      JSON.parse(readFileSync(join(WORKSPACE, 'topology.json'), 'utf8')) as never,
      { systemName: 'acme' },
    );
    const unlocatedFile = join(base, 'unlocated.json');
    writeFileSync(unlocatedFile, JSON.stringify(unlocated), 'utf8');
    const outcome = executeArchitectureVerifyCommand({
      explorer: unlocatedFile,
      commit: COMMIT,
      source: fixture.source,
    });
    expect(outcome.exitCode).toBe(2);
    expect(outcome.stderr).toContain('unlocated');
  });
});

describe('architecture inventory flags', () => {
  it('writes the checkout inventory from explore and lifecycle-compiles the diff from it', async () => {
    const base = scratch();
    const explorer = join(base, 'explorer.json');
    const inventory = join(base, 'inventory.json');
    const explored = await executeArchitectureExploreCommand({
      topology: join(WORKSPACE, 'topology.json'),
      output: join(base, 'explorer.html'),
      json: explorer,
      inventory,
      systemName: 'acme',
      commit: COMMIT,
      source: sourceOptions(base),
    });
    expect(explored.exitCode, explored.stderr).toBe(0);
    const parsed = JSON.parse(readFileSync(inventory, 'utf8')) as {
      version: string;
      files: string[];
    };
    expect(parsed.version).toBe('1.0');
    expect(parsed.files).toContain('acme/orders|src/order-service.ts');
    expect(parsed.files).toContain('acme/inventory|package.json');

    const diff = executeArchitectureDiffCommand({
      before: explorer,
      after: explorer,
      beforeInventory: inventory,
      afterInventory: inventory,
      json: join(base, 'drift.json'),
    });
    expect(diff.exitCode, diff.stderr).toBe(0);
    expect(diff.stdout).toContain('File lifecycle: +0 -0 ~0 (graph entered 0 / left 0)');

    const oneSided = executeArchitectureDiffCommand({
      before: explorer,
      after: explorer,
      beforeInventory: inventory,
    });
    expect(oneSided.exitCode).toBe(2);
    expect(oneSided.stderr).toContain(
      '--before-inventory and --after-inventory must be supplied together',
    );
  });

  it('refuses --inventory without checkouts', async () => {
    const base = scratch();
    const outcome = await executeArchitectureExploreCommand({
      topology: join(WORKSPACE, 'topology.json'),
      output: join(base, 'no-checkout.html'),
      inventory: join(base, 'never-written.json'),
    });
    expect(outcome.exitCode).toBe(2);
    expect(outcome.stderr).toContain('--inventory requires --workspace or --source checkouts');
  });
});
