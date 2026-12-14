/**
 * **As a researcher, I regenerate the board from a run's own artifact and read it as a page - with no build and no key.**
 *
 * The unit suite checks the derivation's three refusals and the page's arithmetic by importing them. This case does what a
 * person does instead: it builds the three files a dispatch uploads, runs the two commands, and reads the page. **The
 * difference matters because the unit tests would still pass if the scripts' argument parsing were broken**, which is the
 * one part of them a reader actually touches.
 *
 * **And it checks the refusal a reader would hit**: a record whose metric no longer matches its own counts is refused by the
 * same command that drew the page, so an edited row cannot reach a page at all.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

/** `F_beta` from a precision and a recall, so the fixture's rows carry metrics that agree with their counts. */
const fBeta = (precision: number, recall: number, beta: number): number => {
  const b2 = beta * beta;
  return ((1 + b2) * precision * recall) / (b2 * precision + recall);
};

/** One run's three files, small enough to read: two arms, four goldens, one pull request. */
function artifact(
  options: {
    configuration?: Record<string, unknown>;
    ours?: readonly [number, number, number];
    theirs?: readonly [number, number, number];
  } = {},
): string {
  const dir = mkdtempSync(join(tmpdir(), 'martian-field-e2e-'));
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
  // **Counts are the argument and the lists are built from them**, because §279.2's third refusal is that a row's
  // candidate count equals the length of that tool's array - a fixture with hard-coded lengths could not vary a row
  // without tripping a check it is not testing.
  const [oursTp, oursFp, oursFn] = options.ours ?? [3, 1, 1];
  const [theirsTp, theirsFp, theirsFn] = options.theirs ?? [2, 6, 2];
  const rows = [
    // 3 of 4 candidates credited, 3 of 4 goldens addressed by default.
    arm('agentix-e', true, oursTp, oursFp, oursFn),
    // 2 of 8 credited, 2 of 4 addressed by default.
    arm('open-code-review-deepseek', false, theirsTp, theirsFp, theirsFn),
  ];
  writeFileSync(
    join(dir, 'field-comparison.json'),
    JSON.stringify({
      measuredAt: '2026-12-13',
      prsScored: 1,
      judge: { model: 'deepseek-chat', endpoint: 'https://api.deepseek.com/v1' },
      judgePrompt: 'step3_judge_comments',
      judgeUnanswered: 0,
      route: { field: 'shipped', ours: 'engine' },
      caveat: 'their comments came from a bot; ours from the engine reading the same diff',
      rows,
    }),
    'utf8',
  );
  writeFileSync(
    join(dir, 'martian-harness.json'),
    JSON.stringify({ configuration: options.configuration ?? { remarks: 'on' } }),
    'utf8',
  );
  writeFileSync(
    join(dir, 'candidates-deepseek-chat.json'),
    JSON.stringify({
      'https://github.com/o/r/pull/1': {
        'agentix-e': Array.from({ length: oursTp + oursFp }, (_, i) => `a${String(i)}`),
        'open-code-review-deepseek': Array.from(
          { length: theirsTp + theirsFp },
          (_, i) => `b${String(i)}`,
        ),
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

describe('the board, regenerated from the run that produced it', () => {
  it('derives the record and draws the page from it, with both arms on one denominator', () => {
    const dir = artifact();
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
    expect(written.rows.map((row: any) => row.goldens)).toEqual([4, 4]);
    expect(written.rows.map((row: any) => row.candidates)).toEqual([4, 8]);
    // **The engine is the run's own word here**, because this artifact recorded it - the other route is for the run that
    // predates the switch.
    expect(written.configuration).toEqual({ remarks: 'on', source: 'recorded' });

    const page = join(dir, 'page.html');
    run(['scripts/martian-field-page.mjs', '--from', record, '--out', page]);
    const drawn = readFileSync(page, 'utf8');
    // **The numbers a reader checks first**: both arms, their counts, and the F1 the record states.
    expect(drawn).toContain('agentix-e');
    expect(drawn).toContain('open-code-review-deepseek');
    expect(drawn).toContain('3 / 1 / 1');
    expect(drawn).toContain('2 / 6 / 2');
    expect(drawn).toContain('75.00%');
    expect(drawn).toContain('4 golden review comments');
    // **And the per-pull-request volume**, which is the table the page exists to add: 4 and 8 over one pull request.
    expect(drawn).toContain('4.00');
    expect(drawn).toContain('8.00');
  });

  it('refuses a record whose row was edited away from its own counts', () => {
    const dir = artifact();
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

    const edited = JSON.parse(readFileSync(record, 'utf8'));
    edited.rows[0].precision = 0.9;
    writeFileSync(record, JSON.stringify(edited), 'utf8');
    expect(() => run(['scripts/martian-field.mjs', '--check', record])).toThrow();
  });

  it('refuses a record that carries two different golden counts', () => {
    const dir = artifact();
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

    const edited = JSON.parse(readFileSync(record, 'utf8'));
    // One row re-counted on five goldens: `tp + fn` now differs between the arms, which is the shape a corpus assembled
    // twice produces. **Every metric is recomputed with the count**, so the record is internally consistent and the only
    // thing wrong with it is the thing this case is about.
    const { tp, fp } = edited.rows[1];
    const precision = tp / (tp + fp);
    const recall = tp / (tp + 3);
    edited.rows[1] = {
      ...edited.rows[1],
      fn: 3,
      goldens: tp + 3,
      precision,
      recall,
      f1: fBeta(precision, recall, 1),
      f05: fBeta(precision, recall, 0.5),
      f2: fBeta(precision, recall, 2),
    };
    writeFileSync(record, JSON.stringify(edited), 'utf8');
    expect(() => run(['scripts/martian-field.mjs', '--check', record])).toThrow(
      /different corpora/u,
    );
  });

  it('draws the second switch from its own run, and reads it through the table §282.3 wrote', () => {
    // **Two runs, two records, one page**, which is what a reader of this board actually has: the board was bought in one
    // dispatch and the ablation in another, and a page that mixed them would attribute one run's counts to the other's
    // judging. The `configuration` key is what tells them apart, and this case holds it end to end.
    const shipped = artifact();
    const shippedRecord = join(shipped, 'record.json');
    run([
      'scripts/martian-field.mjs',
      '--from',
      shipped,
      '--out',
      shippedRecord,
      '--run',
      '1',
      '--artifact',
      '2',
    ]);

    const lane = artifact({
      configuration: { remarks: 'off', breadth: 'lane' },
      // **Four comments either way and one credit**, so the ratio is `1.00×` and the reading is the one that says the
      // contract was not the constraint - the shape this round actually measured, at the size a test can afford.
      ours: [1, 3, 3],
      theirs: [2, 6, 2],
    });
    const laneRecord = join(lane, 'record.json');
    run([
      'scripts/martian-field.mjs',
      '--from',
      lane,
      '--out',
      laneRecord,
      '--run',
      '3',
      '--artifact',
      '4',
    ]);

    // **Both switches travelled with the record**, which is what lets a reader tell this arm from the shipped one.
    expect(JSON.parse(readFileSync(laneRecord, 'utf8')).configuration).toEqual({
      remarks: 'off',
      source: 'recorded',
      breadth: 'lane',
    });

    const page = join(shipped, 'page.html');
    run([
      'scripts/martian-field-page.mjs',
      '--from',
      shippedRecord,
      '--breadth',
      laneRecord,
      '--out',
      page,
    ]);
    const drawn = readFileSync(page, 'utf8');
    expect(drawn).toContain('Whose slots they are');
    expect(drawn).toContain('<code>breadth: lane</code>');
    expect(drawn).toContain('Refused');
    expect(drawn).toContain('The contract was not the constraint');
    // **And the footer names the second record**, because a reader checking a number has to be able to find the run.
    expect(drawn).toContain('benchmarks/martian-field-breadth-lane.json');
  });

  it('draws the entry-point arm and the share of the corpus it showed, from two runs and a profile', () => {
    // **The fourth arm, end to end**, because the section that prices it reads three files rather than one: the board's
    // record, the arm's record, and the corpus's own arithmetic. A unit test can call `page()`; only this case proves the
    // three arguments reach it through the command a person types.
    const clipped = artifact({ configuration: { remarks: 'off', scope: 'file' } });
    const clippedRecord = join(clipped, 'record.json');
    run([
      'scripts/martian-field.mjs',
      '--from',
      clipped,
      '--out',
      clippedRecord,
      '--run',
      '1',
      '--artifact',
      '2',
    ]);

    // **Four credited of nine, one golden missed**, and 1 200 characters offered against 900 shown - a share the record
    // has to carry rather than infer.
    const shipped = artifact({
      configuration: { remarks: 'off', scope: 'pull-request', shown: { chars: 900, of: 1200 } },
      // **Four goldens either way**, because the derivation refuses two arms on two denominators - which is the third
      // refusal §279.5 wrote, and a fixture that tripped it would be testing the refusal rather than the section.
      ours: [4, 5, 0],
    });
    const shippedRecord = join(shipped, 'record.json');
    run([
      'scripts/martian-field.mjs',
      '--from',
      shipped,
      '--out',
      shippedRecord,
      '--run',
      '3',
      '--artifact',
      '4',
    ]);

    const profile = join(shipped, 'profile.json');
    writeFileSync(
      profile,
      JSON.stringify({
        schema: 'martian-corpus-view/v1',
        measuredAt: '2026-12-14',
        corpus: { board: 'martian-field' },
        rows: 2,
        chars: 2000,
        clip: 800,
        rowsOverClip: 1,
        charsClipped: 400,
        clippedFraction: 0.2,
        medianChars: 1000,
        maxChars: 1200,
        entries: [
          { pr: 'https://github.com/o/r/pull/1', chars: 800 },
          { pr: 'https://github.com/o/r/pull/2', chars: 1200 },
        ],
      }),
      'utf8',
    );

    const page = join(clipped, 'page.html');
    run([
      'scripts/martian-field-page.mjs',
      '--from',
      clippedRecord,
      '--view',
      shippedRecord,
      '--profile',
      profile,
      '--out',
      page,
    ]);
    const drawn = readFileSync(page, 'utf8');
    expect(drawn).toContain('The view, and what the clip cost');
    expect(drawn).toContain('reviewPullRequest');
    // **The share the run reported**, not a number the page invented: 900 of 1 200.
    expect(drawn).toContain('75.0%');
    // **And the clip's own share**, from the profile's rows: 800 offered against 800 + 800 shown.
    expect(drawn).toContain('80.0%');
    expect(drawn).toContain('The view was the constraint on recall');
  });
});
