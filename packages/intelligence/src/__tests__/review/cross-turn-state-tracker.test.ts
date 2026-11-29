// @code-analyzer/intelligence — R-181: a reviewer must remember a defect across review rounds
//
// **What MCR-Bench proved (arXiv:2608.27442, ISSTA 2026).** On 2,269 real multi-round review tasks, two failure
// mechanisms dominate: state-time misalignment drives 32.5% of false positives (a defect was fixed in a later round,
// but the model reports it again), and cross-round defect forgetting drives 25.1% of false negatives (a defect is
// still open, but the model has lost the memory of it). Both are failures of *state*, not of diff reading: a single
// round's diff cannot say whether a finding is new, still open, or already resolved.
//
// **What this module decides.** Given the defect cards of a round - each carrying a `state` and a `previousState`
// exactly as MCR-Bench annotates them - it classifies every card into `introduced`, `carry-forward` or `suppress`,
// and given two consecutive rounds it reports which prior-open defects were continued, closed, or forgotten. It is
// a pure decision layer: no model call, no diff parse, no benchmark artifact. That seam is what makes the two
// mechanisms testable without a Runner dispatch, and what keeps it out of the single-round review pipeline until a
// multi-round session exists to feed it.

import { describe, expect, it } from 'vitest';

import {
  CrossTurnStateTracker,
  type ContinuityReport,
  type CrossTurnAction,
  type CrossTurnReport,
  type DefectCard,
  type DefectState,
  type PriorDefectState,
} from '../../review/cross-turn-state-tracker.js';

function card(
  defectId: string,
  state: DefectState,
  previousState: PriorDefectState,
  overrides: Partial<DefectCard> = {},
): DefectCard {
  return {
    defectId,
    state,
    previousState,
    location: { file: 'src/example.ts', lines: '10' },
    ...overrides,
  };
}

function actions(report: CrossTurnReport): Record<string, CrossTurnAction> {
  const out: Record<string, CrossTurnAction> = {};
  for (const d of report.introduced) out[d.defectId] = 'introduced';
  for (const d of report.carryForward) out[d.defectId] = 'carry-forward';
  for (const d of report.suppress) out[d.defectId] = 'suppress';
  return out;
}

describe('CrossTurnStateTracker.plan — classify each defect of a round', () => {
  const tracker = new CrossTurnStateTracker();

  it('classifies a first round of NotPresent->New cards as introduced', () => {
    const report = tracker.plan(1, [
      card('DEFECT-1', 'New', 'NotPresent'),
      card('DEFECT-2', 'New', 'NotPresent'),
    ]);
    expect(report.round).toBe(1);
    expect(report.totalCards).toBe(2);
    expect(actions(report)).toEqual({
      'DEFECT-1': 'introduced',
      'DEFECT-2': 'introduced',
    });
    expect(report.anomalies).toEqual([]);
  });

  it('carries forward a New->Open defect: it is still unresolved and must not be forgotten', () => {
    const report = tracker.plan(2, [card('DEFECT-1', 'Open', 'New')]);
    expect(actions(report)).toEqual({ 'DEFECT-1': 'carry-forward' });
    expect(report.carryForward[0]?.reason).toMatch(/still open/i);
    expect(report.anomalies).toEqual([]);
  });

  it('carries forward an Open->Open defect', () => {
    const report = tracker.plan(3, [card('DEFECT-1', 'Open', 'Open')]);
    expect(actions(report)).toEqual({ 'DEFECT-1': 'carry-forward' });
    expect(report.anomalies).toEqual([]);
  });

  it('suppresses a New->Resolved defect so it is not re-reported (state-time misalignment)', () => {
    const report = tracker.plan(2, [card('DEFECT-2', 'Resolved', 'New')]);
    expect(actions(report)).toEqual({ 'DEFECT-2': 'suppress' });
    expect(report.suppress[0]?.reason).toMatch(/do not re-report|misalignment/i);
    expect(report.anomalies).toEqual([]);
  });

  it('suppresses an Open->Resolved defect', () => {
    const report = tracker.plan(4, [card('DEFECT-1', 'Resolved', 'Open')]);
    expect(actions(report)).toEqual({ 'DEFECT-1': 'suppress' });
    expect(report.anomalies).toEqual([]);
  });

  it('groups a real multi-round slice into all three buckets at once', () => {
    const report = tracker.plan(2, [
      card('DEFECT-1', 'Open', 'New'),
      card('DEFECT-2', 'Resolved', 'New'),
      card('DEFECT-3', 'Open', 'New'),
      card('DEFECT-4', 'Resolved', 'New'),
    ]);
    expect(report.totalCards).toBe(4);
    expect(actions(report)).toEqual({
      'DEFECT-1': 'carry-forward',
      'DEFECT-2': 'suppress',
      'DEFECT-3': 'carry-forward',
      'DEFECT-4': 'suppress',
    });
    expect(report.introduced).toEqual([]);
  });

  it('flags a Resolved card that never had a prior state as an impossible transition', () => {
    const report = tracker.plan(2, [card('DEFECT-9', 'Resolved', 'NotPresent')]);
    expect(actions(report)).toEqual({ 'DEFECT-9': 'suppress' });
    expect(report.anomalies).toHaveLength(1);
    expect(report.anomalies[0]).toMatch(/DEFECT-9/);
  });

  it('flags an Open card that never had a prior state as an impossible transition', () => {
    const report = tracker.plan(2, [card('DEFECT-9', 'Open', 'NotPresent')]);
    expect(actions(report)).toEqual({ 'DEFECT-9': 'carry-forward' });
    expect(report.anomalies).toHaveLength(1);
    expect(report.anomalies[0]).toMatch(/DEFECT-9/);
  });

  it('flags a New card that was previously Resolved as a reopen', () => {
    const report = tracker.plan(3, [card('DEFECT-7', 'New', 'Resolved')]);
    expect(actions(report)).toEqual({ 'DEFECT-7': 'introduced' });
    expect(report.anomalies).toHaveLength(1);
    expect(report.anomalies[0]).toMatch(/reopen/i);
  });

  it('flags a New card that was previously Open as a mislabelled transition', () => {
    const report = tracker.plan(3, [card('DEFECT-7', 'New', 'Open')]);
    expect(actions(report)).toEqual({ 'DEFECT-7': 'introduced' });
    expect(report.anomalies).toHaveLength(1);
    expect(report.anomalies[0]).toMatch(/DEFECT-7/);
  });

  it('does not flag a New card that was New before', () => {
    const report = tracker.plan(2, [card('DEFECT-5', 'New', 'New')]);
    expect(actions(report)).toEqual({ 'DEFECT-5': 'introduced' });
    expect(report.anomalies).toEqual([]);
  });

  it('returns an empty report for an empty round', () => {
    const report = tracker.plan(1, []);
    expect(report.totalCards).toBe(0);
    expect(report.introduced).toEqual([]);
    expect(report.carryForward).toEqual([]);
    expect(report.suppress).toEqual([]);
    expect(report.anomalies).toEqual([]);
  });

  it('does not mutate the caller card array or its cards', () => {
    const input = Object.freeze([Object.freeze(card('DEFECT-1', 'Open', 'New'))]);
    expect(() => tracker.plan(2, input)).not.toThrow();
    expect(input[0]?.state).toBe('Open');
    expect(input).toHaveLength(1);
  });

  it('keeps the original card on each decision so a caller can locate the finding', () => {
    const original = card('DEFECT-3', 'Open', 'New', {
      location: { file: 'pkg/a.ts', lines: '42-50' },
      severity: 'Blocker',
      taxonomy: 'E.1.1',
    });
    const report = tracker.plan(2, [original]);
    expect(report.carryForward[0]?.card).toEqual(original);
    expect(report.carryForward[0]?.card.location.lines).toBe('42-50');
  });
});

