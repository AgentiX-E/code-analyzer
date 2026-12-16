// @code-analyzer/intelligence — paired-commit DriftF1 scoring (R-285, G6)
//
// The real paired-commit fixture is a genuine release pair (flask 2.2.5 + werkzeug 2.3.8 -> flask 3.0.3 + werkzeug
// 3.0.3) whose gold is the repository tree diff projected onto the modelled file universe. The synthetic cases pin
// the precision/recall convention for empty gold, empty predictions and unmatched facts.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  buildArchitectureExplorer,
  diffArchitectureExplorers,
  fileDriftFacts,
  parseArchitectureFileInventory,
  scoreArchitectureDriftF1,
} from '@code-analyzer/intelligence';
import type {
  ArchitectureDrift,
  ArchitectureDriftGold,
  CrossRepoTopologyLike,
} from '@code-analyzer/intelligence';

const ROOT = join(__dirname, '..', '..', '..');

interface DriftCorpus {
  readonly pairs: readonly {
    readonly id: string;
    readonly systemName: string;
    readonly beforeTopology: CrossRepoTopologyLike;
    readonly afterTopology: CrossRepoTopologyLike;
    readonly beforeInventory: { readonly version: '1.0'; readonly files: readonly string[] };
    readonly afterInventory: { readonly version: '1.0'; readonly files: readonly string[] };
    readonly gold: ArchitectureDriftGold;
  }[];
}

const corpus = JSON.parse(
  readFileSync(join(ROOT, 'tests', 'fixtures', 'architecture-drift-corpus.json'), 'utf8'),
) as DriftCorpus;

function topology(files: readonly string[]): CrossRepoTopologyLike {
  return {
    edges: [
      {
        consumerRepo: 'acme/orders',
        providerRepo: 'acme/inventory',
        kind: 'call',
        symbols: ['reserveStock'],
        consumerFiles: files,
        providerFiles: ['src/inventory-api.ts'],
      },
    ],
  };
}

function explorer(files: readonly string[]): ReturnType<typeof buildArchitectureExplorer> {
  return buildArchitectureExplorer(topology(files), { systemName: 'acme' });
}

function emptyDrift(): ArchitectureDrift {
  return {
    version: '1.0',
    before: null,
    after: null,
    nodes: { added: [], removed: [], moved: [] },
    relations: { added: [], removed: [] },
    files: null,
    summary: {
      nodesAdded: 0,
      nodesRemoved: 0,
      nodesMoved: 0,
      relationsAdded: 0,
      relationsRemoved: 0,
      unchangedNodes: 0,
      unchangedRelations: 0,
    },
  };
}

