// The external selector is fitted on one artifact and scored on another, and the test artifact's labels are not inputs
//
// **The independent test is a contract, not a chart.** `externalReading` fits on the training artifact, then the only
// test-side value the scorer reads is comment text. The test artifact's labels enter after the ordering is fixed, when
// `volumeCurve` scores it. These cases hold that boundary: changing every test label leaves the fitted model's metadata
// unchanged, while the metric is still allowed to move.

import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { describe, expect, it } from 'vitest';

import {
  externalReading,
  externalScores,
  invokedAsMain,
  main,
} from '../../../scripts/aacr-text-selector-external.mjs';

const row = (pr: string, text: string, matchedGoldens: number[] = []) => ({
  pr,
  path: 'src/File.ts',
  startLine: 1,
  endLine: 1,
  severity: 'medium',
  category: 'bug',
  lane: 'correctness',
  score: 0.5,
  text,
  matchedGoldens,
});

const training = {
  rankedFindings: [row('train-a', 'alpha beta', [0]), row('train-b', 'gamma delta')],
};
const test = {
  missedGoldens: { total: 2 },
  rankedFindings: [
    row('test-a', 'alpha beta', [0]),
    row('test-a', 'gamma delta'),
    row('test-b', 'alpha beta'),
  ],
};

const captured = () => {
  const lines: string[] = [];
  const errors: string[] = [];
  return {
    lines,
    errors,
    io: { log: (line: string) => lines.push(line), error: (line: string) => errors.push(line) },
  };
};

describe('the external text selector', () => {
  it('fits on the training artifact and anchors at the test list own size', () => {
    const reading = externalReading(training, test, [2, 3]);
    expect(reading.model).toBe('bernoulli-naive-bayes-text-unigram-bigram-frozen-v1');
    expect(reading.training.posted).toBe(2);
    expect(reading.test).toMatchObject({ posted: 3, goldens: 2, pulls: 2 });
    expect(reading.points.map((point) => point.volume)).toEqual([2, 3]);
    expect(reading.anchoredAtPostedVolume).toBe(true);
    expect(reading.points.at(-1)?.deltaF1).toBe(0);
  });

  it('does not fit on the test labels: relabelling every test row leaves its scores unchanged', () => {
    const relabelled = {
      ...test,
      rankedFindings: test.rankedFindings.map((finding) => ({ ...finding, matchedGoldens: [0] })),
    };
    expect(externalScores(training, relabelled.rankedFindings)).toEqual(
      externalScores(training, test.rankedFindings),
    );

    const before = externalReading(training, test, [2, 3]);
    const after = externalReading(training, relabelled, [2, 3]);
    expect(after.training).toEqual(before.training);
    expect(after.test).toMatchObject({ posted: 3, goldens: 2, pulls: 2, reachable: 2 });
    expect(before.test.reachable).toBe(1);
  });

  it('does not call an anchor-only list an improvement at every constrained volume', () => {
    const reading = externalReading(
      training,
      { missedGoldens: { total: 1 }, rankedFindings: [row('only', 'alpha')] },
      [1],
    );
    expect(reading.points).toHaveLength(1);
    expect(reading.improvedAtEveryConstrainedVolume).toBe(false);
    expect(reading.anchoredAtPostedVolume).toBe(true);
  });

  it('refuses a test artifact without its denominator', () => {
    expect(() => externalReading(training, { rankedFindings: test.rankedFindings }, [2])).toThrow(
      /missedGoldens.total/u,
    );
  });

  it('writes, checks, and fails when the test artifact moves', () => {
    const dir = mkdtempSync(join(tmpdir(), 'external-selector-'));
    const trainPath = join(dir, 'train.json');
    const testPath = join(dir, 'test.json');
    const out = join(dir, 'reading.json');
    writeFileSync(trainPath, JSON.stringify(training));
    writeFileSync(testPath, JSON.stringify(test));
    expect(main(['--train', trainPath, '--test', testPath, '--out', out], captured().io)).toBe(0);
    const check = captured();
    expect(main(['--train', trainPath, '--test', testPath, '--check', out], check.io)).toBe(0);
    expect(check.lines[0]).toContain('external selector matches');

    writeFileSync(testPath, JSON.stringify({ ...test, missedGoldens: { total: 3 } }));
    const drift = captured();
    expect(main(['--train', trainPath, '--test', testPath, '--check', out], drift.io)).toBe(1);
    expect(drift.errors[0]).toContain('no longer matches');
  });

  it('prints usage, json, and refuses an unknown argument', () => {
    const dir = mkdtempSync(join(tmpdir(), 'external-selector-'));
    const trainPath = join(dir, 'train.json');
    const testPath = join(dir, 'test.json');
    writeFileSync(trainPath, JSON.stringify(training));
    writeFileSync(testPath, JSON.stringify(test));
    const asJson = captured();
    expect(main(['--train', trainPath, '--test', testPath, '--json'], asJson.io)).toBe(0);
    expect(JSON.parse(asJson.lines.join('\n')).test.pulls).toBe(2);
    const usage = captured();
    expect(main(['--help'], usage.io)).toBe(0);
    expect(usage.lines[0]).toContain('usage: node scripts/aacr-text-selector-external.mjs');
    const pnpmStyle = captured();
    expect(main(['--', '--train', trainPath, '--test', testPath, '--json'], pnpmStyle.io)).toBe(0);
    expect(JSON.parse(pnpmStyle.lines.join('\n')).test.pulls).toBe(2);
    expect(() => main(['--nonsense'], captured().io)).toThrow(/unknown argument/u);
  });

  it('treats a flag without its value as missing input and refuses an absent artifact', () => {
    for (const flag of ['--train', '--test', '--out', '--check']) {
      const io = captured();
      expect(main([flag], io.io)).toBe(0);
      expect(io.lines[0]).toContain('usage: node scripts/aacr-text-selector-external.mjs');
    }
    const dir = mkdtempSync(join(tmpdir(), 'external-selector-'));
    const testPath = join(dir, 'test.json');
    writeFileSync(testPath, JSON.stringify(test));
    expect(() =>
      main(['--train', join(dir, 'absent.json'), '--test', testPath], captured().io),
    ).toThrow(/no artifact at/u);
  });

  it('prints a negative delta without turning it into a positive sign', () => {
    const dir = mkdtempSync(join(tmpdir(), 'external-selector-'));
    const trainPath = join(dir, 'train.json');
    const testPath = join(dir, 'test.json');
    writeFileSync(trainPath, JSON.stringify(training));
    writeFileSync(
      testPath,
      JSON.stringify({
        missedGoldens: { total: 110 },
        rankedFindings: [
          ...Array.from({ length: 110 }, (_, at) => ({
            ...row(`positive-${String(at)}`, 'beta', [at]),
            score: 0.9,
          })),
          ...Array.from({ length: 110 }, (_, at) => ({
            ...row(`negative-${String(at)}`, 'alpha'),
            score: 0.1,
          })),
        ],
      }),
    );
    const io = captured();
    expect(main(['--train', trainPath, '--test', testPath], io.io)).toBe(0);
    expect(io.lines.some((line) => line.includes('-100.00'))).toBe(true);
  });

  it('recognises only the module launched as the command entry point', () => {
    expect(invokedAsMain(undefined)).toBe(false);
    expect(invokedAsMain('/tmp/other.mjs', pathToFileURL('/tmp/entry.mjs').href)).toBe(false);
    expect(invokedAsMain('/tmp/entry.mjs', pathToFileURL('/tmp/entry.mjs').href)).toBe(true);
  });
});
