// The union's command line: one level, printed twice, and a refusal that writes nothing
//
// **A command that computes a figure on one path and not another is two instruments with one name.** The union's `main`
// draws the level before it decides how to print, so the text reading and the `--json` reading are the same numbers -
// and a machine-readable artifact that lacked the level would be a different measurement from the printed one, which is
// how a downstream gate ends up comparing a figure to a blank.
//
// **The refusals are tested where they are cheapest to get wrong: before anything is written.** A refused union must
// leave no `--out` file behind, because a stale artifact beside a failed command reads as a successful one to every
// reader that only looks at the tree.

import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { main } from '../../../scripts/aacr-pool-union.mjs';

const SCRIPT = 'scripts/aacr-pool-union.mjs';
const CORPUS = 'Alibaba-Aone/aacr-bench (Apache-2.0, public on Hugging Face)';

/** A finding as an artifact carries it: the pull, the site, and the goldens it already matched. */
const row = (pr: string, startLine: number, matchedGoldens: number[] = []) => ({
  pr,
  path: 'src/a.ts',
  startLine,
  endLine: startLine,
  score: 0.9 - startLine / 1000,
  actionable: true,
  matchedGoldens,
});

const configuration = {
  emissionProfile: 'advisory',
  pullRequestBudget: 12,
  secondConcern: true,
  foldSameSite: true,
  sameSiteConcerns: 3,
};

/**
 * **Two slices over four pull requests**, with the coverage rows a level divides by.
 *
 * The goldens are chosen so every number below is exact rather than rounded into agreement: seven comments, four of them
 * credited, fourteen goldens in the denominator.
 */
const SLICE_A = {
  provenance: { runId: '48708326353' },
  corpus: CORPUS,
  corpusVersion: 'v1',
  datasetRows: 4,
  judge: { model: 'deepseek-chat', prompt: 'aacr-judge-v1' },
  corpusSlice: { skip: 0, requested: 2 },
  prsReviewed: 2,
  configuration: { ...configuration, maxPullRequests: 2, secondConcernMode: 'fold' },
  rankedFindings: [
    row('o/r#1', 10, [1]),
    row('o/r#1', 11, [2]),
    row('o/r#2', 20, [1]),
    row('o/r#2', 21),
    row('o/r#2', 22),
    row('o/r#2', 23),
  ],
  coverage: {
    byPullRequest: [
      { pr: 'o/r#1', goldens: 3 },
      { pr: 'o/r#2', goldens: 5 },
    ],
  },
};

const SLICE_B = {
  provenance: { runId: '48909494193' },
  corpus: CORPUS,
  corpusVersion: 'v1',
  datasetRows: 4,
  judge: { model: 'deepseek-chat', prompt: 'aacr-judge-v1' },
  corpusSlice: { skip: 2, requested: 2 },
  prsReviewed: 2,
  // **The same arm spelled the other way**: `shipped` is `fold` after promotion, which is why the signature is the
  // resolved knobs and the two slice-owned keys are removed.
  configuration: { ...configuration, maxPullRequests: 2, secondConcernMode: 'shipped' },
  rankedFindings: [row('o/r#3', 30, [1])],
  coverage: {
    byPullRequest: [
      { pr: 'o/r#3', goldens: 2 },
      // **A silent pull**: this is the denominator a level gets wrong by dropping the pulls it said nothing about.
      { pr: 'o/r#4', goldens: 4 },
    ],
  },
};

function bench() {
  const dir = mkdtempSync(join(tmpdir(), 'pool-union-cli-'));
  const a = join(dir, 'a.json');
  const b = join(dir, 'b.json');
  writeFileSync(a, JSON.stringify(SLICE_A));
  writeFileSync(b, JSON.stringify(SLICE_B));
  return { dir, a, b };
}

