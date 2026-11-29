// @code-analyzer/intelligence — R-181b: a multi-round session turns the cross-turn decision layer into a capability
//
// **The seam this tests.** `CrossTurnStateTracker` classifies one round and compares two rounds, but a product
// cannot hand a reader "the state of this PR across rounds" from isolated calls: nobody carries the open set
// forward, nobody remembers that a defect was resolved three rounds ago, and nobody notices that a still-open
// defect silently vanished. `MultiRoundReviewSession` is the orchestration seam that does all three, and it is
// reached from the package's public entry point — the difference between a tested `PART` and a shipped `DONE`.
//
// **The failure without it (MCR-Bench, arXiv:2608.27442).** On `huggingface__transformers-10086`, round 2 leaves
// DEFECT-1 and DEFECT-3 open; round 4 shows only DEFECT-1 resolved. A single-round reader concludes the PR is
// clean and never mentions DEFECT-3 again — the 25.1% cross-round forgetting false negative. The session keeps
// DEFECT-3 in `forgotten` (still owed an answer) and keeps DEFECT-1/2/4 in `resolvedEver` (do not re-report —
// the 32.5% state-time-misalignment false positive).
//
// Red first: every case below was written before `multi-round-review-session.ts` existed.

import { describe, expect, it } from 'vitest';

import { CrossTurnStateTracker } from '../../review/cross-turn-state-tracker.js';
import {
  MultiRoundReviewSession,
  type DefectCard,
  type DefectState,
  type PriorDefectState,
} from '../../review/multi-round-review-session.js';

function card(defectId: string, state: DefectState, previousState: PriorDefectState): DefectCard {
  return {
    defectId,
    state,
    previousState,
    location: { file: 'src/example.ts', lines: '10' },
  };
}

