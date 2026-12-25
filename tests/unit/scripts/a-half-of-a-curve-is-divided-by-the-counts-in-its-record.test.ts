// **A half of a committed curve is divided by the counts the record itself publishes.**
//
// §163.1 found two of the four published curves divided by a denominator read from an artifact at `/tmp`, so the figure
// could not be re-derived on any machine but the one that wrote it. `coverage.byPullRequest` now carries the golden count
// of every pull request a run emitted on, and its sum is the curve's own denominator. These cases hold the three
// properties that make that safe:
//
//   1. **The record is a denominator only when it adds up.** A coverage block that sums to another number is a record of
//      a different run, and the instrument exits rather than dividing by it.
//   2. **The corpus still wins when offered**, because a profile is a rule over golden categories the artifact does not
//      carry.
//   3. **The committed curves are re-derived by CI from committed artifacts**, so a curve that moves without its artifact
//      fails a gate instead of aging in a paragraph.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const SCRIPT = 'scripts/cut-curve.mjs';
const A = 'https://example.test/a/pull/1';
const B = 'https://example.test/b/pull/2';

interface Finding {
  pr: string;
  path: string;
  category: string;
  matchedGoldens?: number[];
}

/** A two-pull-request artifact with four goldens on each and the matching split published on its coverage block. */
function artifact(coverage?: Array<{ pr: string; goldens: number }>): string {
  const findings: Finding[] = [];
  for (const pr of [A, B]) {
    for (let index = 0; index < 12; index += 1) {
      findings.push({
        pr,
        path: `src/file${String(index)}.ts`,
        category: 'bug',
        matchedGoldens: index < 4 ? [index] : [],
      });
    }
  }
  const record: Record<string, unknown> = {
    measuredAt: '2026-11-25',
    rankedFindings: findings,
    truePositives: 8,
    falseNegatives: 0,
    emissionRules: {
      shipped: {
        steps: [
          { kind: 'drop', categories: ['test'] },
          { kind: 'budget', k: 12 },
        ],
        point: { k: findings.length, truePositives: 8 },
      },
    },
  };
  if (coverage !== undefined) record['coverage'] = { byPullRequest: coverage };
  return JSON.stringify(record);
}

/** A corpus with four goldens on each pull request, eight in all. */
function corpus(): string {
  return JSON.stringify([
    {
      githubPrUrl: A,
      comments: [
        { category: 'bug' },
        { category: 'bug' },
        { category: 'bug' },
        { category: 'bug' },
      ],
    },
    {
      githubPrUrl: B,
      comments: [
        { category: 'bug' },
        { category: 'bug' },
        { category: 'bug' },
        { category: 'bug' },
      ],
    },
  ]);
}

interface SplitHalf {
  chosenOn: string;
  denominatorSource: string;
  chosenGoldens: number;
  heldOutGoldens: number;
  budget: number;
  chosenF1: number;
  heldOut: { f1: number };
}

interface CurveRecord {
  version: string;
  results: Array<{ splitHalf?: SplitHalf }>;
}

function run(files: { artifact: string; corpus?: string }): {
  code: number;
  out: string;
  record?: CurveRecord;
} {
  const directory = mkdtempSync(join(tmpdir(), 'cut-curve-record-'));
  const artifactPath = join(directory, 'artifact.json');
  const jsonPath = join(directory, 'out.json');
  writeFileSync(artifactPath, files.artifact);
  const argv = [SCRIPT, artifactPath, '--split-half', '--budgets', '2,4,12', '--json', jsonPath];
  if (files.corpus !== undefined) {
    const corpusPath = join(directory, 'corpus.json');
    writeFileSync(corpusPath, files.corpus);
    argv.push('--corpus', corpusPath);
  }
  try {
    const out = execFileSync('node', argv, { encoding: 'utf8' });
    return { code: 0, out, record: JSON.parse(readFileSync(jsonPath, 'utf8')) as CurveRecord };
  } catch (error) {
    const failed = error as { status?: number; stdout?: string; stderr?: string };
    return { code: failed.status ?? 1, out: `${failed.stdout ?? ''}${failed.stderr ?? ''}` };
  }
}

describe('a half of a curve is divided by the counts in its record', () => {
  const published = [
    { pr: A, goldens: 4 },
    { pr: B, goldens: 4 },
  ];

  it('reads each half denominator from coverage.byPullRequest when no corpus is offered', () => {
    const { code, out, record } = run({ artifact: artifact(published) });
    expect(code).toBe(0);
    const half = record!.results[0]!.splitHalf!;
    expect(half.denominatorSource).toBe('artifact');
    expect(half.chosenOn).toBe('chosen');
    // The split is by sorted pull request, so the even one chooses and the odd one holds out its own four goldens.
    expect(half.chosenGoldens).toBe(4);
    expect(half.heldOutGoldens).toBe(4);
    expect(half.chosenGoldens + half.heldOutGoldens).toBe(8);
    expect(half.heldOut.f1).toBeGreaterThan(0);
    expect(out).toContain('split-half');
    expect(out).toContain('held out F1');
  });

  it('refuses a coverage block whose golden counts are those of another run', () => {
    const { code, out } = run({
      artifact: artifact([
        { pr: A, goldens: 3 },
        { pr: B, goldens: 4 },
      ]),
    });
    expect(code).toBe(1);
    expect(out).toContain('coverage.byPullRequest sums to 7 goldens and the artifact scores 8');
  });

  it('refuses a half with neither a corpus nor a coverage block to divide by', () => {
    const { code, out } = run({ artifact: artifact() });
    expect(code).toBe(2);
    expect(out).toContain('--split-half needs --corpus');
    expect(out).toContain('coverage.byPullRequest');
  });

  it('lets the corpus set the denominator when it is offered, because a profile is not on the artifact', () => {
    const { code, record } = run({ artifact: artifact(published), corpus: corpus() });
    expect(code).toBe(0);
    expect(record!.results[0]!.splitHalf!.denominatorSource).toBe('corpus');
    expect(record!.results[0]!.splitHalf!.chosenGoldens).toBe(4);
    expect(record!.results[0]!.splitHalf!.heldOutGoldens).toBe(4);
  });

  it('keeps all five committed curves re-derived by CI from artifacts the repository holds', () => {
    const manifest = JSON.parse(readFileSync('package.json', 'utf8')) as {
      scripts: Record<string, string>;
    };
    const command = manifest.scripts['bench:cut-curve'] ?? '';
    const curves = [
      'benchmarks/cut-curve-aacr.json',
      'benchmarks/cut-curve-martian.json',
      'benchmarks/cut-curve-martian-core.json',
      'benchmarks/cut-curve-wide-martian.json',
      'benchmarks/cut-curve-wide-martian-core.json',
    ];
    for (const curve of curves) {
      expect(command).toContain(`--json ${curve}`);
      expect(existsSync(curve)).toBe(true);
      const committed = JSON.parse(readFileSync(curve, 'utf8')) as CurveRecord;
      expect(committed.version).toBe('cut-curve-v1');
      expect(committed.results[0]!.splitHalf).toBeDefined();
    }
    const workflow = readFileSync('.github/workflows/ci.yml', 'utf8');
    expect(workflow).toContain('Re-derive the five cut curves');
    expect(workflow).toContain('npm run bench:cut-curve');
    for (const curve of curves) {
      expect(workflow).toContain(curve);
    }
  });
});
