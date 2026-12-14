/**
 * **As a researcher, I regenerate a wide-lane board from its run artifact and read which reviewer produced it.**
 *
 * A lane set is a reviewer: the same corpus, the same judge and the same twelve-comment contract produce a different
 * product when `behaviour` joins the five shipped lanes. **A board that did not name its lane set would put two products
 * in one table under one heading.** This case runs the two commands a person runs - derive the record from the three
 * files the dispatch uploads, draw the page - and reads the lane set back off both, while an older record that never
 * recorded one is drawn without the line rather than with a default it did not run.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const fBeta = (precision: number, recall: number, beta: number): number => {
  const b2 = beta * beta;
  return ((1 + b2) * precision * recall) / (b2 * precision + recall);
};

function artifact(configuration: Record<string, unknown>): string {
  const dir = mkdtempSync(join(tmpdir(), 'martian-lane-set-e2e-'));
  const arm = (tool: string, isOurs: boolean, tp: number, fp: number, fn: number): any => {
    const precision = tp / (tp + fp);
    const recall = tp / (tp + fn);
    return {
      tool,
      isOurs,
      tp,
      fp,
      fn,
      precision,
      recall,
      f1: fBeta(precision, recall, 1),
      f05: fBeta(precision, recall, 0.5),
      f2: fBeta(precision, recall, 2),
      judgeFailed: 0,
    };
  };
  writeFileSync(
    join(dir, 'field-comparison.json'),
    JSON.stringify({
      measuredAt: '2026-12-15',
      prsScored: 1,
      judge: { model: 'deepseek-chat', endpoint: 'https://api.deepseek.com/v1' },
      judgePrompt: 'step3_judge_comments',
      judgeUnanswered: 0,
      route: { field: 'shipped', ours: 'engine' },
      caveat: 'their comments came from a bot; ours from the engine reading the same diff',
      rows: [arm('agentix-e', true, 3, 1, 1), arm('open-code-review-deepseek', false, 2, 6, 2)],
    }),
    'utf8',
  );
  writeFileSync(join(dir, 'martian-harness.json'), JSON.stringify({ configuration }), 'utf8');
  writeFileSync(
    join(dir, 'candidates-deepseek-chat.json'),
    JSON.stringify({
      'https://github.com/o/r/pull/1': {
        'agentix-e': ['a0', 'a1', 'a2', 'a3'],
        'open-code-review-deepseek': ['b0', 'b1', 'b2', 'b3', 'b4', 'b5', 'b6', 'b7'],
      },
    }),
    'utf8',
  );
  writeFileSync(
    join(dir, 'martian-harness-commit.txt'),
    'deadbeefdeadbeefdeadbeefdeadbeefdeadbeef',
    'utf8',
  );
  return dir;
}

const run = (args: readonly string[]): string =>
  execFileSync('node', [...args], { encoding: 'utf8' });

describe('a lane set is read off the run that ran it', () => {
  it('travels through the derived record and onto the page footer', () => {
    const dir = artifact({ remarks: 'off', laneSet: 'wide' });
    const record = join(dir, 'record.json');
    run([
      'scripts/martian-field.mjs',
      '--from',
      dir,
      '--out',
      record,
      '--run',
      '1',
      '--artifact',
      '2',
    ]);
    const written = JSON.parse(readFileSync(record, 'utf8'));
    expect(written.configuration).toEqual({
      remarks: 'off',
      source: 'recorded',
      laneSet: 'wide',
    });

    const html = join(dir, 'page.html');
    run(['scripts/martian-field-page.mjs', '--from', record, '--out', html]);
    expect(readFileSync(html, 'utf8')).toContain('Lanes: <code>wide</code>.');
  });

  it('does not invent a lane set for a record that predates the key', () => {
    const dir = artifact({ remarks: 'off' });
    const record = join(dir, 'record.json');
    run([
      'scripts/martian-field.mjs',
      '--from',
      dir,
      '--out',
      record,
      '--run',
      '1',
      '--artifact',
      '2',
    ]);
    const written = JSON.parse(readFileSync(record, 'utf8'));
    expect(written.configuration).toEqual({ remarks: 'off', source: 'recorded' });

    const html = join(dir, 'page.html');
    run(['scripts/martian-field-page.mjs', '--from', record, '--out', html]);
    expect(readFileSync(html, 'utf8')).not.toContain('Lanes: <code>');
  });
});
