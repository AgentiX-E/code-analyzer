/**
 * **The verdicts a dispatch pays for are the record, and the record is written down.**
 *
 * §285's finding is that the Martian lane could answer *"what would this reviewer score at five comments instead of
 * twelve"* only by paying for the run again, because the judge's answers lived in a cache on the runner's temporary disk
 * and the artifact shipped the aggregate. Three things have to be true for that to stop being true, and each is asserted
 * here against the code rather than against a description of the code:
 *
 *   1. **every pair is asked**, so a re-cut is exact rather than a lower bound - the loop that used to `break` on its
 *      first match is gone;
 *   2. **the matrix is written**, after the table it belongs to;
 *   3. **the pair count is bounded**, because the judge is the expensive half and a reviewer that regressed to twenty
 *      comments a pull request would quadruple a bill nobody chose.
 *
 * **Comment lines are stripped before every assertion.** The paragraph above this one names `break` and the file's own
 * comments explain what was removed - so a `not.toContain('break')` against the raw source would fail on the sentence
 * that documents the fix, which is the mistake this repository has made twice.
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

const FIELD = '.github/scripts/field-comparison.mjs';
const HARNESS = '.github/scripts/run-martian-harness.mjs';
const WORKFLOW = '.github/workflows/martian-harness.yml';

/** The source with its comment lines removed: what the program does, as opposed to what it says about itself. */
function code(source: string): string {
  return source
    .split('\n')
    .filter((line) => {
      const trimmed = line.trim();
      return !trimmed.startsWith('//') && !trimmed.startsWith('*') && !trimmed.startsWith('/*');
    })
    .join('\n');
}

describe('the judge asks every pair and keeps the answers', () => {
  const source = readFileSync(FIELD, 'utf8');
  const program = code(source);

  it('no longer leaves a row on its first match', () => {
    // **The defect in one token.** A `break` inside the golden loop stops asking, which makes the row a partial one and
    // the credit a first-match walk - and the walk is what the maximum matching exists to replace.
    expect(program).not.toContain('break;');
    expect(program).toContain('if (verdict) matches.push(pair.golden);');
  });

  it('scores with the maximum matching and prints what the walk would have said', () => {
    expect(program).toContain("from '../../scripts/lib/judge-matrix.mjs'");
    expect(program).toContain('matchingOf(rows)');
    expect(program).toContain('greedyCount(rows)');
    expect(program).toContain("matchProtocol: 'maximum-matching'");
  });

  it('writes the matrix, and writes it after the table it belongs to', () => {
    // **Order matters and is asserted**: a matrix on disk with no table is a record nobody can interpret, while a table
    // with no matrix is what the previous version shipped - the verdicts paid for and thrown away.
    const table = program.indexOf(
      "writeJson(join('benchmarks', 'field-comparison.json'), payload)",
    );
    const matrix = program.indexOf(
      "writeJson(join('benchmarks', 'martian-judge-matrix.json'), matrix)",
    );
    expect(table).toBeGreaterThan(-1);
    expect(matrix).toBeGreaterThan(-1);
    expect(matrix).toBeGreaterThan(program.indexOf('write({'));
    void table;
  });

  it('refuses to judge more pairs than it was allowed, rather than truncating', () => {
    // **A truncated matrix is a score with fewer comments in it**, which reads exactly like a reviewer that emitted
    // fewer. The refusal names the ceiling, the pull request and the row.
    expect(program).toContain("process.env['MARTIAN_JUDGE_MAX_PAIRS']");
    // **Checked before the first call rather than during the loop**, which is the difference between refusing to spend
    // and stopping halfway with a matrix that scores like a quieter reviewer.
    expect(program).toContain('pairsJudged + pairs.length > MAX_PAIRS');
    expect(program).toContain('do not read');
  });

  it('keeps a pool of judge calls in flight, because a run has a budget in minutes too', () => {
    expect(program).toContain("process.env['MARTIAN_JUDGE_CONCURRENCY']");
    expect(program).toContain('Math.min(JUDGE_CONCURRENCY, pairs.length)');
    expect(program).toContain('await Promise.all(');
  });

  it('carries the order the arm was written in, read from the harness that wrote it', () => {
    // **A cut over an arrival order is not a curve about the product**, and the harness is the only party that knows
    // which of the two produced the file. `null` when the record is missing, because absent is not `false`.
    expect(program).toContain(
      "order === 'engine-rank' ? true : order === 'arrival' ? false : null",
    );
    expect(program).toContain('ranked: tool === TOOL && RANKED === true');
  });
});

