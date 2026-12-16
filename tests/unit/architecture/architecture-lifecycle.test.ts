// @code-analyzer/intelligence — lifecycle-aware architecture drift (R-286, G6)
//
// The compiled drift over two explorers reports file-node changes in model space, which conflates a file that was
// created, deleted or renamed on disk with a file that stayed on disk and entered or left the relation graph. The
// repository file inventory separates the two: these tests pin the fail-closed inventory parser and collector, the
// lifecycle classification of added/removed/moved files against real presence, the graph-entry/exit classification,
// fallback when a move is not a clean rename, and that the DriftF1 scorer prefers lifecycle facts when present.

import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import {
  buildArchitectureExplorer,
  collectWorkspaceFileInventory,
  diffArchitectureExplorers,
  fileDriftFacts,
  parseArchitectureFileInventory,
  scoreArchitectureDriftF1,
  summarizeArchitectureDrift,
} from '@code-analyzer/intelligence';
import type {
  ArchitectureDriftGold,
  ArchitectureFileInventory,
  CrossRepoTopologyLike,
} from '@code-analyzer/intelligence';

const scratch = mkdtempSync(join(tmpdir(), 'architecture-lifecycle-'));

afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

function topology(
  consumerFiles: readonly string[],
  providerFiles = ['src/inventory-api.ts'],
): CrossRepoTopologyLike {
  return {
    edges: [
      {
        consumerRepo: 'acme/orders',
        providerRepo: 'acme/inventory',
        kind: 'call',
        symbols: ['reserveStock'],
        consumerFiles,
        providerFiles,
      },
    ],
  };
}

function inventory(record: Record<string, readonly string[]>): ArchitectureFileInventory {
  const files: string[] = [];
  for (const [repo, paths] of Object.entries(record)) {
    for (const path of paths) files.push(`${repo}|${path}`);
  }
  return parseArchitectureFileInventory({ version: '1.0', files });
}

const bothRepos = (orders: readonly string[]): Record<string, readonly string[]> => ({
  'acme/orders': orders,
  'acme/inventory': ['src/inventory-api.ts'],
});