describe('paired-commit DriftF1 on the real release corpus', () => {
  const pair = corpus.pairs[0]!;
  const before = buildArchitectureExplorer(pair.beforeTopology, {
    systemName: pair.systemName,
  });
  const after = buildArchitectureExplorer(pair.afterTopology, {
    systemName: pair.systemName,
  });
  const drift = diffArchitectureExplorers(before, after);

  it('resolves drift file facts to repository|path identities and scores the real tree-diff gold', () => {
    expect(fileDriftFacts(before, after, drift)).toEqual({
      added: [
        'pallets/flask|src/flask/debughelpers.py',
        'pallets/flask|src/flask/sansio/app.py',
        'pallets/werkzeug|src/werkzeug/sansio/response.py',
      ],
      removed: ['pallets/flask|tests/test_cli.py', 'pallets/flask|tests/test_testing.py'],
      moved: ['pallets/flask|src/flask/scaffold.py -> pallets/flask|src/flask/sansio/scaffold.py'],
    });

    const scored = scoreArchitectureDriftF1(before, after, drift, pair.gold);
    expect(scored.files.added).toEqual({
      gold: 1,
      predicted: 3,
      truePositive: 1,
      falsePositive: 2,
      falseNegative: 0,
      precision: 1 / 3,
      recall: 1,
      f1: 0.5,
    });
    expect(scored.files.removed).toEqual({
      gold: 0,
      predicted: 2,
      truePositive: 0,
      falsePositive: 2,
      falseNegative: 0,
      precision: 0,
      recall: 1,
      f1: 0,
    });
    expect(scored.files.moved).toEqual({
      gold: 1,
      predicted: 1,
      truePositive: 1,
      falsePositive: 0,
      falseNegative: 0,
      precision: 1,
      recall: 1,
      f1: 1,
    });
    expect(scored.files.overall).toEqual({
      gold: 2,
      predicted: 6,
      truePositive: 2,
      falsePositive: 4,
      falseNegative: 0,
      precision: 1 / 3,
      recall: 1,
      f1: 0.5,
    });
    expect(scored.unexpected).toEqual([
      'added:pallets/flask|src/flask/debughelpers.py',
      'added:pallets/werkzeug|src/werkzeug/sansio/response.py',
      'removed:pallets/flask|tests/test_cli.py',
      'removed:pallets/flask|tests/test_testing.py',
    ]);
    expect(scored.missed).toEqual([]);
    expect(scored.deterministic).toBe(true);
  });

  it('scores an identical pair as exact agreement on empty gold', () => {
    const scored = scoreArchitectureDriftF1(before, before, emptyDrift(), {
      added: [],
      removed: [],
      moved: [],
    });
    expect(scored.files.overall).toEqual({
      gold: 0,
      predicted: 0,
      truePositive: 0,
      falsePositive: 0,
      falseNegative: 0,
      precision: 1,
      recall: 1,
      f1: 1,
    });
    expect(scored.unexpected).toEqual([]);
    expect(scored.missed).toEqual([]);
  });
});

