/**
 * **As a researcher, I read the read-side pricing from the committed draws and the CLI.** (R-338, §392–§393)
 *
 * `martian-read-side-price.mjs --check` reproduces the committed record byte for byte from the two committed budget-7
 * matrices, the corpus and the changed lines; `--assert` holds the two readings, the diff-named census, the
 * wrong-pull-request control, the three missed buckets, the cap sweep, the prize and the closed decision; a tampered
 * record is refused; and the CLI refuses to run with no action.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..', '..');
const CLI = join(ROOT, 'scripts', 'martian-read-side-price.mjs');
const RECORD = join(ROOT, 'benchmarks', 'martian-read-side-price.json');

type Draw = {
  key: string;
  run: string;
  matrix: string;
  reading: {
    comments: number;
    truePositives: number;
    f1: number;
    coreF1: number;
    clearsFloors: boolean;
  };
  credited: { n: number; diffNamed: number; rate: number };
  missed: { n: number; diffNamed: number; rate: number };
  wrongPullRequest: { diffNamed: number; denominator: number; uncontrolled: number; rate: number };
  buckets: { cutByBudget: number; namedNotCredited: number; neverNamed: number };
  sweep: Array<{ cap: number; missedDiffNamed: number; missedRate: number; wrongRate: number }>;
  prize: {
    all: { replacement: number; additive: number };
    core: { replacement: number; additive: number };
  };
};

type ReadSideRecord = {
  version: string;
  budget: number;
  caps: { sweep: number[]; primary: number; threshold: number };
  draws: Draw[];
  decision: string;
  rule: string;
  summary: string;
};

function run(args: string[]) {
  try {
    const stdout = execFileSync(process.execPath, [CLI, ...args], { cwd: ROOT, encoding: 'utf8' });
    return { stdout, stderr: '', status: 0 };
  } catch (error) {
    const failure = error as { stdout?: string; stderr?: string; status?: number };
    return {
      stdout: failure.stdout ?? '',
      stderr: failure.stderr ?? '',
      status: failure.status ?? 1,
    };
  }
}

const load = (): ReadSideRecord => JSON.parse(readFileSync(RECORD, 'utf8')) as ReadSideRecord;

describe('the read-side pricing is read from the committed draws', () => {
  it('reproduces the committed record byte for byte and asserts its arithmetic', () => {
    const checked = run(['--check', RECORD]);
    expect(checked.status).toBe(0);
    expect(checked.stdout).toContain('matches byte for byte');
    const asserted = run(['--assert', RECORD]);
    expect(asserted.status).toBe(0);
    expect(asserted.stdout).toContain('read-side green');
    expect(asserted.stdout).toContain('101/110 diff-named (0.9182)');
    expect(asserted.stdout).toContain('104/111 diff-named (0.9369)');
    expect(asserted.stdout).toContain('read-side-closed');
  });

  it('pins the two committed budget-7 draws and their readings', () => {
    const record = load();
    expect(record.version).toBe('martian-read-side-price-v1');
    expect(record.budget).toBe(7);
    expect(record.draws.map((draw) => [draw.key, draw.run, draw.matrix])).toEqual([
      ['R-336', '51567938800', 'benchmarks/martian-pool-matrix-agent-fold-b7.json'],
      ['R-337', '51589771126', 'benchmarks/martian-pool-matrix-agent-fold-b7-r6.json'],
    ]);
    expect(record.draws[0]?.reading).toMatchObject({
      comments: 160,
      truePositives: 63,
      f1: 0.3784,
      coreF1: 0.3899,
      clearsFloors: false,
    });
    expect(record.draws[1]?.reading).toMatchObject({
      comments: 165,
      truePositives: 62,
      f1: 0.3669,
      coreF1: 0.3653,
      clearsFloors: false,
    });
  });

  it('holds the 97-percent diff-named census, the wrong-pull-request control and the three missed buckets', () => {
    const record = load();
    const [first, second] = record.draws as [Draw, Draw];
    expect(first.missed).toMatchObject({ n: 110, diffNamed: 101, rate: 0.9182 });
    expect(first.credited).toMatchObject({ n: 63, diffNamed: 57, rate: 0.9048 });
    expect(first.wrongPullRequest).toMatchObject({
      diffNamed: 16,
      denominator: 110,
      uncontrolled: 0,
      rate: 0.1455,
    });
    expect(first.buckets).toEqual({ cutByBudget: 4, namedNotCredited: 49, neverNamed: 57 });
    expect(second.missed).toMatchObject({ n: 111, diffNamed: 104, rate: 0.9369 });
    expect(second.credited).toMatchObject({ n: 62, diffNamed: 54, rate: 0.871 });
    expect(second.wrongPullRequest).toMatchObject({
      diffNamed: 17,
      denominator: 110,
      uncontrolled: 1,
      rate: 0.1545,
    });
    expect(second.buckets).toEqual({ cutByBudget: 4, namedNotCredited: 62, neverNamed: 45 });
    expect(
      first.buckets.cutByBudget + first.buckets.namedNotCredited + first.buckets.neverNamed,
    ).toBe(first.missed.n);
  });

  it('publishes the cap sweep, the closed decision and the prize as credits per floor', () => {
    const record = load();
    expect(record.caps).toEqual({ sweep: [1, 2, 3, 5, 8, 12, 1000], primary: 1, threshold: 0.8 });
    const [first, second] = record.draws as [Draw, Draw];
    expect(first.sweep.map((row) => row.missedDiffNamed)).toEqual([
      101, 104, 107, 107, 107, 108, 108,
    ]);
    expect(first.sweep.map((row) => row.wrongRate)).toEqual([
      0.1455, 0.2091, 0.3091, 0.4091, 0.4545, 0.5, 0.5,
    ]);
    expect(second.sweep.map((row) => row.missedDiffNamed)).toEqual([
      104, 106, 108, 108, 108, 109, 109,
    ]);
    expect(record.decision).toBe('read-side-closed');
    expect(record.rule).toContain('at least 0.80 on both draws');
    expect(record.summary).toContain('read-side-closed');
    expect(first.prize).toEqual({
      all: { replacement: 2, additive: 2 },
      core: { replacement: 0, additive: 0 },
    });
    expect(second.prize).toEqual({
      all: { replacement: 4, additive: 4 },
      core: { replacement: 2, additive: 2 },
    });
  });

  it('refuses a tampered record and an invocation with no action', () => {
    const directory = mkdtempSync(join(tmpdir(), 'read-side-'));
    const tampered = join(directory, 'tampered.json');
    const record = load();
    (record as unknown as { decision: string }).decision = 'read-side-open';
    writeFileSync(tampered, `${JSON.stringify(record, null, 2)}\n`);
    const refused = run(['--assert', tampered]);
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain('does not follow the rule');
    const usage = run([]);
    expect(usage.status).toBe(2);
    expect(usage.stderr).toContain('usage: node scripts/martian-read-side-price.mjs');
  });
});
