// A curve that is anchored where the list ends, and the ceiling that made the next feature look worth building
//
// **§262.4 said nineteen of the twenty-two points are volume and registered the accuracy lever as unpriced.** Pricing it
// is arithmetic before it is a feature: the protocol matches one comment to at most one golden, so a subset of `V`
// comments over `G` goldens cannot hold more than `min(V, M)` true positives, where `M` is the matching the whole list
// reaches. **Two caps, and the tests below exist because using only one of them produces a bound that looks like an
// opportunity and is a fabrication**: with the golden count alone the ceiling at our own 1 054 comments would print
// 82.34 %, when the list has no 1 054th distinct golden to find and the reading is 40.08 %.
//
// **The anchor is the test that matters.** At the list's own size the ceiling must equal the reading to the digit, because
// a selector has nothing left to reject. A curve that misses its own end point is measuring a different list.

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { artifact, main } from '../../../scripts/aacr-volume-curve.mjs';
import {
  CURVE_VOLUMES,
  ceilingAt,
  postedList,
  rankedAt,
  volumeCurve,
} from '../../../scripts/lib/volume-curve.mjs';

/** One finding row as an artifact carries it: the site, the score, and the goldens it already matched. */
const row = (pr: string, startLine: number, score: number, matchedGoldens: number[] = []) => ({
  pr,
  path: `src/File${String(startLine)}.ts`,
  startLine,
  endLine: startLine,
  severity: 'medium',
  category: 'correctness',
  lane: 'correctness',
  score,
  actionable: true,
  matchedGoldens,
  features: { grounded: true },
});

/** Three pull requests, six comments, three goldens - small enough to reason about, real enough to have a cut. */
const posted = [
  row('pull-a', 10, 0.9, [0]),
  row('pull-a', 20, 0.8, []),
  row('pull-b', 10, 0.7, [0]),
  row('pull-b', 20, 0.6, []),
  row('pull-c', 10, 0.5, [0]),
  row('pull-c', 20, 0.4, []),
];

const captured = () => {
  const lines: string[] = [];
  const errors: string[] = [];
  return {
    lines,
    errors,
    io: { log: (line: string) => lines.push(line), error: (line: string) => errors.push(line) },
  };
};

describe('the ceiling is arithmetic over two caps', () => {
  it('is the volume cap below the list, and equals the reading at the list', () => {
    // Six comments, six goldens, three reachable: at volume three the bound is 2·3/(3+6) = 66.7 %.
    const curve = volumeCurve({ posted, goldens: 6, volumes: [3, 6] });
    expect(curve.reachable).toBe(3);
    expect(curve.points[0]?.tp).toBe(3);
    expect(curve.points[0]?.ceiling).toBeCloseTo(2 / 3, 10);
    // **The anchor**: at the list's own size the ceiling is the reading, because nothing is left to reject.
    expect(curve.points[1]?.headroom).toBeCloseTo(0, 10);
    expect(curve.points[1]?.ceiling).toBeCloseTo(Number(curve.points[1]?.f1), 10);
  });

  it('is the matching cap above it, which is what the golden count alone gets wrong', () => {
    // Ten comments, ten goldens, but only two reachable: at volume ten the bound is 2·2/(10+10) = 20 %, not 100 %.
    const many = Array.from({ length: 10 }, (_, at) =>
      row('pull-a', at + 1, 1 - at / 100, at < 2 ? [at] : []),
    );
    const curve = volumeCurve({ posted: many, goldens: 10, volumes: [10] });
    expect(curve.reachable).toBe(2);
    expect(curve.points[0]?.ceiling).toBeCloseTo(0.2, 10);
    expect(ceilingAt(10, 10, 2).tp).toBe(2);
  });

  it('reads a volume that is not a number as no volume, rather than as a NaN bound', () => {
    expect(ceilingAt(Number.NaN, 6, 3).volume).toBe(0);
    expect(ceilingAt(undefined as never, 6, 3).volume).toBe(0);
    expect(ceilingAt(-5, 6, 3).volume).toBe(0);
  });

  it('refuses a bound with no denominator, and one with no cap', () => {
    expect(() => ceilingAt(10, 0, 5)).toThrow(/golden count/u);
    expect(() => ceilingAt(10, 10, Number.NaN)).toThrow(/matching the posted list reaches/u);
  });
});

