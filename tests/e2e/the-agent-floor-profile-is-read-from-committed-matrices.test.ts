/**
 * **As a researcher, I read the reading agent's floor profile from committed matrices and the CLI, and see the fresh
 * run's confirmation beside it.** (R-336, §386)
 *
 * `martian-agent-floor.mjs --check` must reproduce the committed record byte for byte from the three committed agent
 * matrices and the golden corpus; `--assert` holds the discovery (budget 7 is the only budget clearing both floors on
 * both folded pools); a tampered record is refused; and when the §386 confirmation is committed, the harness and
 * field records of the fresh run agree with it.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..', '..');
const CLI = join(ROOT, 'scripts', 'martian-agent-floor.mjs');
const RECORD = join(ROOT, 'benchmarks', 'martian-agent-floor.json');
const HARNESS = join(ROOT, 'benchmarks', 'martian-harness-agent-fold-b7.json');
const FIELD = join(ROOT, 'benchmarks', 'martian-field-agent-fold-b7.json');

type Point = {
  budget: number;
  comments: number;
  truePositives: number;
  precision: number;
  recall: number;
  f1: number;
  coreTruePositives: number;
  coreF1: number;
  clearsFloors: boolean;
};

type FloorRecord = {
  source: {
    runs: Record<string, string>;
    pullRequests: number;
    goldens: number;
    coreGoldens: number;
  };
  discovery: {
    clearing: Record<string, number[]>;
    dualClearing: number[];
    profile: number | null;
    statement: string;
  };
  curves: Array<{ key: string; fold: boolean; points: Point[] }>;
  confirmation: null | {
    source: { run: string; head: string; preRegistration: string; matrix: string };
    reading: Point;
    curve: Point[];
    verdict: string;
    statement: string;
  };
};

function run(args: string[]): { stdout: string; stderr: string; status: number } {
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

const load = (): FloorRecord => JSON.parse(readFileSync(RECORD, 'utf8')) as FloorRecord;
const pointAt = (record: FloorRecord, key: string, budget: number): Point | undefined =>
  record.curves.find((curve) => curve.key === key)?.points.find((point) => point.budget === budget);

describe('the agent floor profile is read from the committed files', () => {
  it('reproduces the committed record byte for byte and asserts the discovery', () => {
    const checked = run(['--check', RECORD]);
    expect(checked.status).toBe(0);
    expect(checked.stdout).toContain('is the recomputation, byte for byte');
    const asserted = run(['--assert', RECORD]);
    expect(asserted.status).toBe(0);
    expect(asserted.stdout).toContain('budget 7 is the only dual-clearing budget');
  });

  it('names the three committed pools and reproduces each published reading at budget 12', () => {
    const record = load();
    expect(record.source).toMatchObject({
      runs: { 'R-320': '51220834459', 'R-328': '51382718230', 'R-329': '51460296319' },
      pullRequests: 50,
      goldens: 173,
      coreGoldens: 158,
    });
    expect(pointAt(record, 'R-320', 12)).toMatchObject({
      comments: 247,
      truePositives: 80,
      f1: 0.381,
      coreF1: 0.3852,
      clearsFloors: false,
    });
    expect(pointAt(record, 'R-328', 12)).toMatchObject({
      comments: 175,
      truePositives: 72,
      f1: 0.4138,
      coreF1: 0.4204,
      clearsFloors: true,
    });
    expect(pointAt(record, 'R-329', 12)).toMatchObject({
      comments: 190,
      truePositives: 68,
      f1: 0.3747,
      coreF1: 0.3678,
      clearsFloors: false,
    });
  });

  it('names budget 7 as the only budget clearing both floors on both folded pools', () => {
    const record = load();
    expect(record.discovery.clearing['R-320']).toEqual([]);
    expect(record.discovery.clearing['R-328']).toEqual([4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(record.discovery.clearing['R-329']).toEqual([7]);
    expect(record.discovery.dualClearing).toEqual([7]);
    expect(record.discovery.profile).toBe(7);
    expect(record.discovery.statement).toContain('the unfolded pool clears at no budget');
    expect(pointAt(record, 'R-328', 7)).toMatchObject({
      comments: 161,
      truePositives: 71,
      precision: 0.441,
      recall: 0.4104,
      f1: 0.4251,
      coreTruePositives: 69,
      coreF1: 0.4326,
      clearsFloors: true,
    });
    expect(pointAt(record, 'R-329', 7)).toMatchObject({
      comments: 174,
      truePositives: 67,
      precision: 0.3851,
      recall: 0.3873,
      f1: 0.3862,
      coreTruePositives: 63,
      coreF1: 0.3795,
      clearsFloors: true,
    });
    // The knife edge is recorded: budget 8 on the repeat misses the all-173 floor by five ten-thousandths.
    expect(pointAt(record, 'R-329', 8)).toMatchObject({ f1: 0.3853, clearsFloors: false });
  });

  it('refuses a tampered record and a CLI call with no action', () => {
    const directory = mkdtempSync(join(tmpdir(), 'agent-floor-'));
    const tampered = load();
    tampered.discovery.profile = 8;
    const profilePath = join(directory, 'profile.json');
    writeFileSync(profilePath, JSON.stringify(tampered));
    const profile = run(['--assert', profilePath]);
    expect(profile.status).toBe(1);
    expect(profile.stderr).toContain('does not single out');

    const counted = load();
    const point = pointAt(counted, 'R-329', 7);
    expect(point).toBeDefined();
    (point as Point).f1 = 0.9;
    const countedPath = join(directory, 'counts.json');
    writeFileSync(countedPath, JSON.stringify(counted));
    const counts = run(['--assert', countedPath]);
    expect(counts.status).toBe(1);
    expect(counts.stderr).toContain('F1 is not its own two counts');

    const verdict = load();
    (verdict.confirmation as unknown as { verdict: string }).verdict = 'clears-floors';
    const verdictPath = join(directory, 'verdict.json');
    writeFileSync(verdictPath, JSON.stringify(verdict));
    const refused = run(['--assert', verdictPath]);
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain('verdict is not the one its own reading gives');

    const usage = run([]);
    expect(usage.status).toBe(2);
    expect(usage.stderr).toContain('usage: node scripts/martian-agent-floor.mjs');
  });

  it('reads the fresh run as refused at budget 7 while its own pool clears from budget 8', () => {
    const record = load();
    expect(record.confirmation).not.toBeNull();
    const confirmation = record.confirmation!;
    expect(confirmation.source).toMatchObject({
      run: '51567938800',
      head: '64fbc03cb4b5029f6e1b1dc009647c71a300d425',
      preRegistration: '64fbc03cb4b5029f6e1b1dc009647c71a300d425',
    });
    expect(confirmation.verdict).toBe('refused');
    expect(confirmation.reading).toMatchObject({
      comments: 160,
      truePositives: 63,
      precision: 0.3938,
      recall: 0.3642,
      f1: 0.3784,
      coreTruePositives: 62,
      coreF1: 0.3899,
      clearsFloors: false,
      budget: 7,
    });
    const fresh = confirmation.curve;
    expect(fresh.find((point) => point.budget === 7)).toMatchObject({
      f1: 0.3784,
      clearsFloors: false,
    });
    // Budget 8 on the fresh pool clears both floors and is reported — as a secondary reading, not a confirmation.
    expect(fresh.find((point) => point.budget === 8)).toMatchObject({
      comments: 164,
      truePositives: 65,
      f1: 0.3858,
      clearsFloors: true,
    });
  });

  it('agrees with the harness and field records of the fresh run', () => {
    const record = load();
    expect(record.confirmation).not.toBeNull();
    const confirmation = record.confirmation!;
    expect(existsSync(HARNESS)).toBe(true);
    expect(existsSync(FIELD)).toBe(true);
    const harness = JSON.parse(readFileSync(HARNESS, 'utf8'));
    expect(harness.configuration).toMatchObject({
      emission: 'shipped',
      emissionOrder: 'gate-before-budget',
      emissionBudget: 7,
      preCapJudged: 'on',
      scope: 'pull-request',
      laneSet: 'shipped',
      defectShapes: 'on',
      agent: 'on',
      agentFold: 'file',
    });
    expect(harness).toMatchObject({ prsInGolden: 50, prsScored: 50, prsWithoutDiff: 0 });
    expect(harness.configuration.preCap).toMatchObject({
      emitted: confirmation.reading.comments,
    });
    expect(harness.agentArm.counters).toMatchObject({ noRepository: 0, checkoutFailures: 0 });
    expect(harness.agentArm.counters.foldedSites).toBeGreaterThan(0);
    const field = JSON.parse(readFileSync(FIELD, 'utf8'));
    const ours = field.rows.find((row: { isOurs?: boolean }) => row.isOurs);
    expect(ours).toMatchObject({
      tool: 'agentix-e',
      candidates: confirmation.reading.comments,
      tp: confirmation.reading.truePositives,
      precision: confirmation.reading.precision,
      recall: confirmation.reading.recall,
      f1: confirmation.reading.f1,
    });
    expect(field.run).toMatchObject({ id: '51567938800' });
    expect(field.judge).toMatchObject({ unanswered: 0, prompt: 'step3_judge_comments' });
    expect(field.configuration).toMatchObject({
      emission: 'shipped',
      emissionBudget: 7,
      agent: 'on',
      agentFold: 'file',
    });
  });
});