describe('DriftF1 precision and recall conventions', () => {
  it('scores a perfect added/removed match as F1 1 and lists nothing unmatched', () => {
    const before = explorer(['src/old-client.ts']);
    const after = explorer(['src/new-client.ts']);
    const drift = diffArchitectureExplorers(before, after);
    const scored = scoreArchitectureDriftF1(before, after, drift, {
      added: ['acme/orders|src/new-client.ts'],
      removed: ['acme/orders|src/old-client.ts'],
      moved: [],
    });
    expect(scored.files.added.f1).toBe(1);
    expect(scored.files.removed.f1).toBe(1);
    expect(scored.files.overall.f1).toBe(1);
    expect(scored.unexpected).toEqual([]);
    expect(scored.missed).toEqual([]);
  });

  it('reports a total miss when gold is empty and the compiler predicted a fact', () => {
    const before = explorer(['src/old-client.ts']);
    const after = explorer(['src/new-client.ts']);
    const drift = diffArchitectureExplorers(before, after);
    const scored = scoreArchitectureDriftF1(before, after, drift, {
      added: [],
      removed: [],
      moved: [],
    });
    expect(scored.files.added).toMatchObject({
      gold: 0,
      predicted: 1,
      precision: 0,
      recall: 1,
      f1: 0,
    });
    expect(scored.files.removed).toMatchObject({
      gold: 0,
      predicted: 1,
      precision: 0,
      recall: 1,
      f1: 0,
    });
    expect(scored.files.moved).toMatchObject({
      gold: 0,
      predicted: 0,
      precision: 1,
      recall: 1,
      f1: 1,
    });
    expect(scored.unexpected).toEqual([
      'added:acme/orders|src/new-client.ts',
      'removed:acme/orders|src/old-client.ts',
    ]);
  });

  it('reports recall 0 with precision 1 when the compiler predicted nothing but gold has facts', () => {
    const model = explorer(['src/old-client.ts']);
    const scored = scoreArchitectureDriftF1(model, model, emptyDrift(), {
      added: ['acme/orders|src/old-client.ts'],
      removed: [],
      moved: [
        {
          from: 'acme/orders|src/a.ts',
          to: 'acme/orders|src/b.ts',
        },
      ],
    });
    expect(scored.files.added).toEqual({
      gold: 1,
      predicted: 0,
      truePositive: 0,
      falsePositive: 0,
      falseNegative: 1,
      precision: 1,
      recall: 0,
      f1: 0,
    });
    expect(scored.files.moved).toMatchObject({
      gold: 1,
      predicted: 0,
      precision: 1,
      recall: 0,
      f1: 0,
    });
    expect(scored.missed).toEqual([
      'added:acme/orders|src/old-client.ts',
      'moved:acme/orders|src/a.ts -> acme/orders|src/b.ts',
    ]);
  });

  it('scores disjoint facts as zero precision, zero recall and zero F1', () => {
    const before = explorer(['src/old-client.ts']);
    const after = explorer(['src/new-client.ts']);
    const drift = diffArchitectureExplorers(before, after);
    const scored = scoreArchitectureDriftF1(before, after, drift, {
      added: ['acme/orders|src/other.ts'],
      removed: ['acme/orders|src/another.ts'],
    });
    expect(scored.files.added).toEqual({
      gold: 1,
      predicted: 1,
      truePositive: 0,
      falsePositive: 1,
      falseNegative: 1,
      precision: 0,
      recall: 0,
      f1: 0,
    });
    expect(scored.files.removed).toMatchObject({ precision: 0, recall: 0, f1: 0 });
    expect(scored.files.overall.f1).toBe(0);
    expect(scored.unexpected).toEqual([
      'added:acme/orders|src/new-client.ts',
      'removed:acme/orders|src/old-client.ts',
    ]);
    expect(scored.missed).toEqual([
      'added:acme/orders|src/other.ts',
      'removed:acme/orders|src/another.ts',
    ]);
  });

  it('sorts multiple missing facts and reports missed moved facts without a moved gold key', () => {
    const before = explorer(['src/inventory-client.ts']);
    const after = explorer(['lib/clients/inventory-client.ts']);
    const drift = diffArchitectureExplorers(before, after);
    const sortedMissing = scoreArchitectureDriftF1(before, after, emptyDrift(), {
      added: ['acme/orders|src/z.ts', 'acme/orders|src/a.ts'],
      removed: ['acme/orders|src/two.ts', 'acme/orders|src/one.ts'],
    });
    expect(sortedMissing.missed).toEqual([
      'added:acme/orders|src/a.ts',
      'added:acme/orders|src/z.ts',
      'removed:acme/orders|src/one.ts',
      'removed:acme/orders|src/two.ts',
    ]);
    const movedMismatch = scoreArchitectureDriftF1(before, after, drift, {
      added: [],
      removed: [],
      moved: [{ from: 'acme/orders|lib/other.ts', to: 'acme/orders|lib/elsewhere.ts' }],
    });
    expect(movedMismatch.unexpected).toEqual([
      'moved:acme/orders|src/inventory-client.ts -> acme/orders|lib/clients/inventory-client.ts',
    ]);
    expect(movedMismatch.missed).toEqual([
      'moved:acme/orders|lib/other.ts -> acme/orders|lib/elsewhere.ts',
    ]);
    expect(movedMismatch.files.overall).toMatchObject({
      gold: 1,
      predicted: 1,
      truePositive: 0,
      falsePositive: 1,
      falseNegative: 1,
      precision: 0,
      recall: 0,
      f1: 0,
    });
  });

  it('scores a moved file fact when the gold and compiler agree on the identity pair', () => {
    const before = explorer(['src/inventory-client.ts']);
    const after = explorer(['lib/clients/inventory-client.ts']);
    const drift = diffArchitectureExplorers(before, after);
    const scored = scoreArchitectureDriftF1(before, after, drift, {
      added: [],
      removed: [],
      moved: [
        {
          from: 'acme/orders|src/inventory-client.ts',
          to: 'acme/orders|lib/clients/inventory-client.ts',
        },
      ],
    });
    expect(scored.files.moved).toMatchObject({
      gold: 1,
      predicted: 1,
      truePositive: 1,
      f1: 1,
    });
  });
});

