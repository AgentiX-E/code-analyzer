import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * **Whether the pool contains a good enough reviewer, asked without building one.**
 *
 * The campaign has spent four rounds arguing that the Martian deficit is generation and one section (§250.2) observing
 * that our comments sit seven lines from the goldens while making a different claim. **Both arguments are about a
 * distance, and neither one bounded it.** This file pins the bound: a selector that already knew the verdicts is the
 * best any ranker can be, so `competitor - oracle` is the part of the gap that **no selection work can reach, at any
 * price**, and `oracle - shipped` is the part it can.
 *
 * **The reading that decides the campaign's next move is the sign of the shortfall, not its size.** Negative means the
 * pool already holds a reviewer that beats the competitor - the problem is which comments are shown, and that problem is
 * free to attack. Positive means no ranker can win and the next round must buy generation. **The two answers send the
 * money to different places**, which is why the verdict is a field rather than a sentence a reader has to derive.
 *
 * **Every number below is recomputed by running the instrument**, not by importing a constant: a test that asserted
 * `0.3043` against a literal would pass on the day the artifact changed and the claim stopped being true.
 */
const ROOT = resolve(__dirname, '../../..');
const SCRIPT = resolve(ROOT, 'scripts/oracle-frontier.mjs');
const ARTIFACT = resolve(ROOT, 'benchmarks/martian-bench.json');
const COMPETITOR = resolve(ROOT, 'benchmarks/same-cut-all.json');

type Step = { kind: string; k?: number } | { kind: string; categories: string[] };

interface Point {
  readonly emitted: number;
  readonly truePositives: number;
  readonly precision: number;
  readonly recall: number;
  readonly f1: number;
}

interface Report {
  readonly denominator: number;
  readonly pool: Point;
  readonly shipped: Point;
  readonly ceilingAtShippedCut: Point;
  readonly ceiling: Point;
  readonly bestCut: {
    readonly product: Point & { budget: number };
    readonly perfect: Point & { budget: number };
  };
  readonly theirs: {
    readonly emitted: number;
    readonly truePositives: number;
    readonly f1: number;
  };
  readonly derived: {
    readonly headroom: number;
    readonly shortfall: number;
    readonly shortfallAtShippedCut: number;
    readonly absent: number;
    readonly absentShare: number;
    readonly goldensNeeded: number | null;
    readonly cutCostsNothing: number;
    readonly breakEvenPrecision: number;
    readonly poolAsymptote: number;
  };
  readonly verdict: string;
  readonly shippableVerdict: string;
}

function run(artifact = ARTIFACT, competitor = COMPETITOR): Report {
  const out = join(mkdtempSync(join(tmpdir(), 'oracle-')), 'report.json');
  execFileSync(process.execPath, [SCRIPT, artifact, '--competitor', competitor, '--json', out], {
    cwd: ROOT,
    stdio: 'pipe',
  });
  return JSON.parse(readFileSync(out, 'utf-8')) as Report;
}

/** The exit code and stderr of a run that is meant to be refused, without letting vitest print the stack. */
function refusal(artifact: string, competitor = COMPETITOR): { code: number; stderr: string } {
  try {
    execFileSync(process.execPath, [SCRIPT, artifact, '--competitor', competitor], {
      cwd: ROOT,
      stdio: 'pipe',
    });
  } catch (error) {
    const failure = error as { status?: number; stderr?: Buffer };
    return { code: failure.status ?? -1, stderr: String(failure.stderr ?? '') };
  }
  return { code: 0, stderr: '' };
}

/** A copy of the artifact with one field changed, so a guard can be tested against a real row set. */
function mutated(change: (artifact: Record<string, unknown>) => void): string {
  const artifact = JSON.parse(readFileSync(ARTIFACT, 'utf-8')) as Record<string, unknown>;
  change(artifact);
  const path = join(mkdtempSync(join(tmpdir(), 'oracle-mut-')), 'artifact.json');
  writeFileSync(path, JSON.stringify(artifact));
  return path;
}

