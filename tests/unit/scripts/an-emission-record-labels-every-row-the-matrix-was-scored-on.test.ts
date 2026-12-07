// @code-analyzer — the artifact has to name the rows its matrix was scored on
//
// **What was missing, precisely.** `scoring.verdictLedger` keeps one character per (finding, golden) pair so a question
// about the *same* verdicts is free (§226). It does not keep what a row was. So a question about a *different selection* -
// drop the test-file findings, drop the ones the change never showed, cap the list at twelve - could not be answered from
// the artifact at all, and every one of those questions cost a run.
//
// **This suite pins the record, not the harness.** The harness is expensive to run and its output is a 3 MB file; the
// record is a pure function of the same `pulls` array the scoring walks. Testing the function is testing the only part a
// re-cut will read.

import { describe, expect, it } from 'vitest';

import {
  EMISSION_RECORD_ORDER,
  EMISSION_RECORD_VERSION,
  emissionRecord,
  emissionRecordMismatches,
} from '../../../.github/scripts/lib/emission-record.mjs';

interface Row {
  path: string;
  startLine?: number;
  endLine?: number;
  inDiff?: boolean;
}

interface Pull {
  pr?: string;
  findings: Row[];
  /** Goldens carry a path in the harness; **the record copies the path and never the text** (§237). */
  goldens: { path: string }[];
}

function pulls(): Pull[] {
  return [
    {
      pr: 'https://github.com/o/r/pull/1',
      findings: [
        { path: 'src/a.ts', startLine: 10, endLine: 10, inDiff: true },
        { path: 'src/a.ts', startLine: 40, endLine: 42, inDiff: false },
      ],
      goldens: [{ path: 'src/a.ts' }, { path: 'src/a.ts' }, { path: 'src/a.ts' }],
    },
    {
      pr: 'https://github.com/o/r/pull/2',
      findings: [{ path: 'docs/readme.md', startLine: 1, endLine: 1, inDiff: false }],
      goldens: [{ path: 'docs/readme.md' }],
    },
  ];
}

describe('a record of a pull request that carried less than it should have', () => {
  it('writes the empty record rather than omitting the pull request', () => {
    // **A pull request with no rows is a row of the record with no rows**, not a missing row: the ledger says how many
    // cells it declared, and a record that dropped it would be shorter than the matrix it labels.
    const record = emissionRecord([{ pr: 'p' }]);
    expect(record.pulls[0]).toEqual({ pr: 'p', findings: [], goldens: 0, goldenPaths: [] });
  });

  it('carries a golden with no path as the empty string, which is the corpus own noPath value', () => {
    const record = emissionRecord([
      { pr: 'p', findings: [], goldens: [{ path: 'a.ts' }, {} as { path?: string }] },
    ]);
    expect(record.pulls[0]?.goldenPaths).toEqual(['a.ts', '']);
  });

  it('treats a finding whose path is not a string as unlocated instead of stringifying it', () => {
    // `String(42)` would name a file called `42`; the row is unlocated and the corpus's walk counts it under `noPath`.
    const record = emissionRecord([
      {
        pr: 'p',
        findings: [{ path: 42 } as unknown as { path: string }],
        goldens: [],
      },
    ]);
    expect(record.pulls[0]?.findings[0]?.path).toBe('');
  });
});