describe('CrossTurnStateTracker.checkContinuity — catch cross-round forgetting', () => {
  const tracker = new CrossTurnStateTracker();

  function reportOf(
    priors: readonly DefectCard[],
    currents: readonly DefectCard[],
  ): ContinuityReport {
    return tracker.checkContinuity(priors, currents);
  }

  it('reports a prior-open defect still open as continued', () => {
    const report = reportOf([card('DEFECT-1', 'Open', 'New')], [card('DEFECT-1', 'Open', 'Open')]);
    expect(report.continued).toEqual(['DEFECT-1']);
    expect(report.closed).toEqual([]);
    expect(report.forgotten).toEqual([]);
    expect(report.totalPriorOpen).toBe(1);
  });

  it('reports a prior-open defect that became Resolved as closed', () => {
    const report = reportOf(
      [card('DEFECT-1', 'Open', 'New')],
      [card('DEFECT-1', 'Resolved', 'Open')],
    );
    expect(report.closed).toEqual(['DEFECT-1']);
    expect(report.forgotten).toEqual([]);
    expect(report.totalPriorOpen).toBe(1);
  });

  it('reports a prior-open defect absent from the current round as forgotten (the FN signal)', () => {
    const report = reportOf(
      [card('DEFECT-3', 'Open', 'New')],
      [card('DEFECT-1', 'Resolved', 'Open')],
    );
    expect(report.forgotten).toEqual(['DEFECT-3']);
    expect(report.totalPriorOpen).toBe(1);
  });

  it('treats a prior-open defect re-marked New as still continued (it is being tracked)', () => {
    const report = reportOf([card('DEFECT-1', 'Open', 'New')], [card('DEFECT-1', 'New', 'Open')]);
    expect(report.continued).toEqual(['DEFECT-1']);
    expect(report.forgotten).toEqual([]);
  });

  it('ignores prior defects that were already Resolved — a resolved defect going away is not forgetting', () => {
    const report = reportOf([card('DEFECT-2', 'Resolved', 'New')], []);
    expect(report.totalPriorOpen).toBe(0);
    expect(report.forgotten).toEqual([]);
    expect(report.continued).toEqual([]);
    expect(report.closed).toEqual([]);
  });

  it('handles the real round2 -> round4 chain: DEFECT-1 closed, DEFECT-3 forgotten', () => {
    const prior = [
      card('DEFECT-1', 'Open', 'New'),
      card('DEFECT-2', 'Resolved', 'New'),
      card('DEFECT-3', 'Open', 'New'),
      card('DEFECT-4', 'Resolved', 'New'),
    ];
    const current = [card('DEFECT-1', 'Resolved', 'Open')];
    const report = reportOf(prior, current);
    expect(report.totalPriorOpen).toBe(2);
    expect(report.closed).toEqual(['DEFECT-1']);
    expect(report.forgotten).toEqual(['DEFECT-3']);
    expect(report.continued).toEqual([]);
  });

  it('returns an empty report when nothing was open before', () => {
    const report = reportOf([card('DEFECT-1', 'New', 'NotPresent')], []);
    expect(report.totalPriorOpen).toBe(0);
    expect(report.forgotten).toEqual([]);
  });
});
