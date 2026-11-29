// **The user story this proves is a regression a reviewer must not forget.** A maintainer fixes four defects in
// `fastapi__fastapi-13526` at round 2. At round 3, three of them come back (the MCR-Bench corpus marks them
// `Reopened`, `previous_state: Resolved`). A reviewer that treats "once resolved" as "never report again" silently
// misses the regression — a real false negative on a defect that is genuinely broken again.
//
// This is an end-to-end scenario: it loads a committed fixture extracted from the real MCR-Bench `py.jsonl`
// (SHA 11bb0c93, Apache-2.0, provenance in the file), drives the product's public `MultiRoundReviewSession` from the
// package entry point over all five real rounds, and asserts the reader is told the regressions are open again.
// No mock, no invented defect IDs.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  MultiRoundReviewSession,
  type DefectCard,
  type DefectState,
  type PriorDefectState,
} from '@code-analyzer/intelligence';

interface RawDefect {
  readonly defectId: string;
  readonly state: string;
  readonly previousState: string;
}
interface FixtureRound {
  readonly round: number;
  readonly taskId: string;
  readonly defects: readonly RawDefect[];
}
interface Fixture {
  readonly provenance: {
    readonly source: string;
    readonly file: string;
    readonly blobSha: string;
    readonly license: string;
    readonly paper: string;
  };
  readonly pr: string;
  readonly rounds: readonly FixtureRound[];
}

const fixture: Fixture = JSON.parse(
  readFileSync(resolve(process.cwd(), 'tests', 'fixtures', 'mcr-bench-reopened-py.json'), 'utf8'),
);

function asCard(defect: RawDefect): DefectCard {
  return {
    defectId: defect.defectId,
    state: defect.state as DefectState,
    previousState: defect.previousState as PriorDefectState,
    location: { file: 'src/fastapi/unknown.py', lines: 'unknown' },
  };
}

/** Replay the real rounds up to and including `through`, returning the session. */
function replay(through: number): MultiRoundReviewSession {
  const session = new MultiRoundReviewSession(fixture.pr);
  for (const entry of fixture.rounds) {
    if (entry.round > through) break;
    session.record(entry.round, entry.defects.map(asCard));
  }
  return session;
}

describe('MCR-Bench story: a fixed defect that comes back is reported again', () => {
  it('cites real corpus provenance, not a hand-made scenario', () => {
    expect(fixture.provenance.source).toContain('DeepSoftwareAnalytics/MCR-bench');
    expect(fixture.provenance.blobSha).toBe('11bb0c9333fc969666087ab752bea159abdddda9');
    expect(fixture.provenance.license).toBe('Apache-2.0');
    expect(fixture.pr).toBe('fastapi__fastapi-13526');
  });

  it('after round 2 the four original defects are resolved and the newly raised one is open', () => {
    const digest = replay(2).digest();
    expect(digest.openNow).toEqual(['DEFECT-5']);
    expect(digest.resolvedEver).toEqual(['DEFECT-1', 'DEFECT-2', 'DEFECT-3', 'DEFECT-4']);
  });

  it('at round 3 the three reopened defects are live again and not filed as re-report mistakes', () => {
    const digest = replay(3).digest();
    // DEFECT-1/3/4 reopened (regressions), DEFECT-6/7/8 are newly raised; DEFECT-5 was fixed at round 3.
    expect(digest.openNow).toEqual([
      'DEFECT-1',
      'DEFECT-3',
      'DEFECT-4',
      'DEFECT-6',
      'DEFECT-7',
      'DEFECT-8',
    ]);
    expect(digest.resolvedEver).toEqual(['DEFECT-2', 'DEFECT-5']);
    expect(digest.reReportRisks).toEqual([]);
  });

  it('a single-round reader of round 3 cannot know the three were once fixed', () => {
    // The failure: a naive reader sees only round 3's cards and has no `resolved` history to consult.
    const round3 = fixture.rounds.find((r) => r.round === 3);
    expect(round3).toBeDefined();
    const naiveIds = (round3?.defects ?? []).map((d) => d.defectId);
    expect(naiveIds).toContain('DEFECT-1');
    // It reports the reopened cards but cannot state that DEFECT-2 was fixed and must stay silent.
    expect(naiveIds).not.toContain('DEFECT-2');
  });

  it('as the regressions are fixed in rounds 4 and 5, they leave openNow', () => {
    expect(replay(4).digest().openNow).toEqual(['DEFECT-4']);
    expect(replay(5).digest().openNow).toEqual([]);
    expect(replay(5).digest().resolvedEver).toContain('DEFECT-4');
  });

  it('the reader digest states reopened obligations without a re-report risk', () => {
    const text = replay(3).renderReaderDigest();
    expect(text).toContain('OPEN NOW: DEFECT-1, DEFECT-3, DEFECT-4, DEFECT-6, DEFECT-7, DEFECT-8');
    expect(text).toContain('RESOLVED (do not re-report): DEFECT-2, DEFECT-5');
    expect(text).toContain('RE-REPORT RISK: none');
  });
});