describe('the oracle frontier — what a perfect selector would have scored', () => {
  const report = run();

  it('rebuilds the point the artifact published, which is what makes the rest of the table about this run', () => {
    expect(report.shipped.emitted).toBe(429);
    expect(report.shipped.truePositives).toBe(83);
  });

  it('changes which comments reach the reader, never how many: the budget is the cut, not the order', () => {
    expect(report.ceilingAtShippedCut.emitted).toBe(report.shipped.emitted);
    expect(report.ceilingAtShippedCut.truePositives).toBeGreaterThanOrEqual(
      report.shipped.truePositives,
    );
  });

  it('finds the ceiling at the budget the frontier prefers rather than at the one the product ships', () => {
    expect(report.ceiling.f1).toBeCloseTo(0.3043, 4);
    expect(report.bestCut.perfect.budget).toBe(8);
    expect(report.bestCut.product.f1).toBeCloseTo(0.2925, 4);
  });

  it('never lets the perfect order lose to the product order at any budget it swept', () => {
    // **The invariant that makes the word "ceiling" true**: one ordering is a permutation of the other, so a comparison
    // that ever came out the other way would be a comparison across two different row sets.
    expect(report.ceiling.f1).toBeGreaterThanOrEqual(report.bestCut.product.f1);
    expect(report.ceilingAtShippedCut.f1).toBeGreaterThanOrEqual(report.shipped.f1);
  });

  it('says the pool was never the problem, because a perfect selector clears the competitor', () => {
    expect(report.verdict).toBe('selection-sufficient');
    expect(report.ceiling.f1).toBeGreaterThan(report.theirs.f1);
  });

  it('says the opposite at the cut the product ships, because the two questions have different prices', () => {
    // **The distinction the campaign needed and did not have**: tuning is answerable at the shipped cut and is worth
    // `0.33` there; the pool clears the bar only at a budget another board prices at −8.62. One verdict for both would
    // send the next round at the wrong axis.
    expect(report.shippableVerdict).toBe('selection-exhausted');
    expect(report.derived.shortfallAtShippedCut).toBeCloseTo(0.02, 2);
  });

  it('states the gain a change of budget would buy with fewer comments rather than more', () => {
    expect(report.derived.cutCostsNothing).toBeCloseTo(0.0167, 3);
    expect(report.bestCut.product.emitted).toBeLessThan(report.shipped.emitted);
  });

  it('adds the two halves back to the whole gap, so neither is quoted without the other', () => {
    const gap = report.theirs.f1 - report.shipped.f1;
    expect(report.derived.headroom + report.derived.shortfall).toBeCloseTo(gap, 10);
  });

  it('counts the goldens this run never produced as the part no ranker can reach', () => {
    expect(report.derived.absent).toBe(report.denominator - report.pool.truePositives);
    expect(report.derived.absentShare).toBeCloseTo(0.4451, 4);
  });

  it('prices generation at the shipped cut in credited goldens, not in comments', () => {
    expect(report.derived.goldensNeeded).toBe(8);
  });

  it('reports a break-even density of half the F1 it joins, which is the line every added comment faces', () => {
    expect(report.derived.breakEvenPrecision).toBeCloseTo(report.shipped.f1 / 2, 10);
  });

  it('shows that posting the whole pool would score below the ceiling, so volume is not a substitute', () => {
    expect(report.derived.poolAsymptote).toBeLessThan(report.ceiling.f1);
    expect(report.derived.poolAsymptote).toBeCloseTo(0.1848, 4);
  });
});

describe('the oracle frontier — the guards that stop it measuring something else', () => {
  it('refuses an artifact whose cut does not rebuild the counts it published', () => {
    const artifact = mutated((row) => {
      (row['emissionRules'] as { shipped: { steps: Step[] } }).shipped.steps = [
        { kind: 'drop', categories: ['test'] },
        { kind: 'budget', k: 9 },
      ];
    });
    const refused = refusal(artifact);
    expect(refused.code).toBe(1);
    expect(refused.stderr).toContain('the rebuild emits');
  });

  it('refuses a competitor file that carries no published row to compare against', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'oracle-nocomp-')), 'competitor.json');
    writeFileSync(path, JSON.stringify({ theirs: {} }));
    const refused = refusal(ARTIFACT, path);
    expect(refused.code).toBe(2);
    expect(refused.stderr).toContain('no theirs.asPublished row');
  });

  it('asks for an artifact and a competitor rather than guessing at defaults', () => {
    expect(() => execFileSync(process.execPath, [SCRIPT], { cwd: ROOT, stdio: 'pipe' })).toThrow();
  });
});
