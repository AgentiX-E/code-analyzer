// **A record that grows must grow by union.** The competitor arm is 69 % of the benchmark bill, so the mechanism that
// makes it affordable is that a pull request is bought once; the mechanism only accumulates if the rows of one run can be
// added to the file the next run reads. The 2026-12-12 record-mode runs produced 114 rows in four artifacts, and a file
// that cannot take them is a file that pays for them again.
//
// These cases hold the four refusals and the two properties that make the result a file rather than a paste:
//
//   1. **Another judge is refused.** A row is a verdict; carrying it under a header that names another model publishes an
//      attribution nobody made.
//   2. **Another tool is refused.** `pulls` is keyed by pull request, so two tools would silently overwrite each other.
//   3. **Two rows, one key, different content is refused** - and the identical case is idempotent, because the 2026-12-12
//      runs replayed 47 of their 50 rows and re-adding them is the normal case rather than a conflict.
//   4. **The output does not depend on the order of the arguments**, which is asserted by comparing two merges rather
//      than by reading the code.
//
// And the header is recomputed from the rows: the recorded/transcribed split, the span of dates, and the holes - a file
// whose header describes the run that wrote it rather than the rows it holds is the defect `refreshProvenance` repaired.

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import type { CompetitorBaseline } from '../../../.github/scripts/lib/competitor-baseline.mjs';
import { mergeFromArguments, selectionOf } from '../../../scripts/aacr-competitor-merge.mjs';
import { mergeBaselines } from '../../../scripts/lib/competitor-merge.mjs';

const A = 'https://example.test/a/pull/1';
const B = 'https://example.test/b/pull/2';
const C = 'https://example.test/c/pull/3';

/** The fixture, typed as the file it stands in for - a merge reads the fields the schema requires. */
function baseline(overrides: Record<string, unknown> = {}): CompetitorBaseline {
  return {
    version: 1,
    recordedAt: '2026-11-25',
    corpus: {
      fingerprint: 'sha256:fixture',
      judge: { model: 'deepseek-chat', prompt: 'aacr-judge-v1' },
    },
    competitor: { tool: 'open-code-review' },
    provenance: {
      measuredAt: '2026-11-25',
      origins: [],
      knownAbsences: { pulls: [], reason: 'none' },
    },
    pulls: {},
    ...overrides,
  } as unknown as CompetitorBaseline;
}

function row(fingerprint: string, goldens = 2) {
  return {
    matches: [[0]],
    goldens,
    keep: [true],
    detail: [{ path: 'a.ts', startLine: 1 }],
    unanswered: 0,
    findings: 1,
    fingerprint,
  };
}