describe('MultiRoundReviewSession — orchestration over the cross-turn decision layer', () => {
  it('exposes its pull request and an empty round list before any observation', () => {
    const session = new MultiRoundReviewSession('org/repo#1');
    expect(session.pr).toBe('org/repo#1');
    expect(session.rounds).toEqual([]);
    expect(session.currentOpen()).toEqual([]);
    expect(session.digest().totalCards).toBe(0);
  });

  it('records a first all-new round: every defect becomes open and owed an answer', () => {
    const session = new MultiRoundReviewSession('org/repo#2');
    const digest = session.record(1, [
      card('D1', 'New', 'NotPresent'),
      card('D2', 'New', 'NotPresent'),
    ]);
    expect(digest.round).toBe(1);
    expect(digest.introduced).toEqual(['D1', 'D2']);
    expect(digest.carriedForward).toEqual([]);
    expect(digest.suppressed).toEqual([]);
    expect(session.currentOpen()).toEqual(['D1', 'D2']);
    expect(session.rounds).toEqual([1]);
  });

  it('a second round suppresses resolved defects and carries open ones forward', () => {
    const session = new MultiRoundReviewSession('org/repo#3');
    session.record(1, [card('D1', 'New', 'NotPresent'), card('D2', 'New', 'NotPresent')]);
    const digest = session.record(2, [card('D1', 'Open', 'New'), card('D2', 'Resolved', 'New')]);
    expect(digest.carriedForward).toEqual(['D1']);
    expect(digest.suppressed).toEqual(['D2']);
    expect(session.currentOpen()).toEqual(['D1']);
    expect(session.digest().resolvedEver).toEqual(['D2']);
  });

  it('names a formerly-open defect that vanished without resolution as forgotten', () => {
    const session = new MultiRoundReviewSession('org/repo#4');
    session.record(1, [card('D1', 'New', 'NotPresent'), card('D2', 'New', 'NotPresent')]);
    session.record(2, [card('D1', 'Open', 'New'), card('D2', 'Open', 'New')]);
    session.record(3, [card('D1', 'Resolved', 'Open')]);
    const digest = session.digest();
    // D2 was open, then disappeared with no Resolved card — the forgetting mechanism.
    expect(digest.forgotten).toEqual(['D2']);
    expect(digest.openNow).toEqual([]);
    expect(digest.resolvedEver).toEqual(['D1']);
  });

  it('does not call a defect forgotten when it reaches resolution across rounds', () => {
    const session = new MultiRoundReviewSession('org/repo#5');
    session.record(1, [card('D1', 'New', 'NotPresent')]);
    session.record(2, [card('D1', 'Open', 'New')]);
    session.record(3, [card('D1', 'Resolved', 'Open')]);
    const digest = session.digest();
    expect(digest.forgotten).toEqual([]);
    expect(digest.resolvedEver).toEqual(['D1']);
    expect(digest.openNow).toEqual([]);
  });

  it('flags a resolved defect that reappears as New or Open as a re-report risk', () => {
    const session = new MultiRoundReviewSession('org/repo#6');
    session.record(1, [card('D1', 'New', 'NotPresent')]);
    session.record(2, [card('D1', 'Resolved', 'New')]);
    session.record(3, [card('D1', 'New', 'NotPresent')]);
    expect(session.digest().reReportRisks).toEqual(['D1']);
  });

  it('does not flag a resolved defect that is merely restated as Resolved', () => {
    const session = new MultiRoundReviewSession('org/repo#7');
    session.record(1, [card('D1', 'New', 'NotPresent')]);
    session.record(2, [card('D1', 'Resolved', 'New')]);
    session.record(3, [card('D1', 'Resolved', 'Open')]);
    expect(session.digest().reReportRisks).toEqual([]);
  });

  it('propagates impossible transitions from the tracker without hiding them', () => {
    const session = new MultiRoundReviewSession('org/repo#8');
    const digest = session.record(1, [card('D1', 'Resolved', 'NotPresent')]);
    expect(digest.anomalies).toEqual(['D1: resolved without a prior state']);
    expect(session.digest().perRound[0]?.anomalies).toEqual(['D1: resolved without a prior state']);
  });

  it('accepts an injected tracker, keeping the orchestration independently testable', () => {
    const session = new MultiRoundReviewSession('org/repo#9', new CrossTurnStateTracker());
    session.record(1, [card('D1', 'New', 'NotPresent')]);
    expect(session.currentOpen()).toEqual(['D1']);
  });

  it('returns sorted, defensive copies so a caller cannot mutate session state', () => {
    const session = new MultiRoundReviewSession('org/repo#10');
    session.record(1, [card('D2', 'New', 'NotPresent'), card('D1', 'New', 'NotPresent')]);
    const first = session.currentOpen();
    expect(first).toEqual(['D1', 'D2']);
    (first as string[]).push('D3');
    expect(session.currentOpen()).toEqual(['D1', 'D2']);
  });

  it('renders an all-clear reader digest for a session with no outstanding defects', () => {
    const session = new MultiRoundReviewSession('org/repo#11');
    const text = session.renderReaderDigest();
    expect(text).toContain('OPEN NOW: none');
    expect(text).toContain('RESOLVED (do not re-report): none');
    expect(text).toContain('FORGOTTEN (still owed an answer): none');
    expect(text).toContain('RE-REPORT RISK: none');
    expect(text).toContain('0 rounds, 0 cards');
  });

  it('renders open, resolved, forgotten and re-report risks for a reader', () => {
    const session = new MultiRoundReviewSession('org/repo#12');
    session.record(1, [
      card('D1', 'New', 'NotPresent'),
      card('D2', 'New', 'NotPresent'),
      card('D3', 'New', 'NotPresent'),
    ]);
    session.record(2, [card('D2', 'Resolved', 'New')]);
    // D2 was resolved at round 2 but is reported again at round 3 — a re-report risk.
    session.record(3, [card('D3', 'Open', 'New'), card('D2', 'New', 'NotPresent')]);
    const text = session.renderReaderDigest();
    expect(text).toContain('PR org/repo#12 — 3 rounds, 6 cards');
    expect(text).toContain('OPEN NOW: D3');
    expect(text).toContain('RESOLVED (do not re-report): D2');
    expect(text).toContain('FORGOTTEN (still owed an answer): D1');
    expect(text).toContain('RE-REPORT RISK: D2');
  });

  it('keeps a per-round digest for every observation, in order', () => {
    const session = new MultiRoundReviewSession('org/repo#13');
    session.record(1, [card('D1', 'New', 'NotPresent')]);
    session.record(2, [card('D1', 'Resolved', 'New')]);
    const digest = session.digest();
    expect(digest.perRound.map((entry) => entry.round)).toEqual([1, 2]);
    expect(digest.perRound[0]?.introduced).toEqual(['D1']);
    expect(digest.perRound[1]?.suppressed).toEqual(['D1']);
    expect(digest.totalCards).toBe(2);
  });

  it('mutating a returned per-round digest cannot rewrite session history', () => {
    const session = new MultiRoundReviewSession('org/repo#14');
    session.record(1, [card('D1', 'New', 'NotPresent')]);
    const first = session.digest();
    (first.perRound[0]?.introduced as string[]).push('D2');
    expect(session.digest().perRound[0]?.introduced).toEqual(['D1']);
  });
});
