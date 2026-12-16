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
  parseArchitectureRelationDriftGold,
  relationFactKey,
  scoreArchitectureDriftF1,
  scoreArchitectureRelationDriftF1,
} from '@code-analyzer/intelligence';
import type {
  ArchitectureDrift,
  ArchitectureDriftGold,
  ArchitectureRelationDriftGold,
  ArchitectureRelationFact,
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

function relationFact(overrides: Partial<ArchitectureRelationFact> = {}): ArchitectureRelationFact {
  return {
    consumerRepo: 'acme/orders',
    consumerPath: 'src/orders.ts',
    providerRepo: 'acme/inventory',
    providerPath: 'src/inventory-api.ts',
    symbol: 'reserveStock',
    kind: 'call',
    ...overrides,
  };
}

describe('relation-drift gold parsing', () => {
  it('refuses malformed documents and facts with named errors', () => {
    expect(() => parseArchitectureRelationDriftGold(null)).toThrow(/must be an object/);
    expect(() => parseArchitectureRelationDriftGold({ version: '2.0' })).toThrow(/version/);
    expect(() => parseArchitectureRelationDriftGold({ version: '1.0', after: [] })).toThrow(
      /"before" must be an array/,
    );
    expect(() =>
      parseArchitectureRelationDriftGold({ version: '1.0', before: [null], after: [] }),
    ).toThrow(/before\[0\]: must be an object/);
    expect(() =>
      parseArchitectureRelationDriftGold({
        version: '1.0',
        before: [{ ...relationFact(), symbol: '' }],
        after: [],
      }),
    ).toThrow(/"symbol" must be a non-empty string/);
    expect(() =>
      parseArchitectureRelationDriftGold({
        version: '1.0',
        before: [{ ...relationFact(), kind: 'unknown' }],
        after: [],
      }),
    ).toThrow(/"kind" must be a declared relation kind/);
  });

  it('refuses non-normalized paths and duplicate facts', () => {
    for (const badPath of ['/abs.ts', 'src\\win.ts', 'src//x.ts', './x.ts', 'src/../x.ts']) {
      expect(() =>
        parseArchitectureRelationDriftGold({
          version: '1.0',
          before: [{ ...relationFact(), consumerPath: badPath }],
          after: [],
        }),
      ).toThrow(/must be a normalized repository-relative path/);
    }
    const fact = relationFact();
    expect(() =>
      parseArchitectureRelationDriftGold({
        version: '1.0',
        before: [fact, fact],
        after: [],
      }),
    ).toThrow(/duplicate fact/);
  });

  it('returns the parsed fact sets and a stable key', () => {
    const fact = relationFact();
    const parsed = parseArchitectureRelationDriftGold({
      version: '1.0',
      before: [fact],
      after: [fact],
    });
    expect(parsed.before).toEqual([fact]);
    expect(parsed.after).toEqual([fact]);
    expect(relationFactKey(fact)).toBe(
      'acme/orders|src/orders.ts|acme/inventory|src/inventory-api.ts|reserveStock|call',
    );
  });
});

describe('relation-drift F1 scoring', () => {
  it('scores an exact empty change as F1 1 and a missed fact as a full miss', () => {
    const before = explorer(['src/orders.ts']);
    const after = explorer(['src/orders.ts']);
    const drift = diffArchitectureExplorers(before, after);
    const gold: ArchitectureRelationDriftGold = {
      before: [relationFact()],
      after: [relationFact()],
    };
    const empty = scoreArchitectureRelationDriftF1(before, after, drift, gold);
    expect(empty.relations.overall).toEqual({
      gold: 0,
      predicted: 0,
      truePositive: 0,
      falsePositive: 0,
      falseNegative: 0,
      precision: 1,
      recall: 1,
      f1: 1,
    });
    expect(empty.deterministic).toBe(true);

    const missed = scoreArchitectureRelationDriftF1(before, after, drift, {
      before: [relationFact()],
      after: [relationFact({ symbol: 'reserveStock' }), relationFact({ symbol: 'releaseStock' })],
    });
    expect(missed.relations.added).toEqual({
      gold: 1,
      predicted: 0,
      truePositive: 0,
      falsePositive: 0,
      falseNegative: 1,
      precision: 1,
      recall: 0,
      f1: 0,
    });
    expect(missed.missed).toEqual([
      'added:acme/orders|src/orders.ts|acme/inventory|src/inventory-api.ts|releaseStock|call',
    ]);
  });

  it('sorts lifecycle file facts and reports both unexpected and missed relation facts', () => {
    const before = explorer(['src/orders.ts']);
    const after = explorer(['src/orders.ts']);
    const filesDrift: ArchitectureDrift = {
      ...emptyDrift(),
      files: {
        added: ['acme/b|src/z.ts', 'acme/a|src/a.ts'],
        removed: ['acme/c|src/c.ts', 'acme/a|src/b.ts'],
        moved: [
          { from: 'acme/a|src/old.ts', to: 'acme/a|src/new.ts' },
          { from: 'acme/a|src/old2.ts', to: 'acme/a|src/new2.ts' },
        ],
        graphEntered: [],
        graphLeft: [],
      },
    };
    expect(fileDriftFacts(before, after, filesDrift)).toEqual({
      added: ['acme/a|src/a.ts', 'acme/b|src/z.ts'],
      removed: ['acme/a|src/b.ts', 'acme/c|src/c.ts'],
      moved: ['acme/a|src/old.ts -> acme/a|src/new.ts', 'acme/a|src/old2.ts -> acme/a|src/new2.ts'],
    });

    const actual = explorer(['src/orders.ts']);
    const changed = buildArchitectureExplorer(
      {
        edges: [
          {
            consumerRepo: 'acme/orders',
            providerRepo: 'acme/inventory',
            kind: 'call',
            symbols: ['reserveStock', 'extra'],
            consumerFiles: ['src/orders.ts'],
            providerFiles: ['src/inventory-api.ts'],
          },
        ],
      },
      { systemName: 'acme' },
    );
    const drift = diffArchitectureExplorers(actual, changed);
    const scored = scoreArchitectureRelationDriftF1(actual, changed, drift, {
      before: [relationFact({ symbol: 'removedSymbol' })],
      after: [relationFact()],
    });
    expect(scored.relations.added.falsePositive).toBe(1);
    expect(scored.relations.removed.falseNegative).toBe(1);
    expect(scored.unexpected).toEqual([
      'added:acme/orders|src/orders.ts|acme/inventory|src/inventory-api.ts|extra|call',
    ]);
    expect(scored.missed).toEqual([
      'added:acme/orders|src/orders.ts|acme/inventory|src/inventory-api.ts|reserveStock|call',
      'removed:acme/orders|src/orders.ts|acme/inventory|src/inventory-api.ts|removedSymbol|call',
    ]);
    expect(scored.relations.overall.f1).toBe(0);
  });

  it('ignores relation refs missing from the model and relations without evidence', () => {
    const before = explorer(['src/orders.ts']);
    const after = explorer(['src/orders.ts']);
    const base = diffArchitectureExplorers(before, after);
    const withUnknown: ArchitectureDrift = {
      ...base,
      relations: {
        added: [
          {
            id: 'e-missing',
            source: 's',
            target: 't',
            kind: 'call',
          },
        ],
        removed: [],
      },
    };
    const scored = scoreArchitectureRelationDriftF1(before, after, withUnknown, {
      before: [],
      after: [],
    });
    expect(scored.relations.overall.predicted).toBe(0);

    const evidenceLess = {
      ...before,
      relations: before.relations.map((relation) => ({ ...relation, evidence: [] })),
    };
    const withEvidenceLess: ArchitectureDrift = {
      ...base,
      relations: {
        added: [{ id: evidenceLess.relations[0]!.id, source: 's', target: 't', kind: 'call' }],
        removed: [],
      },
    };
    const skipped = scoreArchitectureRelationDriftF1(before, evidenceLess, withEvidenceLess, {
      before: [],
      after: [],
    });
    expect(skipped.relations.overall.predicted).toBe(0);
  });

  it('reports the frozen reading on the real release pair against the independent AST gold', () => {
    const pair = corpus.pairs[0]!;
    const before = buildArchitectureExplorer(pair.beforeTopology, {
      systemName: pair.systemName,
    });
    const after = buildArchitectureExplorer(pair.afterTopology, {
      systemName: pair.systemName,
    });
    const drift = diffArchitectureExplorers(before, after, {
      beforeInventory: parseArchitectureFileInventory(pair.beforeInventory),
      afterInventory: parseArchitectureFileInventory(pair.afterInventory),
    });
    const gold = parseArchitectureRelationDriftGold(
      JSON.parse(
        readFileSync(
          join(ROOT, 'tests', 'fixtures', 'architecture-relation-drift-gold.json'),
          'utf8',
        ),
      ),
    );
    const scored = scoreArchitectureRelationDriftF1(before, after, drift, gold);
    expect(scored.relations.added).toEqual({
      gold: 17,
      predicted: 17,
      truePositive: 17,
      falsePositive: 0,
      falseNegative: 0,
      precision: 1,
      recall: 1,
      f1: 1,
    });
    expect(scored.relations.removed).toEqual({
      gold: 8,
      predicted: 9,
      truePositive: 8,
      falsePositive: 1,
      falseNegative: 0,
      precision: 8 / 9,
      recall: 1,
      f1: (2 * (8 / 9)) / (8 / 9 + 1),
    });
    expect(scored.relations.overall).toEqual({
      gold: 25,
      predicted: 26,
      truePositive: 25,
      falsePositive: 1,
      falseNegative: 0,
      precision: 25 / 26,
      recall: 1,
      f1: (2 * (25 / 26)) / (25 / 26 + 1),
    });
    expect(scored.unexpected).toEqual([
      'removed:pallets/flask|tests/test_testing.py|pallets/werkzeug|src/werkzeug/__init__.py|__init__.py|import',
    ]);
    expect(scored.missed).toEqual([]);
    expect(scored.deterministic).toBe(true);
  });
});