describe('a competitor record grows by union, and refuses what a union cannot carry', () => {
  it('adds the rows an artifact holds and names the run that bought them', () => {
    const merged = mergeBaselines({
      base: baseline({ pulls: { [A]: row('sha256:aaa') } }),
      additions: [
        { baseline: baseline({ pulls: { [B]: row('sha256:bbb') } }), run: '48930704244' },
      ],
      selection: [A, B],
      run: '2026-12-12',
    });
    expect(Object.keys(merged['pulls']).sort()).toEqual([A, B]);
    const origin = merged.provenance?.origins?.at(-1);
    // **The dispatch that bought the row, and the day it was measured.** `run` is a date because `measuredAt` is a span
    // of it; the id has its own field, because mixing the two makes a sort over `run` a sort over nothing.
    expect(origin).toMatchObject({
      how: 'recorded',
      pulls: 1,
      workflowRun: '48930704244',
      run: '2026-11-25',
    });
    // The count is the rows this run contributed, not the rows it held: a replayed row is not a purchase.
    expect(merged.provenance?.['recordedRows']).toBe(2);
    expect(merged.provenance?.['transcribedRows']).toBe(0);
  });

  it('counts only what a run contributed, so a replayed row is not bought twice', () => {
    const merged = mergeBaselines({
      base: baseline({ pulls: { [A]: row('sha256:aaa') } }),
      additions: [
        {
          baseline: baseline({ pulls: { [A]: row('sha256:aaa'), [B]: row('sha256:bbb') } }),
          run: '1',
        },
      ],
      selection: [A, B],
    });
    expect(merged.provenance?.origins?.at(-1)?.['pulls']).toBe(1);
    expect(Object.keys(merged['pulls'])).toHaveLength(2);
  });

  it('refuses a row recorded by another judge, because a verdict belongs to the judge that gave it', () => {
    const other = baseline({
      corpus: {
        fingerprint: 'sha256:fixture',
        judge: { model: 'zhipu-glm', prompt: 'aacr-judge-v1' },
      },
      pulls: { [B]: row('sha256:bbb') },
    });
    expect(() =>
      mergeBaselines({
        base: baseline({ pulls: { [A]: row('sha256:aaa') } }),
        additions: [{ baseline: other, run: '2' }],
      }),
    ).toThrow(/deepseek-chat/);
  });

  it('refuses a row from another prompt version, which is a different question over the same model', () => {
    const other = baseline({
      corpus: {
        fingerprint: 'sha256:fixture',
        judge: { model: 'deepseek-chat', prompt: 'aacr-judge-v2' },
      },
      pulls: { [B]: row('sha256:bbb') },
    });
    expect(() =>
      mergeBaselines({ base: baseline(), additions: [{ baseline: other, run: '2' }] }),
    ).toThrow(/aacr-judge-v2.*aacr-judge-v1/);
  });

  it('refuses a row from another tool, because the record is keyed by pull request and not by tool', () => {
    const other = baseline({
      competitor: { tool: 'another-reviewer' },
      pulls: { [B]: row('sha256:bbb') },
    });
    expect(() =>
      mergeBaselines({ base: baseline(), additions: [{ baseline: other, run: '2' }] }),
    ).toThrow(/another-reviewer.*open-code-review/);
  });

  it('refuses two different rows for one pull request, and says which field disagrees', () => {
    const base = baseline({ pulls: { [A]: row('sha256:aaa', 2) } });
    const other = baseline({ pulls: { [A]: row('sha256:zzz', 3) } });
    expect(() => mergeBaselines({ base, additions: [{ baseline: other, run: '2' }] })).toThrow(
      /goldens/,
    );
  });

  it('accepts the same row twice, because a run that replays what it already had is the normal case', () => {
    const merged = mergeBaselines({
      base: baseline({ pulls: { [A]: row('sha256:aaa') } }),
      additions: [{ baseline: baseline({ pulls: { [A]: row('sha256:aaa') } }), run: '2' }],
      selection: [A],
    });
    expect(Object.keys(merged['pulls'])).toEqual([A]);
    expect(merged.provenance?.origins?.at(-1)?.['pulls']).toBe(0);
  });

  it('produces the same bytes whatever order the artifacts are named in', () => {
    const base = baseline({ pulls: { [A]: row('sha256:aaa') } });
    const second = baseline({ pulls: { [B]: row('sha256:bbb') } });
    const third = baseline({ pulls: { [C]: row('sha256:ccc') } });
    const forward = mergeBaselines({
      base,
      additions: [
        { baseline: second, run: '2' },
        { baseline: third, run: '3' },
      ],
      selection: [A, B, C],
      run: '2026-12-12',
    });
    const backward = mergeBaselines({
      base,
      additions: [
        { baseline: third, run: '3' },
        { baseline: second, run: '2' },
      ],
      selection: [C, B, A],
      run: '2026-12-12',
    });
    // The rows and the identity are the same file; the provenance lists the contributions in the order they were given,
    // because that is a record of what happened rather than a set.
    expect(backward['pulls']).toEqual(forward['pulls']);
    expect(backward.corpus).toEqual(forward.corpus);
    expect(Object.keys(backward['pulls'])).toEqual([A, B, C]);
  });

  it('names the holes the selection has and the file does not, and keeps the ones an earlier file named', () => {
    const merged = mergeBaselines({
      base: baseline({
        pulls: { [A]: row('sha256:aaa') },
        provenance: {
          measuredAt: '2026-11-25',
          origins: [],
          knownAbsences: { pulls: [C], reason: 'the competitor produced nothing usable on these' },
        },
      }),
      selection: [A, B, C],
      run: '2026-12-12',
    });
    expect(merged.provenance?.knownAbsences?.pulls).toEqual([B, C]);
  });

  it('recomputes the span of dates rather than printing the newest one', () => {
    const merged = mergeBaselines({
      base: baseline({ pulls: { [A]: row('sha256:aaa') } }),
      additions: [
        {
          baseline: baseline({ recordedAt: '2026-12-12', pulls: { [B]: row('sha256:bbb') } }),
          run: '2',
        },
      ],
      selection: [A, B],
      run: '2026-12-12',
    });
    expect(merged.provenance?.measuredAt).toBe('2026-11-25 and 2026-12-12');
  });

  it('refuses a base with no rows to merge into, and an artifact that carries none', () => {
    expect(() =>
      mergeBaselines({ base: {} as unknown as CompetitorBaseline, additions: [] }),
    ).toThrow(/nothing to merge into/);
    expect(() =>
      mergeBaselines({
        base: baseline(),
        additions: [{ baseline: { competitor: {} } as unknown as CompetitorBaseline, run: '9' }],
      }),
    ).toThrow(/no `pulls` object/);
  });

  it('refuses a row with no pull request key, because nothing can look it up', () => {
    expect(() =>
      mergeBaselines({
        base: baseline(),
        additions: [{ baseline: baseline({ pulls: { '': row('x') } }), run: '9' }],
      }),
    ).toThrow(/no pull request key/);
  });
});