const run = (args: string[]) => {
  const result = spawnSync('node', [SCRIPT, ...args], { encoding: 'utf-8' });
  return { code: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
};

describe('aacr-pool-union — the command returns the reading it printed', () => {
  /**
   * **The same command, called rather than piped.**
   *
   * The five cases above measure what a reader sees; these measure what the command computed, because a pipe can only
   * be asserted on its text and the text is formatting. `main` returns `{ merged, level, comparison }`, so the numbers
   * below are the command's own - the same objects the printed lines were rendered from.
   */
  it('returns the union and its level without a pipe in the way', () => {
    const { dir, a, b } = bench();
    try {
      const reading = main([a, b]);
      expect(reading).not.toBeNull();
      expect(reading?.merged.rows).toHaveLength(7);
      expect(reading?.merged.pullRequestsReviewed).toBe(4);
      expect(reading?.level?.goldens).toBe(14);
      expect(reading?.level?.protocol.tp).toBe(4);
      expect(reading?.comparison).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('returns the same reading when the only difference is how it was printed', () => {
    const { dir, a, b } = bench();
    try {
      const text = main([a, b]);
      const machine = main([a, b, '--json']);
      // **One computation, two audiences**: the `--json` branch returns the level the text branch printed.
      expect(machine?.level).toEqual(text?.level);
      expect(machine?.merged.rows).toEqual(text?.merged.rows);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('returns null when it was asked for usage, because no reading was taken', () => {
    expect(main([])).toBeNull();
  });
});

describe('aacr-pool-union — the command prints the level it computed, on both paths', () => {
  it('prints a level with the whole corpus as its denominator, silent pulls included', () => {
    const { dir, a, b } = bench();
    try {
      const { code, stdout } = run([a, b]);
      expect(code).toBe(0);
      // Four pull requests read, three of them with findings, seven comments over fourteen goldens.
      expect(stdout).toContain('union: 4 pull requests read, 3 with findings, 7 rows');
      expect(stdout).toContain(
        'level (shipped cut, drop test + test paths + budget 12): 4 pull requests',
      );
      expect(stdout).toContain('14 goldens, 7 comments');
      expect(stdout).toContain('P 57.14'); // 4 of 7
      expect(stdout).toContain('R 28.57'); // 4 of 14
      expect(stdout).toContain('F1 38.10'); // 2·4 / (7 + 14)
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('publishes the same level through --json, so the artifact and the print are one measurement', () => {
    const { dir, a, b } = bench();
    try {
      const text = run([a, b]);
      const machine = run([a, b, '--json']);
      expect(machine.code).toBe(0);

      const parsed = JSON.parse(machine.stdout) as {
        pullRequestsReviewed: number;
        rows: number;
        level: {
          goldens: number;
          emitted: number;
          protocol: { tp: number; precision: number; f1: number };
        };
      };
      expect(parsed.pullRequestsReviewed).toBe(4);
      expect(parsed.rows).toBe(7);
      expect(parsed.level.goldens).toBe(14);
      expect(parsed.level.emitted).toBe(7);
      expect(parsed.level.protocol.tp).toBe(4);

      // **The two paths agree digit for digit**, which is the property the JSON branch could silently lose by
      // computing its own level after the print.
      expect(text.stdout).toContain(`F1 ${(parsed.level.protocol.f1 * 100).toFixed(2)}`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('writes the artifact when asked, and the artifact carries the rows and the goldens it was drawn from', () => {
    const { dir, a, b } = bench();
    try {
      const out = join(dir, 'nested', 'pool.json');
      const { code } = run([a, b, '--out', out]);
      expect(code).toBe(0);
      expect(existsSync(out)).toBe(true);

      const artifact = JSON.parse(readFileSync(out, 'utf-8')) as {
        slices: { runId: string }[];
        goldensByPull: Record<string, number>;
        rankedFindings: unknown[];
      };
      expect(artifact.slices.map((slice) => slice.runId)).toEqual(['48708326353', '48909494193']);
      expect(Object.keys(artifact.goldensByPull)).toEqual(['o/r#1', 'o/r#2', 'o/r#3', 'o/r#4']);
      expect(artifact.rankedFindings).toHaveLength(7);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('says why no level was drawn, instead of dying on a denominator that names fewer pulls', () => {
    // **§261.4's defect, one instrument later**: four pull requests read, three in the coverage, and a level over the
    // three would be a figure over the pulls that had findings - the flattering direction, because the missing pull is
    // where recall went. The refusal is right; the command still has a head-to-head to print, so it carries the sentence.
    const dir = mkdtempSync(join(tmpdir(), 'pool-union-cli-'));
    try {
      const a = join(dir, 'a.json');
      const b = join(dir, 'b.json');
      writeFileSync(
        a,
        JSON.stringify({
          ...SLICE_A,
          coverage: { byPullRequest: [{ pr: 'o/r#1', goldens: 3 }] },
        }),
      );
      writeFileSync(b, JSON.stringify(SLICE_B));

      const reading = main([a, b]);
      expect(reading?.level).toBeNull();
      expect(reading?.levelRefused).toContain('against 4 reviewed');

      const { code, stdout } = run([a, b]);
      expect(code).toBe(0);
      expect(stdout).toContain('level: not drawn — the coverage rows name');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('refuses two slices that share a pull request, names it, and leaves no artifact behind', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pool-union-cli-'));
    try {
      const a = join(dir, 'a.json');
      const b = join(dir, 'b.json');
      const out = join(dir, 'pool.json');
      writeFileSync(a, JSON.stringify(SLICE_A));
      writeFileSync(
        b,
        JSON.stringify({
          ...SLICE_B,
          rankedFindings: [row('o/r#2', 99)],
        }),
      );

      const { code, stderr } = run([a, b, '--out', out]);
      expect(code).not.toBe(0);
      expect(stderr).toContain('o/r#2');
      // **A refused union writes nothing**: a stale artifact beside a failed command is read as a successful one.
      expect(existsSync(out)).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('says what it is for when it is given no slice, rather than failing on an empty list', () => {
    const { code, stdout } = run([]);
    expect(code).toBe(0);
    expect(stdout).toContain('usage: node scripts/aacr-pool-union.mjs');
    expect(stdout).toContain('disjoint, one arm, one corpus, one judge');
  });

  it('draws the head-to-head when a baseline is named, and counts the pulls it never reached', () => {
    const { dir, a, b } = bench();
    try {
      const baseline = join(dir, 'baseline.json');
      writeFileSync(
        baseline,
        JSON.stringify({
          version: 1,
          pulls: {
            'o/r#1': { goldens: 3, matches: [[1], [2], [9]], keep: [true, true, false] },
            // **A pull nobody in this tree reviewed**, so the unreached count is exercised rather than assumed zero.
            'o/r#99': { goldens: 2, matches: [[1]], keep: [true] },
          },
        }),
      );

      const { code, stdout } = run([a, b, '--baseline', baseline]);
      expect(code).toBe(0);
      expect(stdout).toContain('shared: 1 pull requests, 3 goldens');
      expect(stdout).toContain('unreached baseline pulls: o/r#99');
      expect(stdout).toContain('this repository');
      expect(stdout).toContain('the competitor');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('refuses an argument it does not know, and a slice that is not on disk, by name', () => {
    const { dir, a } = bench();
    try {
      const unknown = run([a, '--verbose']);
      expect(unknown.code).not.toBe(0);
      expect(unknown.stderr).toContain('unknown argument "--verbose"');

      const missing = run([a, join(dir, 'absent.json')]);
      expect(missing.code).not.toBe(0);
      expect(missing.stderr).toContain('no artifact at');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