describe('repository file inventory documents', () => {
  it('parses a valid inventory and sorts it deterministically', () => {
    const parsed = parseArchitectureFileInventory({
      version: '1.0',
      files: ['acme/b|src/z.ts', 'acme/a|src/b.ts', 'acme/a|src/a.ts'],
    });
    expect(parsed).toEqual({
      version: '1.0',
      files: ['acme/a|src/a.ts', 'acme/a|src/b.ts', 'acme/b|src/z.ts'],
    });
  });

  it('refuses malformed documents and identities with named reasons', () => {
    expect(() => parseArchitectureFileInventory(null)).toThrow('must be a JSON object');
    expect(() => parseArchitectureFileInventory([])).toThrow('must be a JSON object');
    expect(() => parseArchitectureFileInventory({ version: '2.0', files: [] })).toThrow(
      '"version" must be "1.0"',
    );
    expect(() => parseArchitectureFileInventory({ version: '1.0', files: 'x' })).toThrow(
      '"files" must be an array of strings',
    );
    expect(() => parseArchitectureFileInventory({ version: '1.0', files: [1] })).toThrow(
      '"files" must be an array of strings',
    );
    expect(() => parseArchitectureFileInventory({ version: '1.0', files: ['no-bar'] })).toThrow(
      'must be <repository>|<path>',
    );
    expect(() => parseArchitectureFileInventory({ version: '1.0', files: ['|src/a.ts'] })).toThrow(
      'must be <repository>|<path>',
    );
    expect(() =>
      parseArchitectureFileInventory({ version: '1.0', files: ['acme/a|src|a.ts'] }),
    ).toThrow('exactly one "|"');
    expect(() =>
      parseArchitectureFileInventory({ version: '1.0', files: [' acme/a |src/a.ts'] }),
    ).toThrow('non-empty trimmed string');
    expect(() => parseArchitectureFileInventory({ version: '1.0', files: ['acme/a|'] })).toThrow(
      'repository-relative',
    );
    expect(() =>
      parseArchitectureFileInventory({ version: '1.0', files: ['acme/a|/src/a.ts'] }),
    ).toThrow('repository-relative');
    expect(() =>
      parseArchitectureFileInventory({ version: '1.0', files: ['acme/a|src\\a.ts'] }),
    ).toThrow('repository-relative');
    expect(() =>
      parseArchitectureFileInventory({ version: '1.0', files: ['acme/a|src//a.ts'] }),
    ).toThrow('empty, "." or ".." segments');
    expect(() =>
      parseArchitectureFileInventory({ version: '1.0', files: ['acme/a|src/../a.ts'] }),
    ).toThrow('empty, "." or ".." segments');
    expect(() =>
      parseArchitectureFileInventory({ version: '1.0', files: ['acme/a|./a.ts'] }),
    ).toThrow('empty, "." or ".." segments');
    expect(() =>
      parseArchitectureFileInventory({
        version: '1.0',
        files: ['acme/a|src/a.ts', 'acme/a|src/a.ts'],
      }),
    ).toThrow('repeats identity');
  });

  it('collects an inventory by walking checkouts, skipping .git and non-regular entries', () => {
    const root = join(scratch, 'repo-a');
    mkdirSync(join(root, 'src', 'nested'), { recursive: true });
    mkdirSync(join(root, '.git'), { recursive: true });
    writeFileSync(join(root, 'README.md'), 'readme');
    writeFileSync(join(root, 'src', 'nested', 'a.ts'), 'a');
    writeFileSync(join(root, '.git', 'HEAD'), 'ref');
    symlinkSync(join(root, 'README.md'), join(root, 'link.md'));
    const rootB = join(scratch, 'repo-b');
    mkdirSync(rootB, { recursive: true });
    writeFileSync(join(rootB, 'b.ts'), 'b');

    expect(
      collectWorkspaceFileInventory({
        'acme/a': root,
        'acme/b': rootB,
      }),
    ).toEqual({
      version: '1.0',
      files: ['acme/a|README.md', 'acme/a|src/nested/a.ts', 'acme/b|b.ts'],
    });
    expect(
      collectWorkspaceFileInventory(
        new Map([
          ['acme/b', rootB],
          ['acme/a', root],
        ]),
      ),
    ).toEqual({
      version: '1.0',
      files: ['acme/a|README.md', 'acme/a|src/nested/a.ts', 'acme/b|b.ts'],
    });
  });

  it('refuses an empty workspace, a blank repository name and a non-directory checkout', () => {
    expect(() => collectWorkspaceFileInventory({})).toThrow('at least one repository checkout');
    expect(() => collectWorkspaceFileInventory({ ' ': scratch })).toThrow(
      'invalid repository name',
    );
    expect(() =>
      collectWorkspaceFileInventory({ 'acme/a': join(scratch, 'does-not-exist') }),
    ).toThrow('is not a directory');
    const file = join(scratch, 'not-a-dir.txt');
    writeFileSync(file, 'x');
    expect(() => collectWorkspaceFileInventory({ 'acme/a': file })).toThrow('is not a directory');
  });
});