describe('the curve is the list, thinned by the allocator the volume test uses', () => {
  it('reads fewer true positives as the volume falls, and never more than the volume', () => {
    const curve = volumeCurve({ posted, goldens: 3, volumes: [2, 4, 6] });
    expect(curve.posted).toBe(6);
    expect(curve.goldens).toBe(3);
    for (const point of curve.points) expect(point.tp).toBeLessThanOrEqual(point.emitted);
    expect(curve.points[0]?.tp).toBeLessThanOrEqual(curve.points[2]?.tp ?? 0);
  });

  it('carries the residue when the pool cannot reach the volume it was asked for', () => {
    const curve = volumeCurve({ posted, goldens: 3, volumes: [9] });
    expect(curve.points[0]?.shortfall).toBe(3);
    expect(curve.points[0]?.emitted).toBe(6);
  });

  it('reads a volume it cannot parse as zero, and does not invent a point', () => {
    const curve = volumeCurve({ posted, goldens: 6, volumes: [Number.NaN] as number[] });
    expect(curve.points[0]?.volume).toBe(0);
    expect(curve.points[0]?.emitted).toBe(0);
  });

  it('refuses an empty list, because a list with no volume has no curve', () => {
    expect(() => volumeCurve({ posted: [], goldens: 3 })).toThrow(/empty list|no volume/u);
  });

  it('is the same reading twice, because the allocator is a total order', () => {
    const once = volumeCurve({ posted, goldens: 3, volumes: [4] });
    const twice = volumeCurve({ posted: [...posted].reverse(), goldens: 3, volumes: [4] });
    expect(twice.points[0]).toEqual(once.points[0]);
  });

  it('names the prize a perfect filter would take: one comment per reachable golden', () => {
    const curve = volumeCurve({ posted, goldens: 6, volumes: [6] });
    expect(curve.filter.comments).toBe(3);
    expect(curve.filter.f1).toBeCloseTo(2 / 3, 10);
  });
});

describe('a candidate ranking is a function, and the plumbing does not care which', () => {
  it('reaches the ceiling when the ranking is the answer key, and falls below it when inverted', () => {
    const key = (finding: { matchedGoldens?: number[] }) => (finding.matchedGoldens ?? []).length;
    const atCeiling = rankedAt({ posted, goldens: 6, volume: 3, rank: key });
    const inverted = rankedAt({
      posted,
      goldens: 6,
      volume: 3,
      rank: (finding: any) => -key(finding),
    });
    expect(atCeiling.tp).toBe(3);
    expect(atCeiling.f1).toBeCloseTo(2 / 3, 10);
    expect(inverted.tp).toBe(0);
  });

  it('refuses a ranking that is not a function', () => {
    expect(() => rankedAt({ posted, goldens: 3, volume: 3, rank: 7 as never })).toThrow(
      /function of a finding/u,
    );
  });
});

describe('the posted list is the shipped cut, applied per pull request', () => {
  it('reads the rows an artifact carries and applies the budget', () => {
    const rows = Array.from({ length: 15 }, (_, at) => row('pull-a', at + 1, 1 - at / 100));
    const list = postedList({ rankedFindings: rows });
    // The cut keeps twelve per pull request, and the twelve highest-scored ones.
    expect(list).toHaveLength(12);
    expect(list.at(-1)?.startLine).toBe(12);
  });

  it('refuses an artifact with no rows, rather than drawing a curve over nothing', () => {
    expect(() => postedList({})).toThrow(/rankedFindings/u);
    expect(() => postedList({ rankedFindings: [] })).toThrow(/rankedFindings/u);
  });
});