describe('R-224 — an emission record labels every row the matrix was scored on', () => {
  it('declares its own version and the order its rows are in', () => {
    const record = emissionRecord(pulls());
    expect(record.version).toBe(EMISSION_RECORD_VERSION);
    expect(record.order).toBe(EMISSION_RECORD_ORDER);
    expect(record.order.length).toBeGreaterThan(0);
  });

  it('labels one entry per pull request, in the order the scoring walks them', () => {
    const record = emissionRecord(pulls());
    expect(record.pulls.map((pull) => pull.pr)).toEqual([
      'https://github.com/o/r/pull/1',
      'https://github.com/o/r/pull/2',
    ]);
    expect(record.pulls.map((pull) => pull.findings.length)).toEqual([2, 1]);
    expect(record.pulls.map((pull) => pull.goldens)).toEqual([3, 1]);
    // **v3 carries the goldens' paths and nothing else about them** (§237): the protocol refuses a cross-file verdict and
    // a count cannot say which file a reference comment is on, so a reader holding only a count banks those verdicts.
    expect(record.pulls[0]?.goldenPaths).toEqual(['src/a.ts', 'src/a.ts', 'src/a.ts']);
    expect(record.pulls[1]?.goldenPaths).toEqual(['docs/readme.md']);
  });

  it('keeps the emission order rather than sorting, so a row index means the same thing twice', () => {
    const record = emissionRecord(pulls());
    expect(record.pulls[0]?.findings.map((row: Row) => row.startLine)).toEqual([10, 40]);
  });

  it('carries the facts a selection rule reads, and nothing else', () => {
    const record = emissionRecord(pulls());
    expect(record.pulls[0]?.findings[1]).toEqual({
      path: 'src/a.ts',
      startLine: 40,
      endLine: 42,
      inDiff: false,
    });
    // **No text, no title, no description.** A record that copied the words would grow with the length of a review and
    // would tempt a later reader into scoring prose from a field that was never meant to be a corpus.
    const serialised = JSON.stringify(record);
    expect(serialised).not.toContain('text');
    expect(serialised).not.toContain('description');
  });

  it('carries the category and the keep bitmap when the run knew them, because a rule reads those too', () => {
    // **§232.** The published figure is over the kept rows; the ledger is over every row. Without the bitmap a re-cut can
    // read the verdicts and not reproduce the number, which makes identity a rerun instead of a check.
    const record = emissionRecord([
      {
        pr: 'p',
        findings: [
          { path: 'src/a.ts', startLine: 3, category: 'bug', inDiff: true },
          { path: 'src/a.test.ts', startLine: 9, category: 'maintainability', inDiff: false },
        ],
        keep: [true, false],
        goldens: [{ path: 'src/a.ts' }],
      },
    ]);
    expect(record.pulls[0]?.findings).toEqual([
      { path: 'src/a.ts', startLine: 3, inDiff: true, category: 'bug', kept: true },
      {
        path: 'src/a.test.ts',
        startLine: 9,
        inDiff: false,
        category: 'maintainability',
        kept: false,
      },
    ]);
  });

  it('omits the bitmap when no rule was applied, rather than describing an arm as the shipped point', () => {
    // **A competitor replay and the whole-pull-request arm have no keep bitmap of ours.** Writing `true` for every row
    // would say those arms are the shipped cut, which is a claim about a run that never happened.
    const record = emissionRecord([{ pr: 'p', findings: [{ path: 'src/a.ts' }], goldens: [] }]);
    const row = record.pulls[0]?.findings[0] as Row;
    expect('kept' in row).toBe(false);
    // And a bitmap of the wrong length is not a bitmap: the row it does not reach is unlabelled, not `false`.
    const ragged = emissionRecord([
      { pr: 'q', findings: [{ path: 'a.ts' }, { path: 'b.ts' }], keep: [true], goldens: [] },
    ]);
    expect(ragged.pulls[0]?.findings[1]).toEqual({ path: 'b.ts' });
  });

  it('omits a coordinate it does not have rather than inventing one', () => {
    const record = emissionRecord([
      { pr: 'p', findings: [{ path: 'only/a/path.ts' }], goldens: [] },
    ]);
    const row = record.pulls[0]?.findings[0] as Row;
    expect(row).toEqual({ path: 'only/a/path.ts' });
    expect('startLine' in row).toBe(false);
  });

  it('gives a pull request with no id a stable positional label instead of dropping it', () => {
    const record = emissionRecord([{ findings: [], goldens: [] }]);
    expect(record.pulls[0]?.pr).toBe('pull-0');
  });

  it('is a function of its input, so two runs of the same emission produce the same record', () => {
    expect(emissionRecord(pulls())).toEqual(emissionRecord(pulls()));
  });

  it('names the pull requests where the labels and the cells disagree', () => {
    const record = emissionRecord(pulls());
    const agreed = new Map([
      ['https://github.com/o/r/pull/1', 2],
      ['https://github.com/o/r/pull/2', 1],
    ]);
    expect(emissionRecordMismatches(record, agreed)).toEqual([]);

    const shortened = new Map([
      ['https://github.com/o/r/pull/1', 1],
      ['https://github.com/o/r/pull/2', 1],
    ]);
    expect(emissionRecordMismatches(record, shortened)).toEqual([
      { pr: 'https://github.com/o/r/pull/1', rows: 2, cells: 1 },
    ]);
  });

  it('stays silent about a pull request the ledger did not declare, rather than calling it a mismatch', () => {
    const record = emissionRecord(pulls());
    expect(emissionRecordMismatches(record, new Map())).toEqual([]);
  });
});