describe('lifecycle-aware drift classification', () => {
  it('leaves file facts null when no inventories are supplied', () => {
    const before = buildArchitectureExplorer(topology(['src/a.ts']), { systemName: 'acme' });
    const after = buildArchitectureExplorer(topology(['src/a.ts', 'src/b.ts']), {
      systemName: 'acme',
    });
    const drift = diffArchitectureExplorers(before, after);
    expect(drift.files).toBeNull();
    expect(summarizeArchitectureDrift(drift)).not.toContain('File lifecycle');
  });

  it('refuses one-sided inventories and an inventory that misses a modelled file', () => {
    const before = buildArchitectureExplorer(topology(['src/a.ts']), { systemName: 'acme' });
    const full = inventory(bothRepos(['src/a.ts']));
    expect(() => diffArchitectureExplorers(before, before, { beforeInventory: full })).toThrow(
      'must be supplied together',
    );
    expect(() =>
      diffArchitectureExplorers(before, before, {
        beforeInventory: inventory({ 'acme/orders': ['src/a.ts'] }),
        afterInventory: full,
      }),
    ).toThrow(
      'before inventory does not cover modelled file "acme/inventory|src/inventory-api.ts"',
    );
    expect(() =>
      diffArchitectureExplorers(before, before, {
        beforeInventory: full,
        afterInventory: inventory({ 'acme/orders': ['src/a.ts'] }),
      }),
    ).toThrow('after inventory does not cover modelled file');
  });

  it('separates created, deleted and renamed files from graph entry and exit', () => {
    const before = buildArchitectureExplorer(
      topology(['src/keep.ts', 'src/old.ts', 'src/gone.ts', 'src/left.ts']),
      { systemName: 'acme' },
    );
    const after = buildArchitectureExplorer(
      topology(['src/keep.ts', 'lib/old.ts', 'src/new.ts', 'src/enter.ts']),
      { systemName: 'acme' },
    );
    const beforeInventory = inventory(
      bothRepos(['src/keep.ts', 'src/old.ts', 'src/gone.ts', 'src/left.ts', 'src/enter.ts']),
    );
    const afterInventory = inventory(
      bothRepos(['src/keep.ts', 'lib/old.ts', 'src/new.ts', 'src/enter.ts', 'src/left.ts']),
    );
    const drift = diffArchitectureExplorers(before, after, {
      beforeInventory,
      afterInventory,
    });
    expect(drift.files).toEqual({
      added: ['acme/orders|src/new.ts'],
      removed: ['acme/orders|src/gone.ts'],
      moved: [
        {
          from: 'acme/orders|src/old.ts',
          to: 'acme/orders|lib/old.ts',
        },
      ],
      graphEntered: ['acme/orders|src/enter.ts'],
      graphLeft: ['acme/orders|src/left.ts'],
    });
    expect(summarizeArchitectureDrift(drift)).toContain(
      'File lifecycle: +1 -1 ~1 (graph entered 1 / left 1)\n',
    );

    // The model-space node list still reports every file node change for callers that read it.
    expect(drift.nodes.added.filter((node) => node.kind === 'file')).toHaveLength(2);
    expect(drift.nodes.removed.filter((node) => node.kind === 'file')).toHaveLength(2);
    expect(drift.nodes.moved.filter((move) => move.kind === 'file')).toHaveLength(1);
  });

  it('falls back to lifecycle facts when a conservative move is not a clean rename on disk', () => {
    const before = buildArchitectureExplorer(topology(['src/dup.ts', 'src/x.ts']), {
      systemName: 'acme',
    });
    const after = buildArchitectureExplorer(topology(['lib/dup.ts', 'lib/x.ts']), {
      systemName: 'acme',
    });
    // `lib/dup.ts` already existed before and `src/dup.ts` still exists after: graph exit + entry.
    // `lib/x.ts` already existed before while `src/x.ts` is gone: deleted + graph entry.
    const beforeInventory = inventory(
      bothRepos(['src/dup.ts', 'lib/dup.ts', 'src/x.ts', 'lib/x.ts']),
    );
    const afterInventory = inventory(bothRepos(['src/dup.ts', 'lib/dup.ts', 'lib/x.ts']));
    const drift = diffArchitectureExplorers(before, after, { beforeInventory, afterInventory });
    expect(drift.files).toEqual({
      added: [],
      removed: ['acme/orders|src/x.ts'],
      moved: [],
      graphEntered: ['acme/orders|lib/dup.ts', 'acme/orders|lib/x.ts'],
      graphLeft: ['acme/orders|src/dup.ts'],
    });
  });

  it('sorts multiple clean renames and classifies a rename whose old path survives as graph exit plus add', () => {
    const movedBefore = buildArchitectureExplorer(topology(['src/a.ts', 'src/b.ts']), {
      systemName: 'acme',
    });
    const movedAfter = buildArchitectureExplorer(topology(['lib/a.ts', 'lib/b.ts']), {
      systemName: 'acme',
    });
    const movedDrift = diffArchitectureExplorers(movedBefore, movedAfter, {
      beforeInventory: inventory(bothRepos(['src/a.ts', 'src/b.ts'])),
      afterInventory: inventory(bothRepos(['lib/a.ts', 'lib/b.ts'])),
    });
    expect(movedDrift.files?.moved).toEqual([
      { from: 'acme/orders|src/a.ts', to: 'acme/orders|lib/a.ts' },
      { from: 'acme/orders|src/b.ts', to: 'acme/orders|lib/b.ts' },
    ]);
    expect(fileDriftFacts(movedBefore, movedAfter, movedDrift)).toEqual({
      added: [],
      removed: [],
      moved: [
        'acme/orders|src/a.ts -> acme/orders|lib/a.ts',
        'acme/orders|src/b.ts -> acme/orders|lib/b.ts',
      ],
    });

    const addedRemovedBefore = buildArchitectureExplorer(
      topology(['src/old-b.ts', 'src/old-a.ts']),
      {
        systemName: 'acme',
      },
    );
    const addedRemovedAfter = buildArchitectureExplorer(
      topology(['src/new-b.ts', 'src/new-a.ts']),
      {
        systemName: 'acme',
      },
    );
    const addedRemovedDrift = diffArchitectureExplorers(addedRemovedBefore, addedRemovedAfter, {
      beforeInventory: inventory(bothRepos(['src/old-b.ts', 'src/old-a.ts'])),
      afterInventory: inventory(bothRepos(['src/new-b.ts', 'src/new-a.ts'])),
    });
    expect(fileDriftFacts(addedRemovedBefore, addedRemovedAfter, addedRemovedDrift)).toEqual({
      added: ['acme/orders|src/new-a.ts', 'acme/orders|src/new-b.ts'],
      removed: ['acme/orders|src/old-a.ts', 'acme/orders|src/old-b.ts'],
      moved: [],
    });

    const copyBefore = buildArchitectureExplorer(topology(['src/z.ts']), { systemName: 'acme' });
    const copyAfter = buildArchitectureExplorer(topology(['lib/z.ts']), { systemName: 'acme' });
    const copyDrift = diffArchitectureExplorers(copyBefore, copyAfter, {
      beforeInventory: inventory(bothRepos(['src/z.ts'])),
      afterInventory: inventory(bothRepos(['src/z.ts', 'lib/z.ts'])),
    });
    expect(copyDrift.files).toEqual({
      added: ['acme/orders|lib/z.ts'],
      removed: [],
      moved: [],
      graphEntered: [],
      graphLeft: ['acme/orders|src/z.ts'],
    });
  });

  it('scores lifecycle-aware drift against the tree-diff gold without the participation false positives', () => {
    const before = buildArchitectureExplorer(topology(['src/keep.ts', 'src/old.ts']), {
      systemName: 'acme',
    });
    const after = buildArchitectureExplorer(topology(['src/keep.ts', 'lib/old.ts', 'src/new.ts']), {
      systemName: 'acme',
    });
    const gold: ArchitectureDriftGold = {
      added: ['acme/orders|src/new.ts'],
      removed: [],
      moved: [{ from: 'acme/orders|src/old.ts', to: 'acme/orders|lib/old.ts' }],
    };
    const beforeInventory = inventory(bothRepos(['src/keep.ts', 'src/old.ts']));
    const afterInventory = inventory(bothRepos(['src/keep.ts', 'lib/old.ts', 'src/new.ts']));
    const drift = diffArchitectureExplorers(before, after, { beforeInventory, afterInventory });
    expect(fileDriftFacts(before, after, drift)).toEqual({
      added: ['acme/orders|src/new.ts'],
      removed: [],
      moved: ['acme/orders|src/old.ts -> acme/orders|lib/old.ts'],
    });
    const scored = scoreArchitectureDriftF1(before, after, drift, gold);
    expect(scored.files.overall).toEqual({
      gold: 2,
      predicted: 2,
      truePositive: 2,
      falsePositive: 0,
      falseNegative: 0,
      precision: 1,
      recall: 1,
      f1: 1,
    });
    expect(scored.deterministic).toBe(true);
  });
});
