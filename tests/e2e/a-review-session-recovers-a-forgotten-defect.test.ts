// **The user story this file proves is the exact one MCR-Bench (arXiv:2608.27442, ISSTA 2026) measured.**
//
// A maintainer reviews PR `huggingface__transformers-10086` across three rounds. Round 1 raises four defects. Round 2
// fixes two and leaves two open. Round 4 fixes one of the open pair — and says nothing about the other. A reviewer
// (or a bot) that reads round 4 as a fresh single-shot diff declares the PR clean and never mentions the surviving
// defect again. That is the 25.1% cross-round forgetting false negative. Reading round 2 alone and re-listing the
// two defects it already fixed is the 32.5% state-time-misalignment false positive.
//
// This is an end-to-end scenario, not an in-memory unit test: it loads real defect-card state sequences extracted
// from the MCR-Bench `py.jsonl` corpus (Apache-2.0, provenance in the fixture), drives the product's public
// `MultiRoundReviewSession` from the package entry point, and asserts the answer a reader of the final round is owed:
//   (1) a single-round reader of round 4 says "clean" — the failure the capability must close;
//   (2) the session names DEFECT-3 as forgotten and DEFECT-1/2/4 as do-not-re-report;
//   (3) a PR followed all the way to resolution produces no forgotten defects;
//   (4) the reader-facing digest states open / resolved / forgotten / re-report in one place;
//   (5) two independent PR sessions do not leak state into one another.
//
// No mock, no fabricated defect IDs: every card comes from the fixture's real MCR-Bench state labels.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  CrossTurnStateTracker,
  MultiRoundReviewSession,
  type DefectCard,
} from '@code-analyzer/intelligence';

interface FixtureRound {
  readonly taskId: string;
  readonly round: number;
  readonly eventsUpToRound: number;
  readonly defects: readonly DefectCard[];
}
interface FixtureTask {
  readonly pr: string;
  readonly rounds: readonly FixtureRound[];
}
interface Fixture {
  readonly provenance: {
    readonly source: string;
    readonly file: string;
    readonly blobSha: string;
    readonly license: string;
    readonly paper: string;
  };
  readonly tasks: readonly FixtureTask[];
}

const fixture: Fixture = JSON.parse(
  readFileSync(resolve(process.cwd(), 'tests', 'fixtures', 'mcr-bench-py-state.json'), 'utf8'),
);

function task(pr: string): FixtureTask {
  const found = fixture.tasks.find((entry) => entry.pr === pr);
  if (found === undefined) throw new Error(`fixture has no PR ${pr}`);
  return found;
}
function round(pr: string, n: number): FixtureRound {
  const found = task(pr).rounds.find((entry) => entry.round === n);
  if (found === undefined) throw new Error(`fixture PR ${pr} has no round ${String(n)}`);
  return found;
}

/** Drive a whole PR's real round sequence through a fresh public-entry session. */
function replay(pr: string): MultiRoundReviewSession {
  const session = new MultiRoundReviewSession(pr);
  for (const entry of task(pr).rounds) session.record(entry.round, entry.defects);
  return session;
}

describe('MCR-Bench story: a review session recovers a defect a single round forgets', () => {
  it('cites real corpus provenance, not a hand-made scenario', () => {
    expect(fixture.provenance.source).toBe('https://github.com/DeepSoftwareAnalytics/MCR-bench');
    expect(fixture.provenance.file).toBe('MCR-bench/dataset/py.jsonl');
    expect(fixture.provenance.license).toBe('Apache-2.0');
    expect(fixture.provenance.paper).toContain('2608.27442');
    expect(fixture.provenance.blobSha).toMatch(/^[0-9a-f]{40}$/);
  });

  it('a single-round reader of the last round says clean — the failure to close', () => {
    // Round 4 alone has only DEFECT-1, marked Resolved. No diff in that round mentions DEFECT-3.
    const last = round('huggingface__transformers-10086', 4);
    const singleRound = new CrossTurnStateTracker().plan(last.round, last.defects);
    expect(singleRound.introduced.map((d) => d.defectId)).toEqual([]);
    expect(singleRound.carryForward.map((d) => d.defectId)).toEqual([]);
    expect(singleRound.suppress.map((d) => d.defectId)).toEqual(['DEFECT-1']);
    // A fresh-diff reader sees nothing owed — this is the false negative the session must prevent.
    expect(singleRound.introduced.length + singleRound.carryForward.length).toBe(0);
  });

  it('the session names the vanished open defect forgotten and the fixed ones do-not-re-report', () => {
    const answer = replay('huggingface__transformers-10086').digest();
    expect(answer.pr).toBe('huggingface__transformers-10086');
    expect(answer.rounds).toEqual([1, 2, 4]);
    // DEFECT-3 was open at round 2 and never resolved — the session will not let it be dropped.
    expect(answer.forgotten).toContain('DEFECT-3');
    // DEFECT-2 and DEFECT-4 were fixed at round 2; DEFECT-1 at round 4 — re-reporting any is a false positive.
    for (const fixed of ['DEFECT-1', 'DEFECT-2', 'DEFECT-4']) {
      expect(answer.resolvedEver).toContain(fixed);
      expect(answer.openNow).not.toContain(fixed);
    }
    expect(answer.totalCards).toBe(9);
  });

  it('a PR carried all the way to resolution produces no forgotten defects', () => {
    const answer = replay('huggingface__transformers-10972').digest();
    // DEFECT-1: open at round 2, resolved at round 3. DEFECT-3: new at 3, resolved at 4.
    expect(answer.forgotten).toEqual([]);
    expect(answer.resolvedEver).toEqual(['DEFECT-1', 'DEFECT-2', 'DEFECT-3']);
    expect(answer.openNow).toEqual([]);
  });

  it('the reader digest states open, resolved, forgotten and re-report in one place', () => {
    const text = replay('huggingface__transformers-10086').renderReaderDigest();
    expect(text).toContain('PR huggingface__transformers-10086 — 3 rounds, 9 cards');
    expect(text).toMatch(/FORGOTTEN \(still owed an answer\): .*DEFECT-3/);
    expect(text).toMatch(/RESOLVED \(do not re-report\): .*DEFECT-1/);
    for (const line of text.split('\n')) {
      expect(line.length).toBeGreaterThan(0);
    }
  });

  it('two PR sessions keep independent state', () => {
    const a = replay('huggingface__transformers-10086').digest();
    const b = replay('huggingface__transformers-15175').digest();
    expect(a.forgotten).toContain('DEFECT-3');
    expect(b.forgotten).toEqual([]);
    expect(b.openNow).toEqual([]);
    expect(b.resolvedEver).toEqual(['DEFECT-1', 'DEFECT-2']);
  });
});
