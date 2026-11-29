// **The story this file tests is the one MCR-Bench (arXiv:2608.27442, ISSTA 2026) measured on 2,269 tasks.**
//
// A reviewer looks at a pull request across several rounds. In round 1 it finds four defects. In round 2 two of them
// are still open and two were fixed. In a later round the last open one is finally fixed. A reviewer that treats each
// round as a fresh single-shot diff makes two mistakes the paper quantifies: it re-reports the fixed defects
// (state-time misalignment, 32.5% of false positives) and it forgets the still-open ones (cross-round defect
// forgetting, 25.1% of false negatives).
//
// This is a user scenario, not an in-memory unit test: it reads real defect-card state sequences extracted from the
// MCR-Bench `py.jsonl` corpus (Apache-2.0, provenance in the fixture), drives the product's public
// `CrossTurnStateTracker` from the package entry point, and asserts the answer a reader of round N+1 is owed:
//   (1) round 1 introduces every defect;
//   (2) at round 2 the fixed defects are suppressed and the open ones are carried forward;
//   (3) cross-round continuity names a prior-open defect that vanished as `forgotten`;
//   (4) a defect carried to resolution across rounds is `closed`, not forgotten;
//   (5) the whole real corpus produces no impossible state transitions.
//
// No mock, no fabricated defect IDs: every card comes from the fixture's real MCR-Bench state labels.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { CrossTurnStateTracker, type DefectCard } from '@code-analyzer/intelligence';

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
const tracker = new CrossTurnStateTracker();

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

describe('MCR-Bench story: a reviewer tracks defect state across rounds', () => {
  it('cites real corpus provenance (not a hand-made scenario)', () => {
    expect(fixture.provenance.source).toBe('https://github.com/DeepSoftwareAnalytics/MCR-bench');
    expect(fixture.provenance.file).toBe('MCR-bench/dataset/py.jsonl');
    expect(fixture.provenance.license).toBe('Apache-2.0');
    expect(fixture.provenance.paper).toContain('2608.27442');
    expect(fixture.tasks.length).toBeGreaterThanOrEqual(3);
  });

  it('round 1 is all-new: the reader is told about four fresh defects', () => {
    const report = tracker.plan(1, round('huggingface__transformers-10086', 1).defects);
    expect(report.totalCards).toBe(4);
    expect(report.introduced.map((d) => d.defectId)).toEqual([
      'DEFECT-1',
      'DEFECT-2',
      'DEFECT-3',
      'DEFECT-4',
    ]);
    expect(report.suppress).toEqual([]);
    expect(report.carryForward).toEqual([]);
    expect(report.anomalies).toEqual([]);
  });

  it('round 2 suppresses the two fixed defects and carries the two still-open ones', () => {
    const report = tracker.plan(2, round('huggingface__transformers-10086', 2).defects);
    expect(report.suppress.map((d) => d.defectId)).toEqual(['DEFECT-2', 'DEFECT-4']);
    expect(report.carryForward.map((d) => d.defectId)).toEqual(['DEFECT-1', 'DEFECT-3']);
    for (const decision of report.suppress) {
      expect(decision.reason).toMatch(/do not re-report|misalignment/i);
    }
    // A fixed defect must never also appear as something to re-raise.
    const suppressed = new Set(report.suppress.map((d) => d.defectId));
    expect(report.carryForward.some((d) => suppressed.has(d.defectId))).toBe(false);
  });

  it('names a still-open defect that vanished in the next round as forgotten', () => {
    // 10086 round 2 has DEFECT-1 and DEFECT-3 open; round 4 shows only DEFECT-1 (resolved).
    // DEFECT-3 disappeared — the exact shape of the 25.1% false-negative mechanism.
    const continuity = tracker.checkContinuity(
      round('huggingface__transformers-10086', 2).defects,
      round('huggingface__transformers-10086', 4).defects,
    );
    expect(continuity.totalPriorOpen).toBe(2);
    expect(continuity.closed).toEqual(['DEFECT-1']);
    expect(continuity.forgotten).toEqual(['DEFECT-3']);
  });

  it('follows a defect all the way to resolution without calling it forgotten', () => {
    // 10972: DEFECT-1 open at round 2, resolved at round 3.
    const continuity = tracker.checkContinuity(
      round('huggingface__transformers-10972', 2).defects,
      round('huggingface__transformers-10972', 3).defects,
    );
    expect(continuity.closed).toEqual(['DEFECT-1']);
    expect(continuity.forgotten).toEqual([]);
    // The new defect introduced at round 3 is correctly introduced, not carried.
    const plan3 = tracker.plan(3, round('huggingface__transformers-10972', 3).defects);
    expect(plan3.introduced.map((d) => d.defectId)).toEqual(['DEFECT-3']);
    expect(plan3.suppress.map((d) => d.defectId)).toEqual(['DEFECT-1']);
  });

  it('reports zero impossible transitions over the entire real corpus', () => {
    let cards = 0;
    for (const entry of fixture.tasks) {
      for (const r of entry.rounds) {
        const report = tracker.plan(r.round, r.defects);
        cards += report.totalCards;
        expect(report.anomalies).toEqual([]);
      }
    }
    expect(cards).toBeGreaterThanOrEqual(15);
  });
});
