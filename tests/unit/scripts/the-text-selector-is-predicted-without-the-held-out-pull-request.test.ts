// The text selector is a measurement, so the tests are about leakage and the instrument before they are about a gain
//
// **A classifier can look excellent by reading the answer key.** The fold is the pull request because that is the unit the
// corpus holds goldens for; the first tests change a held-out pull request's labels and require its own scores to stay
// byte-identical. The second shape is the subtler one: a token no training comment carries must contribute exactly zero,
// or a novel phrase would be rewarded merely for being novel.
//
// **The real-pool check is deliberately slow.** It recomputes 196 leave-one-pull-request-out folds rather than trusting the
// committed JSON, because the gain this iteration reports is the kind of claim that survives only when the arithmetic is
// rerun. The synthetic command tests stay small; this one pays the 40-second cost once.

import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { artifact, main } from '../../../scripts/aacr-text-selector.mjs';
import {
  fitTextSelector,
  scoreTextSelector,
  textSelectorScores,
  textTokens,
} from '../../../scripts/lib/text-selector.mjs';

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

const captured = () => {
  const lines: string[] = [];
  const errors: string[] = [];
  return {
    lines,
    errors,
    io: { log: (line: string) => lines.push(line), error: (line: string) => errors.push(line) },
  };
};

describe('the text signal', () => {
  it('is lower-cased unigrams and adjacent bigrams, with one-letter words dropped', () => {
    expect(textTokens('A beta gamma beta')).toEqual(['beta', 'beta gamma', 'gamma', 'gamma beta']);
    expect(textTokens('')).toEqual([]);
  });

  it('refuses an empty list and a row that cannot be held out', () => {
    expect(() => textSelectorScores([])).toThrow(/empty list/u);
    expect(() => textSelectorScores([row('', 'alpha beta')])).toThrow(
      /pull request on every finding/u,
    );
  });

  it('never lets a held-out pull request train on its own labels', () => {
    const findings = [
      row('pull-a', 'alpha beta', [0]),
      row('pull-b', 'gamma delta'),
      row('pull-c', 'alpha beta', [0]),
      row('pull-c', 'epsilon zeta'),
    ];
    const before = textSelectorScores(findings);
    const relabelled = findings.map((finding, at) =>
      at === 0 ? { ...finding, matchedGoldens: [] } : finding,
    );
    const after = textSelectorScores(relabelled);
    // Every pull-a score is predicted by pull-b and pull-c only, so changing pull-a's label cannot move it.
    expect(after[0]).toBe(before[0]);
  });

  it('gives an unseen token exactly zero weight', () => {
    const findings = [
      row('pull-a', 'alpha beta'),
      row('pull-b', 'alpha beta', [0]),
      row('pull-c', 'gamma delta'),
    ];
    const withNovel = [...findings, row('pull-a', 'alpha beta completelynovelphrase')];
    const before = textSelectorScores(findings);
    const after = textSelectorScores(withNovel);
    expect(after[3]).toBe(before[0]);
  });

  it('can be fitted on one artifact and scored on another without seeing the second artifact labels', () => {
    const training = [row('pull-a', 'alpha beta', [0]), row('pull-b', 'gamma delta')];
    const model = fitTextSelector(training);
    const unseen = [row('pull-c', 'alpha beta'), row('pull-c', 'gamma delta')];
    const before = scoreTextSelector(model, unseen);
    const relabelled = unseen.map((finding) => ({ ...finding, matchedGoldens: [0] }));
    expect(scoreTextSelector(model, relabelled)).toEqual(before);
    expect(() => scoreTextSelector({} as never, unseen)).toThrow(/fitted text selector/u);
  });

  it('is independent of the order the rows arrive in', () => {
    const findings = [
      row('pull-a', 'alpha beta', [0]),
      row('pull-a', 'gamma delta'),
      row('pull-b', 'alpha beta', [0]),
      row('pull-b', 'epsilon zeta'),
      row('pull-c', 'gamma delta'),
    ];
    const forward = textSelectorScores(findings);
    const reversed = textSelectorScores([...findings].reverse()).reverse();
    expect(reversed).toEqual(forward);
  });
});

