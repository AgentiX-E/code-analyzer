// @code-analyzer/intelligence — R-184: a defect that comes back must be reportable again
//
// **The real-corpus fact that drives this test.** MCR-bench's py.jsonl (SHA 11bb0c93, Apache-2.0) contains 7 rows
// whose `state` is `Reopened` with `previous_state` = `Resolved` (e.g. fastapi__fastapi-13526 round 3 reopens
// DEFECT-1/3/4). `Reopened` is a first-class state in the benchmark's defect lifecycle: the defect was fixed, then it
// genuinely came back. A reviewer that suppresses it because "it was resolved once" produces a false negative — the
// exact regression a code-review tool exists to catch.
//
// **The defect this locks.** `DefectState` did not accept `Reopened`, and `MultiRoundReviewSession` never removed an
// id from its `resolved` set, so a reopened defect was filed as a `reReportRisks` entry (a reviewer mistake) and kept
// out of `openNow` forever. Red first: these cases were written before the support existed.

import { describe, expect, it } from 'vitest';

import { CrossTurnStateTracker } from '../../review/cross-turn-state-tracker.js';
import {
  MultiRoundReviewSession,
  type DefectCard,
  type DefectState,
  type PriorDefectState,
} from '../../review/multi-round-review-session.js';

function card(defectId: string, state: DefectState, previousState: PriorDefectState): DefectCard {
  return { defectId, state, previousState, location: { file: 'src/example.py', lines: '10' } };
}

describe('a reopened defect is a live obligation, not a re-report mistake', () => {
  it('the tracker classifies Reopened as still owed and does not call it an anomaly', () => {
    const tracker = new CrossTurnStateTracker();
    const report = tracker.plan(3, [card('D1', 'Reopened', 'Resolved')]);
    expect(report.carryForward.map((d) => d.defectId)).toEqual(['D1']);
    expect(report.suppress).toEqual([]);
    expect(report.anomalies).toEqual([]);
  });

  it('the session removes a reopened defect from resolved and restores it to openNow', () => {
    const session = new MultiRoundReviewSession('fastapi__fastapi-13526');
    session.record(1, [card('D1', 'New', 'NotPresent')]);
    session.record(2, [card('D1', 'Resolved', 'New')]);
    expect(session.currentOpen()).toEqual([]);
    expect(session.digest().resolvedEver).toEqual(['D1']);

    session.record(3, [card('D1', 'Reopened', 'Resolved')]);
    const digest = session.digest();
    expect(digest.openNow).toEqual(['D1']);
    expect(digest.resolvedEver).toEqual([]);
    expect(digest.forgotten).toEqual([]);
    expect(digest.reReportRisks).toEqual([]);
  });

  it('after a reopen, a subsequent resolution closes it again', () => {
    const session = new MultiRoundReviewSession('scikit-learn__scikit-learn-12717');
    session.record(1, [card('D1', 'New', 'NotPresent')]);
    session.record(2, [card('D1', 'Resolved', 'New')]);
    session.record(3, [card('D1', 'Reopened', 'Resolved')]);
    session.record(4, [card('D1', 'Resolved', 'Reopened')]);
    expect(session.digest().openNow).toEqual([]);
    expect(session.digest().resolvedEver).toEqual(['D1']);
    expect(session.digest().reReportRisks).toEqual([]);
  });

  it('a genuinely mistaken re-report (New after Resolved, no Reopened state) is still flagged', () => {
    // Guard the distinction: only the explicit Reopened state means "came back"; a bare New card is still a reviewer
    // restating a fixed defect and must remain a re-report risk.
    const session = new MultiRoundReviewSession('guard');
    session.record(1, [card('D1', 'New', 'NotPresent')]);
    session.record(2, [card('D1', 'Resolved', 'New')]);
    session.record(3, [card('D1', 'New', 'NotPresent')]);
    expect(session.digest().reReportRisks).toEqual(['D1']);
  });

  it('reopening one defect does not disturb a neighbour that stayed resolved', () => {
    const session = new MultiRoundReviewSession('mixed');
    session.record(1, [card('D1', 'New', 'NotPresent'), card('D2', 'New', 'NotPresent')]);
    session.record(2, [card('D1', 'Resolved', 'New'), card('D2', 'Resolved', 'New')]);
    session.record(3, [card('D1', 'Reopened', 'Resolved')]);
    const digest = session.digest();
    expect(digest.openNow).toEqual(['D1']);
    expect(digest.resolvedEver).toEqual(['D2']);
  });
});