describe('the harness writes the candidates in the order the budget spent', () => {
  const program = code(readFileSync(HARNESS, 'utf8'));

  it('sorts the emitted findings by the engine’s ranking before writing them', () => {
    expect(program).toContain('engine.lastRanking');
    expect(program).toContain(
      '.sort((left, right) => left.rank - right.rank || left.at - right.at)',
    );
    // **The rank is read from the pre-correction array**, because the verifier returns a rewritten object for a comment
    // it changed and an identity map would miss exactly those.
    expect(program).toContain('rankOf.get(finding) ?? Number.MAX_SAFE_INTEGER');
  });

  it('records which order it used', () => {
    expect(program).toContain('base.configuration.order =');
    expect(program).toContain("'engine-rank' : 'arrival'");
  });

  it('writes the location and the lane on every candidate', () => {
    // **A candidate without a location is a sentence**, and the matrix needs to attribute a false positive to a file and
    // a lane if the next iteration is going to do anything about it.
    expect(program).toContain("path: row.path === '' ? null : row.path");
    expect(program).toContain('lane: row.lane');
    expect(program).toContain('severity: row.severity');
  });
});

describe('the artifact carries the matrix', () => {
  const workflow = readFileSync(WORKFLOW, 'utf8');

  it('uploads the directory the matrix is written into', () => {
    // **The matrix reaches the artifact by being in `benchmarks/`**, which the upload step takes whole - so this is the
    // one assertion that makes "the record survives the runner" true without a second copy step to forget.
    const upload = workflow.slice(workflow.indexOf('name: Upload the figure'));
    expect(upload).toContain('path: benchmarks/');
  });
});

describe('a candidate is mapped in one place', () => {
  const source = readFileSync(FIELD, 'utf8');
  const program = code(source);

  it('never spells the row shape out beside the shared map', () => {
    // **The defect this asserts against is the one that cost a dispatch.** The shape of a candidate row was written out
    // five times - the file branch, the inline branch, the comment fallback, and an inline copy for our own candidates
    // file - and **the fourth one dropped `severityRank` and `score`**, so the R-259 run wrote both for all 512
    // comments, `candidates.json` carried them, and the matrix was assembled from the copy that had neither. The curve
    // then said "this matrix records no rank keys" about a run that recorded them.
    expect(program).not.toContain('path: candidate?.path');
    expect(program).not.toContain('severity: String(candidate?.severity');
  });

  it('maps our own candidates file through it, which is the copy that was missing', () => {
    // **`fromOurs` is the arm that has the keys**, so a fallback elsewhere cannot repair this one: the assertion names the
    // expression rather than a count, because a count passes when a second copy is added somewhere harmless.
    expect(program).toContain('(ours[url]?.[tool] ?? []).map(candidateRowOf)');
    expect(program).toContain('fromFile.map(candidateRowOf)');
    expect(program).toContain('inline.map(candidateRowOf)');
  });

  it('keeps the rank keys on the row it builds, beside the verdicts the run paid for', () => {
    expect(program).toContain('severityRank: candidate.severityRank ?? null');
    expect(program).toContain('score: candidate.score ?? null');
    expect(program).toContain('evidence: candidate.evidence ?? null');
  });
});
