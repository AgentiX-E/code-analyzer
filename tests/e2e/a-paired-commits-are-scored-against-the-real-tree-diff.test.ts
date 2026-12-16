// The user story: I have two real releases of my workspace and want the delivered CLI to compare them and explain
// what appeared, disappeared or moved. This drives `architecture explore` twice and `architecture diff` on the
// committed paired-commit corpus (flask 2.2.5 + werkzeug 2.3.8 -> flask 3.0.3 + werkzeug 3.0.3), checks the drift
// against the real tree-diff gold and pins the committed DriftF1 reading.

import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..', '..');
const TSX = join(ROOT, 'node_modules', '.bin', 'tsx');
const CORPUS = join(ROOT, 'tests', 'fixtures', 'architecture-drift-corpus.json');
const RECORD = join(ROOT, 'benchmarks', 'architecture-explorer-fidelity.json');

const scratch = mkdtempSync(join(tmpdir(), 'architecture-paired-commit-e2e-'));

afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

interface Corpus {
  readonly pairs: readonly {
    readonly id: string;
    readonly systemName: string;
    readonly beforeTopology: unknown;
    readonly afterTopology: unknown;
    readonly gold: {
      readonly added: readonly string[];
      readonly removed: readonly string[];
      readonly moved: readonly { readonly from: string; readonly to: string }[];
    };
  }[];
}

function runCli(args: readonly string[]): {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
} {
  const result = spawnSync(TSX, ['packages/cli/src/index.ts', ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, TSX_TSCONFIG_PATH: 'tsconfig.tests.json' },
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

describe('paired real commits are compared by the delivered CLI and scored against the tree diff', () => {
  const corpus = JSON.parse(readFileSync(CORPUS, 'utf8')) as Corpus;
  const pair = corpus.pairs[0]!;

  it('explores both releases and reports the real drift between them', () => {
    const beforeTopology = join(scratch, 'before-topology.json');
    const afterTopology = join(scratch, 'after-topology.json');
    writeFileSync(beforeTopology, JSON.stringify(pair.beforeTopology), 'utf8');
    writeFileSync(afterTopology, JSON.stringify(pair.afterTopology), 'utf8');
    const beforeModel = join(scratch, 'before.json');
    const afterModel = join(scratch, 'after.json');
    const driftFile = join(scratch, 'drift.json');

    for (const [topology, html, model] of [
      [beforeTopology, join(scratch, 'before.html'), beforeModel],
      [afterTopology, join(scratch, 'after.html'), afterModel],
    ] as const) {
      const explored = runCli([
        'architecture',
        'explore',
        '--topology',
        topology,
        '--system-name',
        pair.systemName,
        '-o',
        html,
        '--json',
        model,
      ]);
      expect(explored.status, explored.stderr).toBe(0);
    }

    const diff = runCli([
      'architecture',
      'diff',
      '--before',
      beforeModel,
      '--after',
      afterModel,
      '--json',
      driftFile,
    ]);
    expect(diff.status, diff.stderr).toBe(0);
    expect(diff.stdout).toContain(
      'Architecture drift: nodes +17 -7 ~6, relations +17 -9 (unchanged 146 nodes / 60 relations)',
    );

    const drift = JSON.parse(readFileSync(driftFile, 'utf8')) as {
      readonly nodes: {
        readonly added: readonly { readonly kind: string; readonly name: string }[];
        readonly removed: readonly { readonly kind: string; readonly name: string }[];
        readonly moved: readonly { readonly kind: string; readonly name: string }[];
      };
      readonly relations: {
        readonly added: readonly unknown[];
        readonly removed: readonly unknown[];
      };
    };
    expect(drift.nodes.moved.filter((node) => node.kind === 'file')).toEqual([
      {
        name: 'scaffold.py',
        kind: 'file',
        from: expect.stringContaining('pkg.src'),
        to: expect.stringContaining('sansio'),
      },
    ]);
    expect(drift.nodes.added.some((node) => node.kind === 'file' && node.name === 'app.py')).toBe(
      true,
    );
    expect(drift.relations.added.length).toBe(17);
    expect(drift.relations.removed.length).toBe(9);
  });

  it('pins the committed DriftF1 reading and its false-positive classification', () => {
    const record = JSON.parse(readFileSync(RECORD, 'utf8')) as {
      readonly pairedCommitDrift: {
        readonly corpus: string;
        readonly pairs: number;
        readonly filesModelled: number;
        readonly goldAdded: number;
        readonly goldRemoved: number;
        readonly goldMoved: number;
        readonly predictedAdded: number;
        readonly predictedRemoved: number;
        readonly predictedMoved: number;
        readonly truePositive: number;
        readonly falsePositive: number;
        readonly falseNegative: number;
        readonly precision: number;
        readonly recall: number;
        readonly f1: number;
        readonly identicalPairEmpty: boolean;
        readonly deterministic: boolean;
        readonly unexpected: readonly string[];
        readonly missed: readonly string[];
      };
    };
    expect(record.pairedCommitDrift).toEqual({
      corpus: 'tests/fixtures/architecture-drift-corpus.json',
      pairs: 1,
      filesModelled: 42,
      goldAdded: pair.gold.added.length,
      goldRemoved: pair.gold.removed.length,
      goldMoved: pair.gold.moved.length,
      predictedAdded: 3,
      predictedRemoved: 2,
      predictedMoved: 1,
      truePositive: 2,
      falsePositive: 4,
      falseNegative: 0,
      precision: 0.333333,
      recall: 1,
      f1: 0.5,
      identicalPairEmpty: true,
      deterministic: true,
      unexpected: [
        'added:pallets/flask|src/flask/debughelpers.py',
        'added:pallets/werkzeug|src/werkzeug/sansio/response.py',
        'removed:pallets/flask|tests/test_cli.py',
        'removed:pallets/flask|tests/test_testing.py',
      ],
      missed: [],
    });
  });
});
