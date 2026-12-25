// **A score floor is priced on one half of the board and accepted or refused on the half that did not choose it.**
//
// §162.6 proposed the floor as a precision device and refused it on the held-out half. `scripts/score-floor.mjs` is the
// instrument that prices it: the grid is calibrated on the even pull requests of the sorted board and the verdict is read
// on the odd ones, so a floor chosen because it was good cannot report itself as good. These cases hold the four things
// that make the reading a reading rather than a fit:
//
//   1. **The split is by pull request and sums to the profile.** A half whose goldens do not add up to the profile is
//      refused rather than divided by a denominator the floor never saw.
//   2. **The floor is chosen on the chosen half**, at the grid point that maximises that half's F1, and applied unchanged
//      to the other.
//   3. **The verdict is the resolution's, not the delta's sign**: a held-out gain below `0.0126` is `refused` even when
//      it is positive.
//   4. **Both arms are read the same way**, so a floor that transfers for one arm transfers because the held-out half
//      gained, not because the other arm was scored differently.

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const SCRIPT = 'scripts/score-floor.mjs';
const A = 'https://example.test/a/pull/1';
const B = 'https://example.test/b/pull/2';

/**
 * Two pull requests: the even one chooses the floor, the odd one decides the verdict.
 *
 * On each pull request the top-scoring comment is credited and the second is a false positive scored just below the
 * floor the chosen half will pick. `heldOutGoldens` is the denominator of the deciding half, which is the one parameter
 * the two verdicts differ by.
 */
function corpus(heldOutGoldens: number): string {
  return JSON.stringify([
    { githubPrUrl: A, comments: [{ category: 'bug' }] },
    {
      githubPrUrl: B,
      comments: Array.from({ length: heldOutGoldens }, () => ({ category: 'bug' })),
    },
  ]);
}

function artifact(): string {
  return JSON.stringify({
    rankedFindings: [
      { pr: A, path: 'a/one.ts', category: 'bug', score: 0.6, matchedGoldens: [0] },
      { pr: A, path: 'a/two.ts', category: 'bug', score: 0.44, matchedGoldens: [] },
      { pr: B, path: 'b/one.ts', category: 'bug', score: 0.8, matchedGoldens: [0] },
      { pr: B, path: 'b/two.ts', category: 'bug', score: 0.44, matchedGoldens: [] },
    ],
  });
}

/** An empty competitor record: every reading below is ours, and the competitor's arm is still priced and told. */
function baseline(): string {
  return JSON.stringify({ pulls: {} });
}

interface Reading {
  calibration: { floor: number; chosenF1: number };
  heldOut: { base: { f1: number }; atFloor: { f1: number }; delta: number };
  verdict: string;
}

interface FloorRecord {
  version: string;
  resolution: number;
  split: {
    chosen: { pullRequests: number; goldens: number };
    heldOut: { pullRequests: number; goldens: number };
  };
  readings: Record<'ours' | 'theirs', Reading>;
}

function run(files: { corpus: string; artifact?: string; baseline?: string; k?: number }): {
  code: number;
  out: string;
  record?: FloorRecord;
} {
  const directory = mkdtempSync(join(tmpdir(), 'score-floor-'));
  const artifactPath = join(directory, 'artifact.json');
  const baselinePath = join(directory, 'baseline.json');
  const corpusPath = join(directory, 'corpus.json');
  const jsonPath = join(directory, 'record.json');
  writeFileSync(artifactPath, files.artifact ?? artifact());
  writeFileSync(baselinePath, files.baseline ?? baseline());
  writeFileSync(corpusPath, files.corpus);
  try {
    const out = execFileSync(
      'node',
      [
        SCRIPT,
        '--artifact',
        artifactPath,
        '--baseline',
        baselinePath,
        '--corpus',
        corpusPath,
        '--k',
        String(files.k ?? 2),
        '--json',
        jsonPath,
      ],
      { encoding: 'utf8' },
    );
    return { code: 0, out, record: JSON.parse(readFileSync(jsonPath, 'utf8')) as FloorRecord };
  } catch (error) {
    const failed = error as { status?: number; stdout?: string; stderr?: string };
    return { code: failed.status ?? 1, out: `${failed.stdout ?? ''}${failed.stderr ?? ''}` };
  }
}

describe('a score floor is priced on one half and accepted or refused on the other', () => {
  it('calibrates on the even pull requests and transfers only when the held-out half clears the resolution', () => {
    const { code, out, record } = run({ corpus: corpus(1) });
    expect(code).toBe(0);
    expect(record).toBeDefined();
    const ours = record!.readings.ours!;
    // The chosen half's best floor is the first grid point that drops its 0.44 false positive: 0.46.
    expect(ours.calibration.floor).toBeCloseTo(0.46, 2);
    expect(ours.calibration.chosenF1).toBeCloseTo(1, 12);
    // The held-out half: 1 credited of 1 golden at the floor, against 1 of 2 comments without it.
    expect(ours.heldOut.base.f1).toBeCloseTo(2 / 3, 12);
    expect(ours.heldOut.atFloor.f1).toBeCloseTo(1, 12);
    expect(ours.heldOut.delta).toBeCloseTo(1 / 3, 12);
    expect(ours.verdict).toBe('transfers');
    expect(record!.version).toBe('score-floor-v1');
    expect(record!.resolution).toBeCloseTo(0.0126, 12);
    expect(record!.split).toEqual({
      chosen: { pullRequests: 1, goldens: 1 },
      heldOut: { pullRequests: 1, goldens: 1 },
    });
    expect(out).toContain('floor 0.46');
    expect(out).toContain('transfers');
    expect(out).toContain(
      'the floor is chosen on the chosen half and accepted or refused on the half that did not choose it.',
    );
  });

  it('refuses a floor whose held-out gain is positive but below the board resolution', () => {
    // The same chosen half picks the same floor; the deciding half holds nineteen goldens, so dropping one false positive
    // moves F1 by less than the 0.0126 two runs of this board would have to differ by.
    const { code, record } = run({ corpus: corpus(19) });
    expect(code).toBe(0);
    const ours = record!.readings.ours!;
    expect(ours.calibration.floor).toBeCloseTo(0.46, 2);
    expect(ours.heldOut.delta).toBeCloseTo(2 / 20 - 2 / 21, 12);
    expect(ours.heldOut.delta).toBeGreaterThan(0);
    expect(ours.heldOut.delta).toBeLessThan(0.0126);
    expect(ours.verdict).toBe('refused');
    // The other arm is held to the same bar on the same split, and its empty record clears nothing.
    expect(record!.readings.theirs!.verdict).toBe('refused');
    expect(record!.split.heldOut.goldens).toBe(19);
  });

  it('refuses a split whose halves do not sum to the profile it claims to divide', () => {
    const withUnseen = JSON.stringify([
      { githubPrUrl: A, comments: [{ category: 'bug' }] },
      { githubPrUrl: B, comments: [{ category: 'bug' }] },
      { githubPrUrl: 'https://example.test/c/pull/3', comments: [{ category: 'bug' }] },
    ]);
    const { code, out } = run({ corpus: withUnseen });
    expect(code).toBe(1);
    expect(out).toContain('the two halves hold 2 goldens and the profile holds 3');
  });
});
