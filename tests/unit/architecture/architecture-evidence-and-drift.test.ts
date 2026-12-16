// @code-analyzer — architecture evidence locator and drift compiler (R-278)
//
// Every evidence path from the explorer is turned into a reopenable locator (repo, commit, line, content SHA-256) and
// verified against real files on disk; the drift compiler compares two explorers of the same workspace. The fixture
// is a three-service workspace with real TypeScript/JSON sources, so the locator reads actual bytes.

import { createHash } from 'node:crypto';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  buildArchitectureExplorer,
  createWorkspaceEvidenceReader,
  diffArchitectureExplorers,
  locateArchitectureEvidence,
  summarizeArchitectureDrift,
  validateArchitectureExplorer,
  verifyArchitectureEvidence,
  type ArchitectureExplorer,
  type ArchitectureEvidence,
  type CrossRepoTopologyLike,
} from '@code-analyzer/intelligence';

const ROOT = join(__dirname, '..', '..', '..');
const WORKSPACE = join(ROOT, 'tests', 'fixtures', 'architecture-workspace');
const COMMIT = '0123456789abcdef0123456789abcdef01234567';

const scratchDirs: string[] = [];

afterEach(() => {
  for (const dir of scratchDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function scratchCopy(): string {
  const dir = mkdtempSync(join(tmpdir(), 'arch-evidence-'));
  scratchDirs.push(dir);
  cpSync(join(WORKSPACE, 'repos'), join(dir, 'repos'), { recursive: true });
  return dir;
}

function rootsFor(base: string): Map<string, string> {
  return new Map([
    ['acme/orders', join(base, 'repos', 'orders')],
    ['acme/inventory', join(base, 'repos', 'inventory')],
    ['acme/ledger', join(base, 'repos', 'ledger')],
  ]);
}

function topologyNamed(name: string): CrossRepoTopologyLike {
  return JSON.parse(readFileSync(join(WORKSPACE, name), 'utf8')) as CrossRepoTopologyLike;
}

function built(name = 'topology.json'): ArchitectureExplorer {
  return buildArchitectureExplorer(topologyNamed(name), {
    systemName: 'acme',
    commit: COMMIT,
  });
}

function repoDir(repo: string): string {
  return repo.slice(repo.lastIndexOf('/') + 1);
}

function expectedLine(repo: string, path: string, probe: string): number {
  const content = readFileSync(join(WORKSPACE, 'repos', repoDir(repo), path), 'utf8');
  const index = content.split('\n').findIndex((line) => line.includes(probe));
  return index + 1;
}

function allEvidence(model: ArchitectureExplorer): ArchitectureEvidence[] {
  return [
    ...model.nodes.flatMap((node) => node.evidence),
    ...model.relations.flatMap((relation) => relation.evidence),
  ];
}

describe('evidence locator pins every path to a reopenable locator', () => {
  it('locates every evidence entry in the real three-service workspace with exact lines and hashes', () => {
    const model = built();
    const reader = createWorkspaceEvidenceReader(rootsFor(WORKSPACE));
    const located = locateArchitectureEvidence(model, { commit: COMMIT, reader });

    expect(located.unresolved).toEqual([]);
    expect(located.total).toBeGreaterThan(0);
    expect(located.located).toBe(located.total);
    expect(validateArchitectureExplorer(located.model)).toEqual([]);

    for (const entry of allEvidence(located.model)) {
      expect(entry.commit).toBe(COMMIT);
      expect(entry.contentSha256).toMatch(/^[0-9a-f]{64}$/);
      const content = readFileSync(join(WORKSPACE, 'repos', repoDir(entry.repo), entry.path));
      expect(createHash('sha256').update(content).digest('hex')).toBe(entry.contentSha256);
    }

    // A relation line points at the probe symbol; the file node is file-level (line null).
    const reserveRelation = located.model.relations.find((relation) =>
      relation.evidence.some((entry) => entry.path === 'src/inventory-client.ts'),
    );
    const consumerEntry = reserveRelation?.evidence.find(
      (entry) => entry.path === 'src/inventory-client.ts',
    );
    expect(consumerEntry?.line).toBe(
      expectedLine('acme/orders', 'src/inventory-client.ts', 'reserveStock'),
    );
    const fileNode = located.model.nodes.find(
      (node) => node.kind === 'file' && node.name === 'inventory-client.ts',
    );
    expect(fileNode?.evidence[0]?.line).toBeNull();
    const symbolNode = located.model.nodes.find(
      (node) =>
        node.kind === 'symbol' &&
        node.name === 'reserveStock' &&
        node.evidence[0]?.repo === 'acme/orders',
    );
    expect(symbolNode?.evidence[0]?.line).toBe(
      expectedLine('acme/orders', 'src/inventory-client.ts', 'reserveStock'),
    );
  });

  it('reports a null line when the probe symbol is absent from the file (module-level fact)', () => {
    const topology: CrossRepoTopologyLike = {
      edges: [
        {
          consumerRepo: 'acme/orders',
          providerRepo: 'acme/inventory',
          kind: 'event',
          symbols: [],
          consumerFiles: ['src/publisher.ts'],
          providerFiles: ['src/inventory-api.ts'],
        },
      ],
    };
    const model = buildArchitectureExplorer(topology, { systemName: 'acme' });
    const located = locateArchitectureEvidence(model, {
      commit: COMMIT,
      reader: createWorkspaceEvidenceReader(rootsFor(WORKSPACE)),
    });
    expect(located.unresolved).toEqual([]);
    expect(allEvidence(located.model).every((entry) => entry.line === null)).toBe(true);
  });

  it('leaves a path unlocated when its file or repository is missing and reports the gap', () => {
    const topology: CrossRepoTopologyLike = {
      edges: [
        {
          consumerRepo: 'acme/orders',
          providerRepo: 'acme/inventory',
          kind: 'http',
          symbols: ['reserveStock'],
          consumerFiles: ['src/inventory-client.ts', 'src/missing.ts'],
          providerFiles: ['src/inventory-api.ts'],
        },
        {
          consumerRepo: 'acme/ghost',
          providerRepo: 'acme/inventory',
          kind: 'http',
          symbols: ['reserveStock'],
          consumerFiles: ['src/ghost.ts'],
          providerFiles: ['src/inventory-api.ts'],
        },
      ],
    };
    const model = buildArchitectureExplorer(topology, { systemName: 'acme' });
    const located = locateArchitectureEvidence(model, {
      commit: COMMIT,
      reader: createWorkspaceEvidenceReader(rootsFor(WORKSPACE)),
    });
    expect(located.unresolved).toEqual([
      { repo: 'acme/ghost', path: 'src/ghost.ts' },
      { repo: 'acme/orders', path: 'src/missing.ts' },
    ]);
    expect(located.located).toBeLessThan(located.total);
    const missing = allEvidence(located.model).find(
      (entry) => entry.repo === 'acme/orders' && entry.path === 'src/missing.ts',
    );
    expect(missing?.contentSha256).toBeUndefined();
    expect(missing?.commit).toBeUndefined();
  });

  it('refuses a commit that is not a 40-hex SHA before reading anything', () => {
    const model = built();
    const reader = createWorkspaceEvidenceReader(rootsFor(WORKSPACE));
    expect(() => locateArchitectureEvidence(model, { commit: 'ABC', reader })).toThrow(
      /40-hex SHA/,
    );
    expect(() => verifyArchitectureEvidence(model, { commit: 'ABC', reader })).toThrow(
      /40-hex SHA/,
    );
  });

  it('accepts a plain record of roots and refuses paths that escape the checkout', () => {
    const reader = createWorkspaceEvidenceReader({
      'acme/orders': join(WORKSPACE, 'repos', 'orders'),
    });
    expect(reader.read('acme/orders', 'src/publisher.ts')).toContain('publishOrderPlaced');
    expect(reader.read('acme/orders', './src/publisher.ts')).toContain('publishOrderPlaced');
    expect(reader.read('acme/orders', 'src\\publisher.ts')).toContain('publishOrderPlaced');
    expect(reader.read('acme/orders', '')).toBeNull();
    expect(reader.read('acme/orders', '/etc/passwd')).toBeNull();
    expect(reader.read('acme/orders', '../inventory/src/inventory-api.ts')).toBeNull();
    expect(reader.read('acme/orders', 'src/../src/publisher.ts')).toBeNull();
    expect(reader.read('acme/unknown', 'src/publisher.ts')).toBeNull();
    expect(reader.read('acme/orders', 'src/nope.ts')).toBeNull();
  });
});

describe('evidence verification re-opens every entry and fails closed on drift', () => {
  it('reports every located entry as reopenable on an untouched workspace', () => {
    const model = built();
    const reader = createWorkspaceEvidenceReader(rootsFor(WORKSPACE));
    const located = locateArchitectureEvidence(model, { commit: COMMIT, reader });
    const verified = verifyArchitectureEvidence(located.model, { commit: COMMIT, reader });
    expect(verified.mismatches).toEqual([]);
    expect(verified.checked).toBe(located.total);
  });

  it('detects a single-byte content change as a content hash mismatch', () => {
    const base = scratchCopy();
    const reader = createWorkspaceEvidenceReader(rootsFor(base));
    const located = locateArchitectureEvidence(built(), { commit: COMMIT, reader });
    const target = join(base, 'repos', 'orders', 'src', 'inventory-client.ts');
    writeFileSync(target, `${readFileSync(target, 'utf8')}// tampered\n`, 'utf8');
    const verified = verifyArchitectureEvidence(located.model, { commit: COMMIT, reader });
    expect(verified.mismatches.length).toBeGreaterThan(0);
    expect(new Set(verified.mismatches.map((entry) => entry.reason))).toEqual(
      new Set(['content-sha256-mismatch']),
    );
    expect(verified.mismatches.every((entry) => entry.repo === 'acme/orders')).toBe(true);
  });

  it('detects a deleted file, a different commit and an unlocated model', () => {
    const base = scratchCopy();
    const reader = createWorkspaceEvidenceReader(rootsFor(base));
    const located = locateArchitectureEvidence(built(), { commit: COMMIT, reader });
    rmSync(join(base, 'repos', 'ledger', 'src', 'ledger-schema.json'));
    const deleted = verifyArchitectureEvidence(located.model, { commit: COMMIT, reader });
    expect(deleted.mismatches.length).toBeGreaterThan(0);
    expect(new Set(deleted.mismatches.map((entry) => entry.reason))).toEqual(
      new Set(['missing-file']),
    );
    const otherCommit = 'ffffffffffffffffffffffffffffffffffffffff';
    const mismatched = verifyArchitectureEvidence(located.model, {
      commit: otherCommit,
      reader: createWorkspaceEvidenceReader(rootsFor(WORKSPACE)),
    });
    expect(new Set(mismatched.mismatches.map((entry) => entry.reason))).toEqual(
      new Set(['commit-mismatch']),
    );
    const unlocated = verifyArchitectureEvidence(built(), {
      commit: COMMIT,
      reader: createWorkspaceEvidenceReader(rootsFor(WORKSPACE)),
    });
    expect(new Set(unlocated.mismatches.map((entry) => entry.reason))).toEqual(
      new Set(['unlocated']),
    );
    expect(unlocated.mismatches.length).toBe(unlocated.checked);
  });

  it('detects a line outside the file range', () => {
    const reader = createWorkspaceEvidenceReader(rootsFor(WORKSPACE));
    const located = locateArchitectureEvidence(built(), { commit: COMMIT, reader });
    const broken: ArchitectureExplorer = {
      ...located.model,
      relations: located.model.relations.map((relation, index) =>
        index === 0
          ? {
              ...relation,
              evidence: relation.evidence.map((entry, position) =>
                position === 0 ? { ...entry, line: 9999 } : entry,
              ),
            }
          : relation,
      ),
    };
    const verified = verifyArchitectureEvidence(broken, { commit: COMMIT, reader });
    expect(verified.mismatches.map((entry) => entry.reason)).toEqual(['line-out-of-range']);
  });
});

describe('evidence shape validation fail-closes on malformed locator fields', () => {
  function withRelationEvidence(
    mutate: (entry: ArchitectureEvidence) => Record<string, unknown>,
  ): string[] {
    const base = built();
    const relation = base.relations[0] as ArchitectureExplorer['relations'][number];
    const entry = relation.evidence[0] as ArchitectureEvidence;
    const broken = {
      ...base,
      relations: [
        { ...relation, evidence: [{ ...entry, ...mutate(entry) }] },
        ...base.relations.slice(1),
      ],
    } as unknown as ArchitectureExplorer;
    return validateArchitectureExplorer(broken).map((issue) => issue.code);
  }

  it('reports each malformed field with its own stable code', () => {
    expect(withRelationEvidence(() => ({ repo: '  ' }))).toContain('invalid-evidence-repo');
    expect(withRelationEvidence(() => ({ commit: 'not-a-sha' }))).toContain(
      'invalid-evidence-commit',
    );
    expect(withRelationEvidence(() => ({ contentSha256: 'abcd' }))).toContain(
      'invalid-evidence-hash',
    );
    expect(withRelationEvidence(() => ({ line: 0 }))).toContain('invalid-evidence-line');
    expect(withRelationEvidence(() => ({ line: 1.5 }))).toContain('invalid-evidence-line');
  });
});

describe('architecture drift compiler explains added, removed and moved facts', () => {
  it('reports an empty drift for two renders of the same topology', () => {
    const drift = diffArchitectureExplorers(built(), built());
    expect(drift.nodes.added).toEqual([]);
    expect(drift.nodes.removed).toEqual([]);
    expect(drift.nodes.moved).toEqual([]);
    expect(drift.relations.added).toEqual([]);
    expect(drift.relations.removed).toEqual([]);
    expect(drift.summary.unchangedNodes).toBe(built().nodes.length);
    expect(drift.before).toBe(COMMIT);
    expect(summarizeArchitectureDrift(drift)).toBe(
      `Architecture drift: nodes +0 -0 ~0, relations +0 -0 (unchanged ${String(built().nodes.length)} nodes / ${String(built().relations.length)} relations)\n`,
    );
  });

  it('explains the controlled next revision: one event edge removed, one HTTP edge added', () => {
    const before = built('topology.json');
    const after = built('topology-next.json');
    const drift = diffArchitectureExplorers(before, after);
    expect(drift.relations.removed.map((relation) => relation.kind)).toEqual(['event']);
    expect(drift.relations.added.map((relation) => relation.kind)).toEqual(['http']);
    expect(drift.relations.added[0]?.target).toContain('ledger-api');
    expect(drift.relations.added[0]?.source).toContain('inventory-client');
    expect(drift.nodes.added.length).toBeGreaterThan(0);
    expect(drift.nodes.removed.length).toBeGreaterThan(0);
    expect(drift.nodes.moved).toEqual([]);
    expect(drift.summary.unchangedRelations).toBe(before.relations.length - 1);
    expect(drift.after).toBe(COMMIT);
  });

  it('pairs a uniquely named file and its symbol as one move instead of remove plus add', () => {
    const edgeAt = (file: string): CrossRepoTopologyLike => ({
      edges: [
        {
          consumerRepo: 'acme/orders',
          providerRepo: 'acme/inventory',
          kind: 'http',
          symbols: ['reserveStock'],
          consumerFiles: [file],
          providerFiles: ['src/inventory-api.ts'],
        },
      ],
    });
    const before = buildArchitectureExplorer(edgeAt('src/inventory-client.ts'), {
      systemName: 'acme',
    });
    const after = buildArchitectureExplorer(edgeAt('lib/clients/inventory-client.ts'), {
      systemName: 'acme',
    });
    const drift = diffArchitectureExplorers(before, after);
    expect(drift.nodes.moved.map((move) => `${move.kind}:${move.name}`)).toEqual([
      'file:inventory-client.ts',
      'symbol:reserveStock',
    ]);
    for (const move of drift.nodes.moved) {
      expect(move.from).not.toBe(move.to);
    }
    expect(drift.nodes.removed.map((node) => node.kind)).toEqual(['package']);
    expect(drift.nodes.added.map((node) => node.kind)).toEqual(['package']);
  });

  it('does not guess a move when the name is ambiguous on either side', () => {
    const twoFiles = (first: string, second: string): CrossRepoTopologyLike => ({
      edges: [
        {
          consumerRepo: 'acme/orders',
          providerRepo: 'acme/inventory',
          kind: 'call',
          symbols: ['a'],
          consumerFiles: [first],
          providerFiles: ['src/inventory-api.ts'],
        },
        {
          consumerRepo: 'acme/orders',
          providerRepo: 'acme/inventory',
          kind: 'call',
          symbols: ['b'],
          consumerFiles: [second],
          providerFiles: ['src/inventory-api.ts'],
        },
      ],
    });
    const before = buildArchitectureExplorer(twoFiles('src/one/index.ts', 'src/two/index.ts'), {
      systemName: 'acme',
    });
    const after = buildArchitectureExplorer(twoFiles('lib/one/index.ts', 'lib/two/index.ts'), {
      systemName: 'acme',
    });
    const drift = diffArchitectureExplorers(before, after);
    expect(drift.nodes.moved.map((move) => move.kind)).toEqual(['symbol', 'symbol']);
    expect(drift.nodes.moved.some((move) => move.name === 'index.ts')).toBe(false);
    expect(drift.nodes.removed.filter((node) => node.name === 'index.ts')).toHaveLength(2);
    expect(drift.nodes.added.filter((node) => node.name === 'index.ts')).toHaveLength(2);
  });

  it('reports a deleted file as removed and refuses a move when 1 removal matches 2 additions', () => {
    const edge = (files: string[]): CrossRepoTopologyLike => ({
      edges: [
        {
          consumerRepo: 'acme/orders',
          providerRepo: 'acme/inventory',
          kind: 'call',
          symbols: ['a'],
          consumerFiles: files,
          providerFiles: ['src/inventory-api.ts'],
        },
      ],
    });
    const deletion = diffArchitectureExplorers(
      buildArchitectureExplorer(edge(['src/one.ts', 'src/two.ts']), { systemName: 'acme' }),
      buildArchitectureExplorer(edge(['src/one.ts']), { systemName: 'acme' }),
    );
    expect(deletion.nodes.moved).toEqual([]);
    expect(deletion.nodes.removed).toEqual([
      {
        fqn: 'system.acme.repo.acme.orders.pkg.src.file.two_2e_ts',
        name: 'two.ts',
        kind: 'file',
        level: 'file',
        parent: 'system.acme.repo.acme.orders.pkg.src',
      },
      {
        fqn: 'system.acme.repo.acme.orders.pkg.src.file.two_2e_ts.sym.a',
        name: 'a',
        kind: 'symbol',
        level: 'symbol',
        parent: 'system.acme.repo.acme.orders.pkg.src.file.two_2e_ts',
      },
    ]);

    const oneToTwo = diffArchitectureExplorers(
      buildArchitectureExplorer(edge(['src/util.ts']), { systemName: 'acme' }),
      buildArchitectureExplorer(edge(['src/a/util.ts', 'src/b/util.ts']), { systemName: 'acme' }),
    );
    expect(oneToTwo.nodes.moved).toEqual([]);
    expect(oneToTwo.nodes.removed.filter((node) => node.name === 'util.ts')).toHaveLength(1);
    expect(oneToTwo.nodes.added.filter((node) => node.name === 'util.ts')).toHaveLength(2);
  });

  it('explains a node whose parent stays the same as neither moved nor changed', () => {
    const base = built();
    const renamed = {
      ...base,
      nodes: base.nodes.map((node) => node),
      relations: [],
    } as ArchitectureExplorer;
    const drift = diffArchitectureExplorers(base, renamed);
    expect(drift.nodes.moved).toEqual([]);
    expect(drift.nodes.removed).toEqual([]);
    expect(drift.relations.removed.length).toBe(base.relations.length);
    expect(drift.summary.unchangedRelations).toBe(0);
  });
});