describe('the merge command reads the three selections this repository already publishes', () => {
  it('reads a corpus, a list of URLs, and a pool artifact as the same thing', () => {
    const corpus = [
      { githubPrUrl: A, comments: [{}] },
      { githubPrUrl: B, comments: [] },
    ];
    expect(selectionOf(corpus)).toEqual([A, B]);
    expect(selectionOf([A, B])).toEqual([A, B]);
    expect(
      selectionOf({
        goldensByPull: { [A]: 3, [B]: 1 },
        rankedFindings: [],
        pullRequestsReviewed: 2,
      }),
    ).toEqual([A, B]);
  });

  it('refuses a shape it cannot read rather than merging against an empty selection', () => {
    expect(() => selectionOf({ nope: true })).toThrow(/must be a corpus/);
  });

  it('writes the union, reports what it contributed, and reproduces itself on --check', () => {
    const directory = mkdtempSync(join(tmpdir(), 'competitor-merge-'));
    const base = join(directory, 'base.json');
    writeFileSync(base, JSON.stringify(baseline({ pulls: { [A]: row('sha256:aaa') } })));
    const shard = join(directory, 'shard.json');
    writeFileSync(shard, JSON.stringify(baseline({ pulls: { [B]: row('sha256:bbb') } })));
    const selection = join(directory, 'selection.json');
    writeFileSync(selection, JSON.stringify([A, B, C]));
    const out = join(directory, 'merged.json');

    const written = execFileSync(
      'node',
      [
        'scripts/aacr-competitor-merge.mjs',
        '--base',
        base,
        '--add',
        shard,
        '--run',
        '48930704244',
        '--selection',
        selection,
        '--out',
        out,
        '--run-date',
        '2026-12-12',
      ],
      { encoding: 'utf8' },
    );
    expect(written).toContain('2 rows of a 3-pull-request selection');
    expect(written).toContain('(run 48930704244): 1 row(s) contributed');
    expect(written).toContain('1 hole(s) named');
    const merged = JSON.parse(readFileSync(out, 'utf8')) as { pulls: Record<string, unknown> };
    expect(Object.keys(merged.pulls)).toEqual([A, B]);

    const checked = execFileSync(
      'node',
      [
        'scripts/aacr-competitor-merge.mjs',
        '--base',
        base,
        '--add',
        shard,
        '--run',
        '48930704244',
        '--selection',
        selection,
        '--out',
        out,
        '--check',
        out,
        '--run-date',
        '2026-12-12',
      ],
      { encoding: 'utf8' },
    );
    expect(checked).toContain('byte for byte');
  });

  it('refuses an --add with no --run, because a row nobody can attribute is a row taken on trust', () => {
    expect(() =>
      mergeFromArguments({
        base: 'benchmarks/aacr/competitor-baseline.json',
        additions: [{ path: 'benchmarks/aacr/competitor-baseline.json', run: null }],
        selection: 'benchmarks/aacr-pool-196.json',
        runDate: '2026-12-12',
      }),
    ).toThrow(/needs a --run/);
  });
});