describe('file drift fact extraction is defensive', () => {
  it('sorts multiple moved file facts deterministically', () => {
    const before = explorer(['src/a.ts', 'src/b.ts']);
    const after = explorer(['lib/a.ts', 'lib/b.ts']);
    const drift = diffArchitectureExplorers(before, after);
    expect(fileDriftFacts(before, after, drift).moved).toEqual([
      'acme/orders|src/a.ts -> acme/orders|lib/a.ts',
      'acme/orders|src/b.ts -> acme/orders|lib/b.ts',
    ]);
  });

  it('ignores non-file nodes and unresolvable move or node references', () => {
    const before = explorer(['src/old-client.ts']);
    const after = explorer(['src/new-client.ts']);
    const synthetic: ArchitectureDrift = {
      ...emptyDrift(),
      nodes: {
        added: [
          {
            fqn: 'ghost.added.file',
            name: 'ghost.ts',
            kind: 'file',
            level: 'file',
            parent: null,
          },
          {
            fqn: 'ghost.added.package',
            name: 'ghost',
            kind: 'package',
            level: 'package',
            parent: null,
          },
        ],
        removed: [
          {
            fqn: 'ghost.removed.file',
            name: 'ghost.ts',
            kind: 'file',
            level: 'file',
            parent: null,
          },
          {
            fqn: 'ghost.removed.package',
            name: 'ghost',
            kind: 'package',
            level: 'package',
            parent: null,
          },
        ],
        moved: [
          { name: 'ghost.ts', kind: 'file', from: 'missing.before', to: 'missing.after' },
          { name: 'ghost', kind: 'package', from: 'a', to: 'b' },
        ],
      },
    };
    expect(fileDriftFacts(before, after, synthetic)).toEqual({
      added: [],
      removed: [],
      moved: [],
    });
  });
});

describe('lifecycle-aware DriftF1 on the real release corpus', () => {
  const pair = corpus.pairs[0]!;
  const before = buildArchitectureExplorer(pair.beforeTopology, {
    systemName: pair.systemName,
  });
  const after = buildArchitectureExplorer(pair.afterTopology, {
    systemName: pair.systemName,
  });

  it('reports only lifecycle facts and scores F1 1 when the inventories are supplied', () => {
    const drift = diffArchitectureExplorers(before, after, {
      beforeInventory: parseArchitectureFileInventory(pair.beforeInventory),
      afterInventory: parseArchitectureFileInventory(pair.afterInventory),
    });
    expect(drift.files).toEqual({
      added: ['pallets/flask|src/flask/sansio/app.py'],
      removed: [],
      moved: [
        {
          from: 'pallets/flask|src/flask/scaffold.py',
          to: 'pallets/flask|src/flask/sansio/scaffold.py',
        },
      ],
      graphEntered: [
        'pallets/flask|src/flask/debughelpers.py',
        'pallets/werkzeug|src/werkzeug/sansio/response.py',
      ],
      graphLeft: ['pallets/flask|tests/test_cli.py', 'pallets/flask|tests/test_testing.py'],
    });
    expect(fileDriftFacts(before, after, drift)).toEqual({
      added: ['pallets/flask|src/flask/sansio/app.py'],
      removed: [],
      moved: ['pallets/flask|src/flask/scaffold.py -> pallets/flask|src/flask/sansio/scaffold.py'],
    });
    const scored = scoreArchitectureDriftF1(before, after, drift, pair.gold);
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
    expect(scored.unexpected).toEqual([]);
    expect(scored.missed).toEqual([]);
    expect(scored.deterministic).toBe(true);
  });
});
