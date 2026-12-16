// @code-analyzer — CLI contract for `architecture explore --workspace` (R-280)
//
// The command indexes the declared checkouts into a topology and compiles the map in one invocation: no topology
// document, and the same checkouts pin and re-open every evidence entry when a 40-hex commit is supplied.

import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  executeArchitectureExploreCommand,
  formatArchitectureExploreSummary,
  runArchitectureWorkspaceExplore,
} from '../../../packages/cli/src/commands/architecture-explore.js';
import { validateArchitectureExplorer } from '@code-analyzer/intelligence';

const ROOT = join(__dirname, '..', '..', '..');
const WORKSPACE = join(ROOT, 'tests', 'fixtures', 'architecture-workspace');
const COMMIT = '0123456789abcdef0123456789abcdef01234567';

const scratchDirs: string[] = [];

afterEach(() => {
  for (const dir of scratchDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function scratch(): string {
  const dir = mkdtempSync(join(tmpdir(), 'arch-workspace-cli-'));
  scratchDirs.push(dir);
  cpSync(join(WORKSPACE, 'repos'), join(dir, 'repos'), { recursive: true });
  return dir;
}

function workspaceOptions(base: string): string[] {
  return [
    `acme/orders=${join(base, 'repos', 'orders')}`,
    `acme/inventory=${join(base, 'repos', 'inventory')}`,
    `acme/ledger=${join(base, 'repos', 'ledger')}`,
  ];
}

describe('runArchitectureWorkspaceExplore', () => {
  it('indexes the checkouts into a topology and pins every evidence entry to the commit', async () => {
    const base = scratch();
    const outputFile = join(base, 'out', 'workspace.html');
    const jsonFile = join(base, 'out', 'workspace.json');
    const result = await runArchitectureWorkspaceExplore({
      workspace: workspaceOptions(base),
      outputFile,
      jsonFile,
      systemName: 'acme',
      commit: COMMIT,
    });

    expect(validateArchitectureExplorer(result.explorer)).toEqual([]);
    expect(result.explorer.commit).toBe(COMMIT);
    expect(result.explorer.root).toBe('system.acme');
    expect(result.explorer.relations.length).toBeGreaterThan(0);
    for (const relation of result.explorer.relations) {
      expect(relation.kind).toBe('import');
      expect(relation.source).toContain('acme.inventory');
      expect(relation.target).toContain('acme.ledger');
      for (const entry of relation.evidence) {
        expect(entry.commit).toBe(COMMIT);
        expect(entry.contentSha256).toMatch(/^[0-9a-f]{64}$/);
        expect(typeof entry.line === 'number' || entry.line === null).toBe(true);
      }
    }
    expect(result.evidence).not.toBeNull();
    expect(result.evidence?.located).toBe(result.evidence?.total);
    expect(result.evidence?.total ?? 0).toBeGreaterThan(0);
    expect(formatArchitectureExploreSummary(result)).toContain(
      `evidence ${String(result.evidence?.located)}/${String(result.evidence?.total)} located at ${COMMIT}`,
    );
    expect(readFileSync(outputFile, 'utf8')).toBe(result.html);
    expect(JSON.parse(readFileSync(jsonFile, 'utf8'))).toEqual(result.explorer);
  });

  it('leaves evidence unpinned when no commit is given', async () => {
    const base = scratch();
    const outputFile = join(base, 'unpinned.html');
    const result = await runArchitectureWorkspaceExplore({
      workspace: workspaceOptions(base),
      outputFile,
      systemName: 'acme',
    });
    expect(result.explorer.commit).toBeNull();
    expect(result.evidence).toBeNull();
    expect(formatArchitectureExploreSummary(result)).not.toContain('evidence');
  });

  it('fails closed on missing, malformed, repeated or non-directory checkouts and mixed pin sources', async () => {
    const base = scratch();
    const outputFile = join(base, 'never.html');
    await expect(runArchitectureWorkspaceExplore({ workspace: [], outputFile })).rejects.toThrow(
      'at least one --workspace <repo>=<directory> is required',
    );
    await expect(
      runArchitectureWorkspaceExplore({
        workspace: workspaceOptions(base),
        outputFile,
        sources: [`acme/orders=${join(base, 'repos', 'orders')}`],
      }),
    ).rejects.toThrow('pass either --source or --workspace, not both');
    await expect(
      runArchitectureWorkspaceExplore({ workspace: ['acme/orders'], outputFile }),
    ).rejects.toThrow(/expected owner\/name=path/);
    await expect(
      runArchitectureWorkspaceExplore({
        workspace: [`acme/ghost=${join(base, 'repos', 'ghost')}`],
        outputFile,
      }),
    ).rejects.toThrow(/workspace checkout is not a directory/);
    await expect(
      runArchitectureWorkspaceExplore({
        workspace: [`acme/orders=${join(base, 'repos', 'orders', 'package.json')}`],
        outputFile,
      }),
    ).rejects.toThrow(/workspace checkout is not a directory/);
    await expect(
      runArchitectureWorkspaceExplore({
        workspace: [
          `acme/orders=${join(base, 'repos', 'orders')}`,
          `acme/orders=${join(base, 'repos', 'inventory')}`,
        ],
        outputFile,
      }),
    ).rejects.toThrow(/--workspace repeats repository acme\/orders/);
    await expect(
      runArchitectureWorkspaceExplore({
        workspace: workspaceOptions(base),
        outputFile,
        commit: 'abc123',
      }),
    ).rejects.toThrow('--commit <40-hex sha> is required to pin evidence from --workspace');
  });
});

describe('executeArchitectureExploreCommand with --workspace', () => {
  it('runs from the workspace list and reports the located evidence line', async () => {
    const base = scratch();
    const outputFile = join(base, 'cmd', 'workspace.html');
    const outcome = await executeArchitectureExploreCommand({
      workspace: workspaceOptions(base),
      output: outputFile,
      systemName: 'acme',
      commit: COMMIT,
    });
    expect(outcome.exitCode).toBe(0);
    expect(outcome.stderr).toBe(`Wrote ${outputFile}\n`);
    expect(outcome.stdout).toContain(
      'top-level repositories across 5 levels; validation 0 issue(s)',
    );
    expect(outcome.stdout).toContain(`evidence `);
    expect(outcome.stdout).toContain(`located at ${COMMIT}`);
  });

  it('passes optional title, json and empty source lists through the command', async () => {
    const base = scratch();
    const outputFile = join(base, 'optional', 'workspace.html');
    const jsonFile = join(base, 'optional', 'workspace.json');
    const outcome = await executeArchitectureExploreCommand({
      workspace: workspaceOptions(base),
      output: outputFile,
      json: jsonFile,
      title: 'Optional map',
    });
    expect(outcome.exitCode).toBe(0);
    expect(outcome.stdout).not.toContain('evidence');
    const model = JSON.parse(readFileSync(jsonFile, 'utf8')) as {
      title: string;
      commit: string | null;
    };
    expect(model.title).toBe('Optional map');
    expect(model.commit).toBeNull();

    const minimal = await executeArchitectureExploreCommand({
      workspace: workspaceOptions(base),
      output: join(base, 'optional', 'minimal.html'),
    });
    expect(minimal.exitCode).toBe(0);

    const mixed = await executeArchitectureExploreCommand({
      workspace: workspaceOptions(base),
      output: join(base, 'never.html'),
      source: [`acme/orders=${join(base, 'repos', 'orders')}`],
    });
    expect(mixed.exitCode).toBe(2);
    expect(mixed.stderr).toContain('pass either --source or --workspace, not both');
  });

  it('refuses both sources, a malformed workspace list and a missing output', async () => {
    const base = scratch();
    const both = await executeArchitectureExploreCommand({
      topology: join(WORKSPACE, 'topology.json'),
      workspace: workspaceOptions(base),
      output: join(base, 'never.html'),
    });
    expect(both.exitCode).toBe(2);
    expect(both.stderr).toBe('[code-analyzer] pass either --topology or --workspace, not both\n');

    const malformed = await executeArchitectureExploreCommand({
      workspace: 'acme/orders=/tmp',
      output: join(base, 'never.html'),
    });
    expect(malformed.exitCode).toBe(2);
    expect(malformed.stderr).toBe('[code-analyzer] --workspace must be a list of strings\n');

    const missingOutput = await executeArchitectureExploreCommand({
      workspace: workspaceOptions(base),
    });
    expect(missingOutput.exitCode).toBe(2);
    expect(missingOutput.stderr).toBe('[code-analyzer] --output <file> is required\n');
  });

  it('re-pins after a checkout byte changes and reports the new hash in the model', async () => {
    const base = scratch();
    const first = await runArchitectureWorkspaceExplore({
      workspace: workspaceOptions(base),
      outputFile: join(base, 'first.html'),
      commit: COMMIT,
    });
    const target = join(base, 'repos', 'ledger', 'src', 'ledger-api.ts');
    writeFileSync(target, `${readFileSync(target, 'utf8')}// touched\n`, 'utf8');
    const second = await runArchitectureWorkspaceExplore({
      workspace: workspaceOptions(base),
      outputFile: join(base, 'second.html'),
      commit: COMMIT,
    });
    const before = first.explorer.relations[0]?.evidence.map((entry) => entry.contentSha256);
    const after = second.explorer.relations[0]?.evidence.map((entry) => entry.contentSha256);
    expect(after).not.toEqual(before);
    expect(after?.[1]).toMatch(/^[0-9a-f]{64}$/);
  });
});