describe('the command publishes the curve and holds it to the committed artifact', () => {
  const pool = {
    goldensByPull: { 'pull-a': 1, 'pull-b': 1, 'pull-c': 1 },
    rankedFindings: posted,
  };
  const poolFile = () => {
    const dir = mkdtempSync(join(tmpdir(), 'volume-curve-'));
    const path = join(dir, 'pool.json');
    writeFileSync(path, JSON.stringify(pool));
    return { dir, path };
  };

  it('says when the pool ran out before the volume it was asked for', () => {
    const { path } = poolFile();
    const { lines, io } = captured();
    expect(main([path, '--volumes', '9'], io)).toBe(0);
    expect(lines[2]).toContain('pool exhausted 3 short');
  });

  it('prints one line per volume and the filter line', () => {
    const { path } = poolFile();
    const { lines, io } = captured();
    expect(main([path, '--volumes', '2,3,6'], io)).toBe(0);
    expect(lines[0]).toContain('posted 6 comments over 3 goldens');
    expect(lines).toHaveLength(2 + 3 + 1);
    expect(lines.at(-1)).toContain('513 comments'.replace('513', '3'));
  });

  it('writes the artifact it can then check, and fails when the rows move under it', () => {
    const { dir, path } = poolFile();
    const out = join(dir, 'curve.json');
    const quiet = captured();
    expect(main([path, '--out', out], quiet.io)).toBe(0);

    const check = captured();
    expect(main([path, '--check', out], check.io)).toBe(0);
    expect(check.lines[0]).toContain('curve matches');

    const moved = { ...pool, rankedFindings: [...posted, row('pull-d', 10, 0.3, [0])] };
    writeFileSync(path, JSON.stringify(moved));
    const drift = captured();
    expect(main([path, '--check', out], drift.io)).toBe(1);
    expect(drift.errors[0]).toContain('no longer matches the rows');
  });

  it('refuses a check with nothing to compare against', () => {
    const { dir, path } = poolFile();
    const { errors, io } = captured();
    expect(main([path, '--check', join(dir, 'absent.json')], io)).toBe(1);
    expect(errors[0]).toContain('no committed curve');
  });

  it('prints json, a usage line, and refuses an argument it does not know', () => {
    const { path } = poolFile();
    const asJson = captured();
    expect(main([path, '--json'], asJson.io)).toBe(0);
    const parsed = JSON.parse(asJson.lines.join('\n'));
    expect(parsed.posted).toBe(6);
    expect(parsed.reachable).toBe(3);
    expect(parsed.points).toHaveLength(CURVE_VOLUMES.length);

    const usage = captured();
    expect(main(['--help'], usage.io)).toBe(0);
    expect(usage.lines[0]).toContain('usage: node scripts/aacr-volume-curve.mjs');

    expect(() => main(['--nonsense'], captured().io)).toThrow(/unknown argument/u);
  });

  it('fails on a pool file that is not there', () => {
    expect(() => main(['/tmp/no-such-pool-for-volume-curve.json'], captured().io)).toThrow(
      /no pool artifact/u,
    );
  });

  it('treats a flag with nothing after it as absent, and an empty volume list as no points', () => {
    const { path } = poolFile();
    const noOut = captured();
    expect(main([path, '--out'], noOut.io)).toBe(0);
    expect(noOut.lines[1]).toContain('volume');
    const noCheck = captured();
    expect(main([path, '--check'], noCheck.io)).toBe(0);
    const noVolumes = captured();
    expect(main([path, '--volumes', ''], noVolumes.io)).toBe(0);
    expect(noVolumes.lines).toHaveLength(3);
  });

  it('runs as a command, which is the only way the entry guard is exercised', () => {
    const printed = execFileSync(
      'node',
      [
        'scripts/aacr-volume-curve.mjs',
        'benchmarks/aacr-pool-196.json',
        '--json',
        '--volumes',
        '110',
      ],
      { cwd: process.cwd(), encoding: 'utf8' },
    );
    const parsed = JSON.parse(printed);
    expect(parsed.points).toHaveLength(1);
    expect(parsed.points[0].volume).toBe(110);
  });

  it('is the same bytes on the committed artifact as on a fresh render', () => {
    const committed = JSON.parse(
      readFileSync(join(process.cwd(), 'benchmarks', 'aacr-volume-curve.json'), 'utf8'),
    );
    const poolFileOnDisk = JSON.parse(
      readFileSync(join(process.cwd(), 'benchmarks', 'aacr-pool-196.json'), 'utf8'),
    );
    expect(artifact(poolFileOnDisk)).toEqual(committed);
  });
});