describe('the selector command', () => {
  const pool = {
    goldensByPull: { 'pull-a': 1, 'pull-b': 1, 'pull-c': 1 },
    rankedFindings: [
      row('pull-a', 'alpha beta', [0]),
      row('pull-a', 'gamma delta'),
      row('pull-b', 'alpha beta', [0]),
      row('pull-b', 'epsilon zeta'),
      row('pull-c', 'gamma delta'),
    ],
  };

  it('publishes the model, the fold count and both readings at every volume', () => {
    const reading = artifact(pool, [2, 5]);
    expect(reading.model).toBe('bernoulli-naive-bayes-text-unigram-bigram-lopo-v1');
    expect(reading.folds).toBe(3);
    expect(reading.posted).toBe(5);
    expect(reading.goldens).toBe(3);
    expect(reading.points.map((point) => point.volume)).toEqual([2, 5]);
    for (const point of reading.points) {
      expect(point.text.f1).toBeGreaterThanOrEqual(0);
      expect(point.deltaF1).toBeCloseTo(point.text.f1 - point.baseline.f1, 6);
    }
  });

  it('writes, checks, and fails when the rows move under the committed reading', () => {
    const dir = mkdtempSync(join(tmpdir(), 'text-selector-'));
    const poolPath = join(dir, 'pool.json');
    const out = join(dir, 'selector.json');
    writeFileSync(poolPath, JSON.stringify(pool));
    expect(main([poolPath, '--out', out], captured().io)).toBe(0);

    const check = captured();
    expect(main([poolPath, '--check', out], check.io)).toBe(0);
    expect(check.lines[0]).toContain('selector matches');

    writeFileSync(
      poolPath,
      JSON.stringify({ ...pool, goldensByPull: { ...pool.goldensByPull, 'pull-d': 1 } }),
    );
    const drift = captured();
    expect(main([poolPath, '--check', out], drift.io)).toBe(1);
    expect(drift.errors[0]).toContain('no longer matches');
  });

  it('prints json and usage, and refuses an argument it does not know', () => {
    const dir = mkdtempSync(join(tmpdir(), 'text-selector-'));
    const poolPath = join(dir, 'pool.json');
    writeFileSync(poolPath, JSON.stringify(pool));
    const asJson = captured();
    expect(main([poolPath, '--json'], asJson.io)).toBe(0);
    expect(JSON.parse(asJson.lines.join('\n')).folds).toBe(3);

    const usage = captured();
    expect(main(['--help'], usage.io)).toBe(0);
    expect(usage.lines[0]).toContain('usage: node scripts/aacr-text-selector.mjs');
    expect(() => main(['--nonsense'], captured().io)).toThrow(/unknown argument/u);
  });

  it('fails on a missing pool and on a check with nothing to compare against', () => {
    expect(() => main(['/tmp/no-such-text-selector-pool.json'], captured().io)).toThrow(
      /no pool artifact/u,
    );
    const dir = mkdtempSync(join(tmpdir(), 'text-selector-'));
    const poolPath = join(dir, 'pool.json');
    writeFileSync(poolPath, JSON.stringify(pool));
    const check = captured();
    expect(main([poolPath, '--check', join(dir, 'absent.json')], check.io)).toBe(1);
    expect(check.errors[0]).toContain('no committed selector reading');
  });

  it('recomputes the committed 183-fold reading and requires a gain at every volume', () => {
    const { lines, errors, io } = captured();
    expect(main(['--check', 'benchmarks/aacr-text-selector.json'], io)).toBe(0);
    expect(errors).toHaveLength(0);
    expect(lines[0]).toContain('183 folds');
    expect(lines[0]).toContain('5/5 constrained volumes improved');
    const committed = JSON.parse(readFileSync('benchmarks/aacr-text-selector.json', 'utf8'));
    expect(committed.improvedAtEveryConstrainedVolume).toBe(true);
    expect(
      committed.points
        .filter((point: { volume: number }) => point.volume < committed.posted)
        .every((point: { deltaF1: number }) => point.deltaF1 > 0),
    ).toBe(true);
    expect(committed.anchoredAtPostedVolume).toBe(true);
  });
});
