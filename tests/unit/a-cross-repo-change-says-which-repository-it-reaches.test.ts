/**
 * **A change in one repository says which repository it reaches, from a real workspace** (R-347, capability #26).
 *
 * The end-to-end case runs on two released checkouts. This unit suite holds the indexer's own answer on a two-file
 * pair: the library exports `shout`, the app imports it from the package root, and the group analysis names the app
 * as the impacted repository, its importing file, and the symbol that carried the change. It also refuses a group or
 * a repository the workspace does not hold.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { InMemoryGraphStore } from '@code-analyzer/infra';
import { CrossRepoIndexer, RepoGroupManager } from '@code-analyzer/intelligence';
import { afterEach, describe, expect, it } from 'vitest';

const GROUP = 'acme-group';

const LIBRARY = {
  'pyproject.toml': '[project]\nname = "acmelib"\n',
  'src/acmelib/__init__.py': 'from .helpers import shout\n\n__all__ = ["shout"]\n',
  'src/acmelib/helpers.py': 'def shout(text):\n    return text.upper()\n',
};

const APP = {
  'pyproject.toml': '[project]\nname = "acme-app"\n',
  'src/app/main.py': 'from acmelib import shout\n\nprint(shout("hi"))\n',
};

let roots: string[] = [];

afterEach(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
  roots = [];
});

function checkout(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'cross-repo-unit-'));
  roots.push(root);
  for (const [path, content] of Object.entries(files)) {
    const full = join(root, path);
    mkdirSync(join(full, '..'), { recursive: true });
    writeFileSync(full, content, 'utf-8');
  }
  return root;
}

async function workspace(): Promise<{ store: InMemoryGraphStore; indexer: CrossRepoIndexer }> {
  const store = new InMemoryGraphStore();
  const groups = new RepoGroupManager();
  groups.createGroup(GROUP, 'acme', '');
  groups.addRepo(GROUP, 'acme', 'lib', '', checkout(LIBRARY));
  groups.addRepo(GROUP, 'acme', 'app', '', checkout(APP));
  const indexer = new CrossRepoIndexer(store, groups);
  await indexer.indexGroup(GROUP);
  return { store, indexer };
}

describe('a cross-repository change says which repository it reaches', () => {
  it('indexes the import across two repositories and names the impacted one', async () => {
    const { store, indexer } = await workspace();
    expect(store.getNodeCount()).toBeGreaterThan(0);
    const impact = await indexer.analyzeCrossRepoImpact(GROUP, 'acme/lib', ['shout']);
    expect(impact.changedRepo).toBe('acme/lib');
    expect(impact.changedSymbols).toEqual(['shout']);
    expect(impact.affectedRepos).toEqual(['acme/app']);
    const analysis = impact.analysis.find((entry) => entry.repo === 'acme/app');
    expect(analysis).toBeDefined();
    expect(analysis?.affectedSymbols).toContain('shout');
    expect(analysis?.affectedFiles).toContain('src/app/main.py');
    expect(analysis?.impactLevel).toBe('high');
  });

  it('refuses a group or a repository the workspace does not hold', async () => {
    const { indexer } = await workspace();
    await expect(
      indexer.analyzeCrossRepoImpact('no-such-group', 'acme/lib', ['shout']),
    ).rejects.toThrow('Group "no-such-group" not found');
    await expect(indexer.analyzeCrossRepoImpact(GROUP, 'acme/other', ['shout'])).rejects.toThrow(
      'Changed repo "acme/other" is not in group "acme-group"',
    );
  });

  it('answers for the whole repository when no symbol is named', async () => {
    const { indexer } = await workspace();
    const impact = await indexer.analyzeCrossRepoImpact(GROUP, 'acme/lib');
    expect(impact.changedSymbols).toBeUndefined();
    expect(impact.affectedRepos).toEqual(['acme/app']);
  });
});
